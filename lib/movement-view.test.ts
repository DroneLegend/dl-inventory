// Tests for the Movement table. Run with: npm test

import { describe, expect, it } from 'vitest'
import { buildMovementView, checkTotals, MOVEMENT_COLUMNS } from './movement-view'
import {
  buildPeriodReports,
  type MovementTotals,
  type PeriodReport,
  type ReportTransaction,
} from './reports'

const NOVEMBER = { start: '2026-11-01', end: '2026-11-30' }
const DECEMBER = { start: '2026-12-01', end: '2026-12-31' }

const item = (id: string, options: { is_active?: boolean; exclude_from_value?: boolean } = {}) => ({
  id, sku: id.toUpperCase(), name: `Item ${id}`, is_active: true, exclude_from_value: false, ...options,
})
const move = (item_id: string, transaction_date: string, quantity: number, transaction_type: string) => ({
  id: `${item_id}-${transaction_date}-${quantity}`, item_id, quantity, transaction_date, transaction_type,
  created_at: `${transaction_date}T12:00:00Z`, kit_type_id: null, reason_id: null,
}) as ReportTransaction
const cost = (item_id: string, effective_date: string, unit_cost: number) => ({
  id: `${item_id}-${effective_date}`, item_id, effective_date, unit_cost, created_at: `${effective_date}T12:00:00Z`,
})

const ITEMS = [
  item('d-first'), item('a-normal'), item('b-none'), item('c-excluded', { exclude_from_value: true }),
  item('e-unused'), item('f-retired', { is_active: false }), item('g-retired-used', { is_active: false }),
]
const TRANSACTIONS = [
  move('a-normal', '2026-11-05', 10, 'receive'),
  move('a-normal', '2026-12-05', -4, 'consume'), move('a-normal', '2026-12-06', 1, 'adjust'),
  move('b-none', '2026-11-05', 3, 'receive'),
  move('c-excluded', '2026-11-05', 7, 'receive'),
  move('d-first', '2026-11-05', 5, 'receive'), // its first cost comes in December
  // In and out again within November, so there is activity but no stock at either end
  move('g-retired-used', '2026-11-05', 2, 'receive'), move('g-retired-used', '2026-11-06', -2, 'consume'),
]
const COSTS = [
  cost('a-normal', '2026-01-01', 10), cost('a-normal', '2026-12-10', 12),
  cost('d-first', '2026-12-10', 2), cost('g-retired-used', '2026-01-01', 1),
]

function run(extra: ReportTransaction[] = []): PeriodReport[] {
  const { reports, error } = buildPeriodReports({
    items: ITEMS, transactions: [...TRANSACTIONS, ...extra], costChanges: COSTS, receiptCosts: [],
    reasons: [], kitTypes: [], today: '2026-12-24', periods: [NOVEMBER, DECEMBER],
  })
  if (error !== null) throw new Error(error)
  return reports
}
const build = (reports = run()) => buildMovementView(ITEMS, reports, 'month')

describe('rows and periods', () => {
  it('has the six columns in order', () => {
    expect(MOVEMENT_COLUMNS.map((column) => column.label)).toEqual([
      'Opening', 'Received', 'Used', 'Adjustments', 'Cost change', 'Closing',
    ])
  })

  it('keeps the periods in order, with their headings', () => {
    expect(build().periods).toMatchObject([
      { name: 'November 2026', dates: 'Nov 1 to Nov 30', isToDate: false },
      { name: 'December 2026', dates: 'Dec 1 to Dec 24', isToDate: true },
    ])
  })

  it('sorts by SKU, and leaves out only inactive items that did nothing', () => {
    // F is inactive and never moved. G is inactive too, but moved in November.
    expect(build().rows.map((row) => row.sku)).toEqual([
      'A-NORMAL', 'B-NONE', 'C-EXCLUDED', 'D-FIRST', 'E-UNUSED', 'G-RETIRED-USED',
    ])
  })

  it('shows the amounts of lib/reports.ts unchanged, one cell for each period', () => {
    const reports = run()
    const [normal] = build(reports).rows
    expect(normal.cells).toEqual(
      reports.map((report) => report.movement.rows.find((row) => row.itemId === 'a-normal'))
    )
    expect(normal.cells[1]).toMatchObject({
      units: { opening: 10, received: 0, used: 4, adjustments: 1, costChange: 0, closing: 7 },
      dollars: { opening: 100, received: 0, used: 40, adjustments: 10, costChange: 14, closing: 84 },
    })
  })
})

describe('notes', () => {
  it('lists items without a cost, excluded items and first costs for each period', () => {
    const { periods, hasFailures } = build()
    expect(hasFailures).toBe(false)
    expect(periods).toMatchObject([
      { noCostItems: 2, noCostSkus: ['B-NONE', 'D-FIRST'], excludedItems: 1, excludedSkus: ['C-EXCLUDED'], firstCostSkus: [] },
      { noCostItems: 2, noCostSkus: ['B-NONE', 'D-FIRST'], excludedItems: 1, excludedSkus: ['C-EXCLUDED'], firstCostSkus: ['D-FIRST'] },
    ])
  })

  it('explains dollar totals that miss the items without a cost', () => {
    expect(build().periods.map((period) => period.explainedDifference)).toEqual([null, null])

    // D is used once before its first cost and once after it. What it used in
    // total is then unknown, so the $2.00 used after it is missing from "Used".
    const used = [move('d-first', '2026-12-05', -1, 'consume'), move('d-first', '2026-12-15', -1, 'consume')]
    const { periods, hasFailures } = build(run(used))
    expect(periods.map((period) => period.explainedDifference)).toEqual([null, -2])
    expect(hasFailures).toBe(false)
  })
})

describe('failed checks', () => {
  it('reports a failed unit check with its difference, and marks the row', () => {
    // A type of transaction that this app does not know has no column
    const { periods, rows, hasFailures } = build(run([move('e-unused', '2026-12-05', 3, 'mystery')]))
    expect(hasFailures).toBe(true)
    expect(periods[0]).toMatchObject({ failedItems: [], failedTotals: null })
    expect(periods[1].failedItems).toEqual([{ sku: 'E-UNUSED', units: 3, dollars: null }])
    expect(periods[1].failedTotals).toEqual({ units: 3, dollars: null })
    expect(rows.filter((row) => row.isFailed).map((row) => row.sku)).toEqual(['E-UNUSED'])
  })

  it('reports a failed dollar check in dollars', () => {
    const reports = run()
    const row = reports[1].movement.rows.find((r) => r.itemId === 'a-normal')!
    row.dollarCheck = { status: 'failed', differenceInCents: -1250 }
    const { periods, rows, hasFailures } = build(reports)
    expect(hasFailures).toBe(true)
    expect(periods[1].failedItems).toEqual([{ sku: 'A-NORMAL', units: null, dollars: -12.5 }])
    expect(rows[0].isFailed).toBe(true)
  })

  it('reports a failed totals row even when every item balances', () => {
    const reports = run()
    reports[0].movement.totals.units.closing += 1
    const { periods, rows, hasFailures } = build(reports)
    expect(hasFailures).toBe(true)
    expect(periods[0]).toMatchObject({ failedItems: [], failedTotals: { units: 1, dollars: null } })
    expect(rows.some((row) => row.isFailed)).toBe(false)
  })
})

describe('totals check', () => {
  const totals = (changes: { units?: number; dollars?: number; noCostItems?: number } = {}): MovementTotals => {
    const none = { opening: 0, received: 0, used: 0, adjustments: 0, costChange: 0, closing: 0 }
    return {
      units: { opening: 10, received: 5, used: 4, adjustments: -1, costChange: 0, closing: 10 + (changes.units ?? 0) },
      // 0.10 + 0.20 is not exactly 0.30 on a computer, so this needs whole cents
      dollars: { ...none, opening: 0.1, received: 0.2, closing: 0.3 + (changes.dollars ?? 0) },
      noCostItems: changes.noCostItems ?? 0,
      noCostItemsByColumn: none,
      excludedItems: 0,
    }
  }

  it('passes when units and dollars add up, also with items without a cost', () => {
    const ok = { failed: null, explainedDifference: null }
    expect(checkTotals(totals())).toEqual(ok)
    expect(checkTotals(totals({ noCostItems: 1 }))).toEqual(ok)
  })

  it('fails when units do not add up, whatever the reason', () => {
    expect(checkTotals(totals({ units: -2 })).failed).toEqual({ units: -2, dollars: null })
    expect(checkTotals(totals({ units: -2, noCostItems: 1 })).failed).toEqual({ units: -2, dollars: null })
  })

  it('fails when dollars do not add up and every item is known', () => {
    expect(checkTotals(totals({ dollars: 0.01 }))).toEqual({
      failed: { units: null, dollars: 0.01 }, explainedDifference: null,
    })
  })

  it('explains the difference when some items have unknown dollars', () => {
    expect(checkTotals(totals({ dollars: 5, noCostItems: 1 }))).toEqual({
      failed: null, explainedDifference: 5,
    })
  })
})
