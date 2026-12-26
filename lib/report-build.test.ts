// Tests for whole reports with filters, groups and hidden items, on the page and
// in the export. Run with: npm test

import { describe, expect, it } from 'vitest'
import { buildReport } from './report-build'
import { writeCsv } from './report-csv'
import type { ReportData } from './report-data'
import { buildReportExport, type FinishedReport } from './report-export'
import { buildFilterOptions, UNKNOWN_FILTER } from './report-filters'
import { groupMovementRows, groupValueRows } from './report-groups'
import { parseReportSearch, type RawSearchParams } from './report-periods'

// ---- Made-up data ------------------------------------------------------------

const TODAY = '2026-12-24'
const item = (
  id: string, product_line_id: string | null, source: string,
  options: { is_active?: boolean; exclude_from_value?: boolean } = {}
) => ({
  id, sku: id.toUpperCase(), name: `Item ${id}`, product_line_id, source,
  is_active: true, exclude_from_value: false, ...options,
})
let nextId = 0
const move = (item_id: string, transaction_date: string, quantity: number, transaction_type: string) => ({
  id: `t${nextId++}`, item_id, quantity, transaction_date, transaction_type,
  created_at: `${transaction_date}T12:00:00Z`,
  kit_type_id: transaction_type === 'consume' ? 'kit' : null, reason_id: null,
})
const cost = (item_id: string, effective_date: string, unit_cost: number) => ({
  id: `${item_id}-${effective_date}`, item_id, effective_date, unit_cost, created_at: `${effective_date}T12:00:00Z`,
})

const DATA: ReportData = {
  items: [
    item('f-idle', 'retail', 'Amazon'),
    item('e-inout', null, ''),
    item('d-excluded', 'promo', '', { exclude_from_value: true }),
    item('c-none', 'old', 'Zeta'),
    item('b-none', 'retail', 'amazon '),
    item('a-normal', 'retail', 'Amazon'),
    item('g-retired', null, '', { is_active: false }), // no stock, so never shown
  ],
  transactions: [
    move('a-normal', '2026-11-05', 10, 'receive'), move('a-normal', '2026-12-05', -3, 'consume'),
    move('b-none', '2026-11-05', 4, 'receive'),
    move('c-none', '2026-11-05', 2, 'receive'),
    move('d-excluded', '2026-11-05', 7, 'receive'),
    // In and out in the same month: no stock at the end, but there was activity
    move('e-inout', '2026-12-05', 5, 'receive'), move('e-inout', '2026-12-06', -5, 'consume'),
  ],
  costChanges: [
    cost('a-normal', '2026-01-01', 1.005), cost('a-normal', '2026-12-10', 2),
    cost('e-inout', '2026-01-01', 3), cost('f-idle', '2026-01-01', 9),
  ],
  receiptCosts: [],
  reasons: [],
  kitTypes: [
    { id: 'kit', report_line: 'STEM', name: 'Kit', is_active: true, sort_order: 0 },
    { id: 'other', report_line: 'Other', name: 'Other kit', is_active: true, sort_order: 1 },
  ],
  productLines: [
    { id: 'old', name: 'Old line', is_active: false, sort_order: 0 },
    { id: 'retail', name: 'Retail', is_active: true, sort_order: 1 },
    { id: 'promo', name: 'Promo', is_active: true, sort_order: 2 },
  ],
  bomItems: [{ id: 'bom', item_id: 'a-normal', kit_type_id: 'kit' }],
}

// Everything from the page address to the report
function run(params: RawSearchParams, data = DATA) {
  const { choices, periods, dates, errors } = parseReportSearch(params, TODAY)
  expect(errors).toEqual([])
  return buildReport({ data, options: buildFilterOptions(data), choices, periods, dates, today: TODAY })
}
function reportOf(params: RawSearchParams, data = DATA): FinishedReport {
  const { report, error } = run(params, data)
  if (report === null) throw new Error(error)
  return report
}
function valueOf(params: RawSearchParams, data = DATA) {
  const report = reportOf({ ...params, view: 'value' }, data)
  if (report.kind !== 'value') throw new Error('Not the value view')
  return report
}
function movementOf(params: RawSearchParams, data = DATA) {
  const report = reportOf({ ...params, view: 'movement' }, data)
  if (report.kind !== 'movement') throw new Error('Not the movement view')
  return report
}
const skus = ({ view }: { view: { rows: { sku: string }[] } }) => view.rows.map((row) => row.sku)

// ---- Filters -----------------------------------------------------------------

describe('filters', () => {
  it('has the same dollars for an item with and without a filter', () => {
    for (const build of [valueOf, movementOf]) {
      const find = (params: RawSearchParams) => build(params).view.rows.find((row) => row.sku === 'A-NORMAL')
      expect(find({ item: 'a-normal' })).toEqual(find({}))
    }
    const cogs = (params: RawSearchParams) => {
      const report = reportOf({ ...params, view: 'cogs' })
      if (report.kind !== 'cogs') throw new Error('Not the COGS view')
      return report.view.sections[0].lines.flatMap((line) => line.items).find((row) => row.sku === 'A-NORMAL')
    }
    expect(cogs({ item: 'a-normal' })).toBeDefined()
    expect(cogs({ item: 'a-normal' })).toEqual(cogs({}))
  })

  it('says what the totals cover', () => {
    const report = valueOf({ line: 'retail', source: 'AMAZON' })
    expect(skus(report)).toEqual(['A-NORMAL', 'B-NONE', 'F-IDLE'])
    expect(report.columns[1].totals).toEqual({ units: 11, value: 14 })
    // The retired item without stock is not shown, so it does not count
    expect(report.notice).toBe(
      'Filtered: 3 of 6 items. The totals cover only these items. Product line: Retail. Source: Amazon.'
    )
    expect(reportOf({ view: 'cogs', status: 'active' }).notice).toBe(
      'Filtered to 6 of 7 items. The totals cover only these items. Status: Active items.'
    )
  })

  it('works for balances on dates', () => {
    const report = valueOf({ mode: 'dates', date: '2026-11-30', kit: 'kit' })
    expect(skus(report)).toEqual(['A-NORMAL'])
    expect(report.notice).toMatch(/^Filtered: 1 of 6 items\./)
  })

  it('has no notice without a filter, or with everything selected', () => {
    expect(valueOf({}).notice).toBeUndefined()
    const all = run({ line: ['old', 'retail', 'promo', 'none'] })
    expect(all.report?.notice).toBeUndefined()
    expect(all.choices.filters.line).toBeNull()
  })

  it('has no report when nothing matches, or a value no longer exists', () => {
    expect(run({ line: 'promo', source: 'Zeta' })).toMatchObject({ report: null, error: 'No items match these filters.' })
    expect(run({ item: 'gone' })).toMatchObject({ report: null, error: UNKNOWN_FILTER })
  })
})

// ---- Groups ------------------------------------------------------------------

describe('groups', () => {
  it('has them in the order of the Settings page, then "No product line"', () => {
    const { grouped } = valueOf({ group: 'line' })
    expect(grouped!.groups.map(({ name, rows }) => [name, rows.map((row) => row.sku)])).toEqual([
      ['Old line (retired)', ['C-NONE']],
      ['Retail', ['A-NORMAL', 'B-NONE', 'F-IDLE']],
      ['Promo', ['D-EXCLUDED']],
      ['No product line', ['E-INOUT']],
    ])
    expect(grouped!.problems).toEqual([])
  })

  it('has sources by name, then "No source"', () => {
    const names = movementOf({ group: 'source' }).grouped!.groups.map(({ name }) => name)
    expect(names).toEqual(['Amazon', 'Zeta', 'No source'])
  })

  it('adds up known dollars, and says when there are none', () => {
    const [old, retail, promo, none] = valueOf({ group: 'line' }).grouped!.groups
    // No known dollars at all
    expect(old).toMatchObject({ isExcluded: false, cells: [{ units: 2, dollars: null }, { units: 2, dollars: null }] })
    expect(old.change).toMatchObject({ change: { units: 0, value: null, percent: null } })
    // 10 at 1.005 is $10.05, and 7 at 2 is $14.00. B has no cost.
    expect(retail.cells).toEqual([
      { units: 14, dollars: 10.05, noCostItems: 1 }, { units: 11, dollars: 14, noCostItems: 1 },
    ])
    expect(retail.change).toMatchObject({ change: { units: -3, value: 3.95 }, noCostItems: 1 })
    // Only excluded items
    expect(promo).toMatchObject({ isExcluded: true, cells: [{ units: 7, dollars: null, noCostItems: 0 }, {}] })
    // A real $0.00
    expect(none.cells[1]).toEqual({ units: 0, dollars: 0, noCostItems: 0 })
  })

  it('has no change with one period', () => {
    expect(valueOf({ group: 'line', count: '1' }).grouped!.groups[0].change).toBeNull()
  })

  it('has a subtotal in every Movement column', () => {
    const { grouped, view } = movementOf({ group: 'line' })
    expect(grouped!.problems).toEqual([])
    const december = grouped!.groups[1].cells[1]
    expect(december.used).toEqual({ units: 3, dollars: 3.01, noCostItems: 0 })
    expect(december.closing).toEqual({ units: 11, dollars: 14, noCostItems: 1 })
    expect(view.periods[1].totals.units.closing).toBe(20)
  })

  it('reports subtotals that do not add up, in every column', () => {
    const plan = { options: [{ value: 'x', label: 'X' }], groupOf: () => 'x' }
    const { columns, view } = valueOf({})
    // A row is missing, so the subtotals are too low
    const broken = { ...view, rows: view.rows.filter((row) => row.sku !== 'A-NORMAL') }
    expect(groupValueRows(columns, broken, plan).problems).toEqual([
      { place: 'November 2026', units: 10, dollars: 10.05 },
      { place: 'December 2026', units: 7, dollars: 14 },
      { place: 'Change', units: -3, dollars: 3.95 },
    ])
    const movement = movementOf({}).view
    const { problems } = groupMovementRows({ ...movement, rows: movement.rows.slice(1) }, plan)
    expect(problems).toContainEqual({ place: 'December 2026, Used', units: 3, dollars: 3.01 })

    const report: FinishedReport = { ...valueOf({}), grouped: groupValueRows(columns, broken, plan) }
    expect(writeCsv(buildReportExport(report, 'now'))).toContain('ERROR: The subtotals do not add up to the grand total')
  })
})

// ---- Hiding empty items ------------------------------------------------------

describe('hiding empty items', () => {
  it('hides only items without stock and activity, and changes no total', () => {
    for (const build of [valueOf, movementOf]) {
      const hidden = build({ hide: 'yes' })
      expect(skus(hidden)).toEqual(['A-NORMAL', 'B-NONE', 'C-NONE', 'D-EXCLUDED', 'E-INOUT'])
      expect(hidden.hiddenNote).toBe('1 item with zero stock and no activity is hidden. The totals stay the same.')
      expect(build({ hide: 'yes', group: 'line' }).grouped!.problems).toEqual([])
      expect(build({}).hiddenNote).toBeUndefined()
    }
    expect(valueOf({ hide: 'yes' }).columns).toEqual(valueOf({}).columns)
    expect(movementOf({ hide: 'yes' }).view.periods).toEqual(movementOf({}).view.periods)
  })

  it('looks only at units for balances on dates', () => {
    const report = valueOf({ mode: 'dates', date: ['2026-11-30', '2026-12-24'], hide: 'yes' })
    expect(skus(report)).toEqual(['A-NORMAL', 'B-NONE', 'C-NONE', 'D-EXCLUDED'])
    expect(report.hiddenNote).toBe('2 items with zero stock on every date shown are hidden. The totals stay the same.')
  })
})

// ---- Export ------------------------------------------------------------------

describe('the export', () => {
  const linesOf = (params: RawSearchParams) =>
    writeCsv(buildReportExport(reportOf(params), 'now')).split('\r\n')

  it('has the notice below the periods, and only with a filter', () => {
    expect(linesOf({ source: 'zeta', count: '1' })[4]).toBe(
      'Filtered: 1 of 6 items. The totals cover only these items. Source: Zeta.'
    )
    expect(linesOf({}).join()).not.toContain('Filtered')
  })

  it('has two more columns with groups', () => {
    const lines = linesOf({ group: 'line', count: '1' })
    const start = lines.findIndex((line) => line.startsWith('Group,'))
    expect(lines[start]).toMatch(/^Group,Row type,SKU,Name,December 2026 Units,/)
    expect(lines.slice(start + 1, start + 12).map((line) => line.split(',').slice(0, 3).join())).toEqual([
      'Old line (retired),Item,C-NONE', 'Old line (retired),Subtotal,',
      'Retail,Item,A-NORMAL', 'Retail,Item,B-NONE', 'Retail,Item,F-IDLE', 'Retail,Subtotal,',
      'Promo,Item,D-EXCLUDED', 'Promo,Subtotal,',
      'No product line,Item,E-INOUT', 'No product line,Subtotal,',
      ',Total,',
    ])
    expect(lines).toContain('Retail,Subtotal,,,11,,14.00')
    expect(lines).toContain('Promo,Subtotal,,,7,,Excluded')
    expect(lines).toContain('Old line (retired),Subtotal,,,2,,No cost')
    expect(lines).toContain(',Total,,,20,,14.00')
  })

  it('has rows as wide as the header in both grouped views', () => {
    for (const view of ['value', 'movement']) {
      const { rows, nameColumns } = buildReportExport(reportOf({ view, group: 'source' }), 'now')
      const width = rows.find((row) => row.type === 'header')!.cells.length
      expect(nameColumns).toBe(4)
      for (const row of rows.filter(({ type }) => type === 'item' || type === 'total')) expect(row.cells).toHaveLength(width)
    }
  })

  it('has no group columns without groups, and no hidden items', () => {
    const lines = linesOf({ hide: 'yes' })
    expect(lines.some((line) => line.startsWith('SKU,Name,'))).toBe(true)
    expect(lines.join()).not.toContain('F-IDLE')
    expect(lines.join()).toContain('1 item with zero stock')
  })
})
