// Tests for the "COGS by report line" table. Run with: npm test

import { describe, expect, it } from 'vitest'
import { buildCogsView } from './cogs-view'
import { buildPeriodReports, type PeriodReport, type ReportTransaction } from './reports'

const NOVEMBER = { start: '2026-11-01', end: '2026-11-30' }
const DECEMBER = { start: '2026-12-01', end: '2026-12-31' }

const item = (id: string, exclude_from_value = false) => ({
  id, sku: id.toUpperCase(), name: `Item ${id}`, exclude_from_value,
})
const cost = (item_id: string, effective_date: string, unit_cost: number) => ({
  id: `${item_id}-${effective_date}`, item_id, effective_date, unit_cost, created_at: `${effective_date}T12:00:00Z`,
})
let nextId = 0
const move = (
  item_id: string, transaction_date: string, quantity: number, transaction_type: string,
  why: { kit_type_id?: string; reason_id?: string } = {}
): ReportTransaction => ({
  id: `t${nextId++}`, item_id, quantity, transaction_date, transaction_type,
  created_at: `${transaction_date}T12:00:00Z`, kit_type_id: null, reason_id: null, ...why,
})

const ITEMS = [item('c-cost'), item('b-none'), item('a-cost'), item('x-excluded', true)]
const COSTS = [cost('a-cost', '2026-01-01', 10), cost('c-cost', '2026-01-01', 2)]
const KIT_TYPES = [
  { id: 'zebra', report_line: 'Zebra kits' }, { id: 'stem', report_line: 'STEM' },
  { id: 'promo', report_line: 'Promo' }, { id: 'nocost', report_line: 'No cost kits' },
]
// "Samples" is a line for shipments and for adjustments
const REASONS = [{ id: 'sample', report_line: 'Samples' }, { id: 'lost', report_line: 'Samples' }]

const stock = () => ITEMS.map(({ id }) => move(id, '2026-10-01', 100, 'receive'))

function run(transactions: ReportTransaction[], costChanges = COSTS): PeriodReport[] {
  const { reports, error } = buildPeriodReports({
    items: ITEMS, transactions: [...stock(), ...transactions], costChanges, receiptCosts: [],
    reasons: REASONS, kitTypes: KIT_TYPES, today: '2026-12-24', periods: [NOVEMBER, DECEMBER],
  })
  if (error !== null) throw new Error(error)
  return reports
}
const build = (transactions: ReportTransaction[], costChanges = COSTS) =>
  buildCogsView(ITEMS, run(transactions, costChanges), 'month')

describe('sections and lines', () => {
  it('has three sections in order, and headings for each period', () => {
    const { sections, periods } = build([])
    expect(sections.map((section) => section.title)).toEqual([
      'Shipments (cost of goods sold)', 'Adjustments', 'Cost change',
    ])
    expect(periods).toMatchObject([
      { name: 'November 2026', isToDate: false },
      { name: 'December 2026', dates: 'Dec 1 to Dec 24', isToDate: true },
    ])
  })

  it('sorts lines by name with Unclassified last', () => {
    const { sections, hasUnclassified } = build([
      move('a-cost', '2026-11-05', -1, 'consume'),
      move('a-cost', '2026-11-05', -1, 'consume', { kit_type_id: 'zebra' }),
      move('a-cost', '2026-12-05', -1, 'consume', { kit_type_id: 'stem' }),
    ])
    expect(sections[0].lines.map((line) => [line.name, line.isUnclassified])).toEqual([
      ['STEM', false], ['Zebra kits', false], ['Unclassified', true],
    ])
    expect(hasUnclassified).toBe(true)
    expect(build([]).hasUnclassified).toBe(false)
  })

  it('shows zero in a period where a line has no entries', () => {
    const { sections } = build([move('a-cost', '2026-12-05', -3, 'consume', { kit_type_id: 'stem' })])
    const zero = { units: 0, dollars: 0, isExcluded: false }
    expect(sections[0].lines[0].cells).toEqual([
      { ...zero, noCostItems: 0 }, { units: 3, dollars: 30, isExcluded: false, noCostItems: 0 },
    ])
    expect(sections[0].lines[0].items[0].cells).toEqual([
      { ...zero, averageUnitCost: null }, expect.objectContaining({ units: 3, dollars: 30, averageUnitCost: 10 }),
    ])
  })

  it('keeps the same line name in two sections apart', () => {
    const { sections } = build([
      move('a-cost', '2026-11-05', -2, 'consume', { reason_id: 'sample' }),
      move('a-cost', '2026-11-06', -5, 'adjust', { reason_id: 'lost' }),
    ])
    const [shipped, adjusted] = [sections[0].lines[0], sections[1].lines[0]]
    expect([shipped.name, adjusted.name]).toEqual(['Samples', 'Samples'])
    expect(shipped.key).not.toBe(adjusted.key)
    expect(shipped.cells[0]).toMatchObject({ units: 2, dollars: 20 })
    expect(adjusted.cells[0]).toMatchObject({ units: -5, dollars: -50 })
  })

  it('sorts the items of a line by SKU, from every period', () => {
    const { sections } = build([
      move('c-cost', '2026-11-05', -1, 'consume', { kit_type_id: 'stem' }),
      move('a-cost', '2026-12-05', -1, 'consume', { kit_type_id: 'stem' }),
    ])
    expect(sections[0].lines[0].items.map((i) => i.sku)).toEqual(['A-COST', 'C-COST'])
  })

  it('shows a cost change without units', () => {
    const { sections } = build([], [...COSTS, cost('a-cost', '2026-12-10', 9)])
    expect(sections[2].lines).toHaveLength(1)
    expect(sections[2].totals).toMatchObject([{ units: 0, dollars: 0 }, { units: 0, dollars: -100 }])
  })

  it('has a total of zero for an empty section', () => {
    const { sections, periods } = build([])
    const zero = { units: 0, dollars: 0, isExcluded: false, noCostItems: 0 }
    for (const section of sections) {
      expect(section.lines).toEqual([])
      expect(section.totals).toEqual([zero, zero])
    }
    expect(periods.every((period) => period.leftOut.length === 0)).toBe(true)
  })
})

describe('missing costs', () => {
  it('keeps the known dollars when only some items have no cost', () => {
    const { sections, periods } = build([
      move('a-cost', '2026-11-05', -2, 'consume', { kit_type_id: 'stem' }),
      move('b-none', '2026-11-05', -3, 'consume', { kit_type_id: 'stem' }),
      move('x-excluded', '2026-11-05', -4, 'consume', { kit_type_id: 'stem' }),
    ])
    const expected = { units: 9, dollars: 20, isExcluded: false, noCostItems: 1 }
    expect(sections[0].lines[0].cells[0]).toEqual(expected)
    expect(sections[0].totals[0]).toEqual(expected)
    expect(periods[0].leftOut).toEqual([
      { key: 'shipments', name: 'Shipments', noCostSkus: ['B-NONE'], excludedSkus: ['X-EXCLUDED'] },
    ])
    expect(periods[1].leftOut).toEqual([])
  })

  it('says "No cost" for a line where no item has a cost, also with excluded items', () => {
    const { sections } = build([
      move('b-none', '2026-11-05', -3, 'consume', { kit_type_id: 'nocost' }),
      move('x-excluded', '2026-11-05', -1, 'consume', { kit_type_id: 'nocost' }),
    ])
    const noCost = { units: 4, dollars: null, isExcluded: false, noCostItems: 1 }
    expect(sections[0].lines[0].cells[0]).toEqual(noCost)
    expect(sections[0].totals[0]).toEqual(noCost)
  })

  it('says "Excluded" for a line where every item is excluded', () => {
    const { sections } = build([move('x-excluded', '2026-11-05', -4, 'consume', { kit_type_id: 'promo' })])
    const [line] = sections[0].lines
    expect(line.cells[0]).toEqual({ units: 4, dollars: null, isExcluded: true, noCostItems: 0 })
    // December has no entries: the line is zero, and the item is still excluded
    expect(line.cells[1]).toMatchObject({ units: 0, dollars: 0, isExcluded: false })
    expect(line.items[0].cells[1]).toMatchObject({ units: 0, dollars: null, isExcluded: true })
  })

  it('counts an item on two lines once in the total', () => {
    const { sections, periods } = build([
      move('b-none', '2026-11-05', -1, 'consume', { kit_type_id: 'stem' }),
      move('b-none', '2026-11-05', -1, 'consume', { kit_type_id: 'zebra' }),
      move('a-cost', '2026-11-05', -1, 'consume', { kit_type_id: 'zebra' }),
    ])
    expect(sections[0].totals[0]).toMatchObject({ dollars: 10, noCostItems: 1 })
    expect(periods[0].leftOut[0].noCostSkus).toEqual(['B-NONE'])
  })
})

describe('check', () => {
  it('reports the period, section and SKUs of a failed check', () => {
    const reports = run([move('a-cost', '2026-12-05', -1, 'consume')])
    expect(buildCogsView(ITEMS, reports, 'month').hasFailures).toBe(false)

    Object.assign(reports[1].cogs.adjustments.check, { dollars: 'failed', failedItemIds: ['c-cost', 'a-cost'] })
    const { periods, hasFailures } = buildCogsView(ITEMS, reports, 'month')
    expect(hasFailures).toBe(true)
    expect(periods.map((period) => period.failures)).toEqual([
      [], [{ key: 'adjustments', name: 'Adjustments', skus: ['A-COST', 'C-COST'] }],
    ])
  })

  it('reports a failed check in units', () => {
    const reports = run([])
    Object.assign(reports[0].cogs.shipments.check, { units: 'failed', failedItemIds: ['b-none'] })
    expect(buildCogsView(ITEMS, reports, 'month').periods[0].failures).toEqual([
      { key: 'shipments', name: 'Shipments', skus: ['B-NONE'] },
    ])
  })
})
