// Tests for the Inventory value table. Run with: npm test

import { describe, expect, it } from 'vitest'
import {
  buildValueView,
  calculateChange,
  columnsFromDates,
  columnsFromPeriods,
  formatDollars,
  formatPercent,
  formatUnits,
} from './inventory-value'
import { buildDateBalances, buildPeriodReports, type ReportTransaction } from './reports'

const TODAY = '2026-12-24'
const NOVEMBER = { start: '2026-11-01', end: '2026-11-30' }
const DECEMBER = { start: '2026-12-01', end: '2026-12-31' }

const item = (id: string, options: { is_active?: boolean; exclude_from_value?: boolean } = {}) => ({
  id, sku: id.toUpperCase(), name: `Item ${id}`, is_active: true, exclude_from_value: false, ...options,
})
const move = (item_id: string, transaction_date: string, quantity: number, transaction_type = 'adjust') => ({
  id: `${item_id}-${transaction_date}-${quantity}`, item_id, quantity, transaction_date, transaction_type,
  created_at: `${transaction_date}T12:00:00Z`, kit_type_id: null, reason_id: null,
}) as ReportTransaction
const cost = (item_id: string, effective_date: string, unit_cost: number) => ({
  id: `${item_id}-${effective_date}`, item_id, effective_date, unit_cost, created_at: `${effective_date}T12:00:00Z`,
})

const ITEMS = [
  item('d-late'), item('a-normal'), item('b-none'), item('c-excluded', { exclude_from_value: true }),
  item('e-unused'), item('f-retired', { is_active: false }), item('g-retired-stock', { is_active: false }),
]
const DATA = {
  items: ITEMS,
  today: TODAY,
  reasons: [],
  kitTypes: [],
  receiptCosts: [],
  transactions: [
    move('a-normal', '2026-11-05', 10), move('a-normal', '2026-12-05', 5),
    move('b-none', '2026-11-05', 3),
    move('c-excluded', '2026-11-05', 7), move('c-excluded', '2026-12-05', -7),
    move('d-late', '2026-11-05', 4), // its first cost comes in December
    move('f-retired', '2026-12-05', 2), move('f-retired', '2026-12-06', -2),
    move('g-retired-stock', '2026-11-05', 1), move('g-retired-stock', '2026-12-05', -1),
  ],
  costChanges: [cost('a-normal', '2026-01-01', 10), cost('d-late', '2026-12-10', 2), cost('g-retired-stock', '2026-01-01', 1)],
}

function periodView(data = DATA) {
  const { reports, error } = buildPeriodReports({ ...data, periods: [NOVEMBER, DECEMBER] })
  if (error !== null) throw new Error(error)
  const columns = columnsFromPeriods(reports, 'month')
  return { reports, columns, view: buildValueView(ITEMS, columns) }
}

describe('change from first to last', () => {
  const change = (first: number | null, last: number | null) =>
    calculateChange({ units: 2, value: first }, { units: 5, value: last })

  it('works out a normal change', () => {
    expect(change(200, 250)).toEqual({ units: 3, value: 50, percent: 25 })
    expect(change(200, 0)).toEqual({ units: 3, value: -200, percent: -100 })
    expect(change(0.1, 0.3).value).toBe(0.2) // exact, in cents
  })

  it('has no percentage when the first value is zero or negative', () => {
    expect(change(0, 50)).toEqual({ units: 3, value: 50, percent: null })
    expect(change(-20, 50)).toEqual({ units: 3, value: 70, percent: null })
  })

  it('has no change in value when either value is unknown', () => {
    for (const [first, last] of [[null, 50], [50, null], [null, null]]) {
      expect(change(first, last)).toEqual({ units: 3, value: null, percent: null })
    }
  })
})

describe('periods', () => {
  it('labels each period with its real end', () => {
    expect(periodView().columns).toMatchObject([
      { name: 'November 2026', dates: 'Nov 1 to Nov 30', isToDate: false },
      { name: 'December 2026', dates: 'Dec 1 to Dec 24', isToDate: true },
    ])
  })

  it('sorts by SKU and leaves out only inactive items without units in every period', () => {
    // F moved in December, but had no units at the end of either period
    expect(periodView().view.rows.map((row) => row.sku)).toEqual([
      'A-NORMAL', 'B-NONE', 'C-EXCLUDED', 'D-LATE', 'E-UNUSED', 'G-RETIRED-STOCK',
    ])
  })

  it('shows closing balances and changes', () => {
    const [normal, none, excluded, late] = periodView().view.rows
    expect(normal.cells).toMatchObject([
      { units: 10, unitCost: 10, value: 100 }, { units: 15, unitCost: 10, value: 150 },
    ])
    expect(normal.change).toEqual({ units: 5, value: 50, percent: 50 })
    expect(none.change).toEqual({ units: 0, value: null, percent: null })
    expect(excluded).toMatchObject({ isExcluded: true, change: { units: -7, value: null } })
    expect(late.cells.map((cell) => cell.value)).toEqual([null, 8])
  })

  it('counts "No cost" by the closing value only', () => {
    const { reports, view } = periodView()
    // D and F had no cost earlier in December, but their closing values are known
    expect(reports[1].movement.totals.noCostItems).toBe(3)
    expect(view.notes).toMatchObject([
      { noCostItems: 2, noCostSkus: ['B-NONE', 'D-LATE'], excludedSkus: ['C-EXCLUDED'] },
      { noCostItems: 1, noCostSkus: ['B-NONE'], excludedSkus: ['C-EXCLUDED'] },
    ])
    expect(view.partlyKnownSkus).toEqual(['D-LATE'])
  })

  it('totals match the calculation', () => {
    const { columns, view } = periodView()
    expect(columns.map((column) => column.totals)).toEqual([
      { units: 25, value: 101 }, { units: 22, value: 158 },
    ])
    expect(view.totalChange).toMatchObject({ units: -3, value: 57 })
  })

  it('reports items that do not balance', () => {
    expect(periodView().view.notes.flatMap((note) => note.failedSkus)).toEqual([])
    // A type of transaction that this app does not know has no column
    const unknown = move('e-unused', '2026-12-05', 1, 'mystery')
    const { view } = periodView({ ...DATA, transactions: [...DATA.transactions, unknown] })
    expect(view.notes.map((note) => note.failedSkus)).toEqual([[], ['E-UNUSED']])
  })
})

it('shows balances on dates, and no change for a single date', () => {
  const { balances, error } = buildDateBalances({ ...DATA, dates: ['2026-11-30', TODAY] })
  if (error !== null) throw new Error(error)
  const columns = columnsFromDates(balances)
  const view = buildValueView(ITEMS, columns)
  expect(columns.map((column) => column.name)).toEqual(['Nov 30, 2026', 'Dec 24, 2026'])
  expect(view.rows[0].change).toEqual({ units: 5, value: 50, percent: 50 })
  // The excluded item has no stock left on the second date
  expect(view.notes).toMatchObject([
    { noCostItems: 2, excludedSkus: ['C-EXCLUDED'] }, { noCostItems: 1, excludedSkus: [] },
  ])

  const single = buildValueView(ITEMS, columns.slice(0, 1))
  expect(single.totalChange).toBeNull()
  expect(single.rows.every((row) => row.change === null)).toBe(true)
})

it('formats numbers', () => {
  expect(formatDollars(1234567.5)).toBe('$1,234,567.50')
  expect(formatDollars(-0)).toBe('$0.00')
  expect(formatDollars(-12)).toBe('-$12.00')
  expect(formatDollars(12, true)).toBe('+$12.00')
  expect(formatDollars(0, true)).toBe('$0.00')
  expect(formatUnits(-1200)).toBe('-1,200')
  expect(formatUnits(5, true)).toBe('+5')
  expect(formatPercent(12.34)).toBe('+12.3%')
  expect(formatPercent(-0.01)).toBe('0.0%')
  expect(formatPercent(null)).toBe('n/a')
})
