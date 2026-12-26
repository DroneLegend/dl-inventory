// Tests for sorting reports, and for the total row. Run with: npm test

import { describe, expect, it } from 'vitest'
import { buildReport } from './report-build'
import type { ReportData } from './report-data'
import { buildReportExport, type FinishedReport } from './report-export'
import { buildFilterOptions } from './report-filters'
import { parseReportSearch, type RawSearchParams } from './report-periods'
import { nextSort, parseSort, type Sort } from './report-sort'

// ---- Made-up data ------------------------------------------------------------

const TODAY = '2026-12-24'
const DECEMBER = '2026-12-01..2026-12-31'
const item = (id: string, name: string, product_line_id: string | null = null, exclude_from_value = false) =>
  ({ id, sku: id.toUpperCase(), name, product_line_id, source: '', is_active: true, exclude_from_value })
let nextId = 0
const move = (
  item_id: string, date: string, quantity: number, transaction_type: string,
  kit_type_id: string | null = null, reason_id: string | null = null
) => ({
  id: `t${nextId++}`, item_id, quantity, transaction_date: date, transaction_type,
  created_at: `${date}T12:00:00Z`, kit_type_id, reason_id,
})
const cost = (item_id: string, unit_cost: number) =>
  ({ id: `c-${item_id}`, item_id, effective_date: '2026-01-01', unit_cost, created_at: '2026-01-01T12:00:00Z' })
const kit = (id: string, report_line: string) => ({ id, report_line, name: id, is_active: true, sort_order: 0 })

const DATA: ReportData = {
  items: [
    item('f', 'Zebra'), item('e', 'apple', 'p1', true), item('d', 'Mango', 'p1'), item('c', 'Kiwi', 'p1'),
    item('b', 'Banana'), item('a', 'Cherry', 'p1'),
  ],
  transactions: [
    move('a', '2026-11-05', 10, 'receive'), move('b', '2026-11-05', -4, 'adjust'),
    move('c', '2026-11-05', 9, 'receive'), // no cost
    move('d', '2026-11-05', 10, 'receive'), move('e', '2026-11-05', 50, 'receive'),
    move('a', '2026-12-05', -1, 'consume', 'big'), move('d', '2026-12-05', -2, 'consume', 'big'),
    move('d', '2026-12-05', -5, 'consume', 'small'), move('c', '2026-12-05', -3, 'consume', 'nocost'),
    move('a', '2026-12-05', -8, 'consume'), // unclassified, and the most units
  ],
  costChanges: [cost('a', 5), cost('b', 2), cost('d', 5), cost('f', 1)],
  receiptCosts: [], reasons: [], bomItems: [],
  kitTypes: [kit('big', 'Big'), kit('small', 'Small'), kit('nocost', 'Any')],
  productLines: [{ id: 'p1', name: 'Line one', is_active: true, sort_order: 0 }],
}

function run(params: RawSearchParams, data = DATA): FinishedReport {
  const { choices, periods, dates, errors } = parseReportSearch(params, TODAY)
  expect(errors).toEqual([])
  const { report, error } = buildReport({ data, options: buildFilterOptions(data), choices, periods, dates, today: TODAY })
  if (report === null) throw new Error(error)
  return report
}
function order(params: RawSearchParams): string {
  const report = run(params)
  if (report.kind === 'cogs') throw new Error('Not for COGS')
  return report.view.rows.map((row) => row.itemId).join('')
}
const lines = (sort: string) => {
  const report = run({ view: 'cogs', sort })
  if (report.kind !== 'cogs') throw new Error('Not the COGS view')
  return report.view.sections[0].lines.map((line) => `${line.name}:${line.items.map((row) => row.itemId).join('')}`)
}

// ---- Clicking a heading ------------------------------------------------------

describe('clicks on a heading', () => {
  const click = (sort: Sort | null, key: 'sku' | 'units', period: string | null) => nextSort('value', sort, key, period)
  it('starts text with A and numbers with the largest, then turns around, then stops', () => {
    const text = click(null, 'sku', null)
    expect(text?.direction).toBe('asc')
    expect(click(text, 'sku', null)?.direction).toBe('desc')
    expect(click(click(text, 'sku', null), 'sku', null)).toBeNull()
    const number = click(null, 'units', DECEMBER)
    expect(number?.direction).toBe('desc')
    expect(click(number, 'units', DECEMBER)?.direction).toBe('asc')
    expect(click(click(number, 'units', DECEMBER), 'units', DECEMBER)).toBeNull()
  })
  it('starts again in another period', () => {
    const november = '2026-11-01..2026-11-30'
    expect(click(click(null, 'units', DECEMBER), 'units', november)).toEqual({ key: 'units', period: november, direction: 'desc' })
  })
  it('knows the Report line only in the COGS view', () => {
    expect(parseSort('cogs', 'line_desc')).toEqual({ key: 'line', period: null, direction: 'desc' })
    expect(parseSort('value', 'line_desc')).toBeNull()
  })
})

// ---- Rows --------------------------------------------------------------------

describe('the order of items', () => {
  it('is by SKU without a sorting', () => {
    expect(order({})).toBe('abcdef')
  })
  it('sorts text, whatever its capital letters', () => {
    expect(order({ sort: 'name_asc' })).toBe('ebacdf')
    expect(order({ sort: 'name_desc' })).toBe('fdcabe')
    expect(order({ sort: 'sku_desc' })).toBe('fedcba')
  })
  it('sorts numbers, with negative ones below zero and equal ones by SKU', () => {
    const november = '2026-11-01..2026-11-30'
    expect(order({ sort: `units_desc_${november}` })).toBe('eadcfb')
    expect(order({ sort: `units_asc_${november}` })).toBe('bfcade')
    expect(order({ sort: `units_desc_${DECEMBER}` })).toBe('ecdafb')
  })
  it('has unknown values last in both directions', () => {
    // C has no cost and E is excluded
    expect(order({ sort: `value_desc_${DECEMBER}` })).toBe('dafbce')
    expect(order({ sort: `value_asc_${DECEMBER}` })).toBe('bfadce')
    expect(order({ sort: `unitCost_desc_${DECEMBER}` })).toBe('adbfce')
    // The percentage of B (below zero) and F (zero) cannot be worked out either
    expect(order({ sort: 'changePercent_desc' })).toBe('dabcef')
    expect(order({ sort: 'changePercent_asc' })).toBe('adbcef')
    expect(order({ sort: 'changeUnits_asc' })).toBe('adcbef')
  })
  it('sorts balances on dates', () => {
    expect(order({ mode: 'dates', date: ['2026-11-30', '2026-12-24'], sort: 'units_asc_2026-11-30' })).toBe('bfcade')
  })
  it('sorts Movement by dollars when they are shown, otherwise by units', () => {
    const sort = `opening_desc_${DECEMBER}`
    expect(order({ view: 'movement', sort })).toBe('adfbce')
    expect(order({ view: 'movement', sort, show: 'units' })).toBe('eadcfb')
  })
  it('sorts within groups, and keeps the order of the groups', () => {
    const report = run({ group: 'line', sort: 'sku_desc' })
    if (report.kind !== 'value') throw new Error('Not the value view')
    expect(report.grouped!.groups.map(({ name, rows }) => [name, rows.map((row) => row.itemId).join('')])).toEqual([
      ['Line one', 'edca'], ['No product line', 'fb'],
    ])
    expect(report.grouped!.problems).toEqual([])
    // The export has the same order
    const { rows } = buildReportExport(report, 'now')
    const skus = rows.filter((row) => row.type === 'item').map(({ cells }) => cells[2] && cells[2].value)
    expect(skus.join('')).toBe('EDCAFB')
  })
  it('is the default when the column or its period is not in the table', () => {
    for (const params of [
      { sort: `units_desc_${DECEMBER}`, show: 'dollars' },
      { sort: `units_desc_${DECEMBER}`, column: ['value'] },
      { sort: 'units_desc_2020-01-01..2020-01-31' },
      { sort: 'changeUnits_desc', count: '1' },
    ]) {
      expect(order(params)).toBe('abcdef')
      expect(parseReportSearch(params, TODAY)).toMatchObject({ errors: [], choices: { sort: null } })
    }
  })
})

describe('the order of report lines', () => {
  it('is by name, with Unclassified last', () => {
    expect(lines('line_asc')).toEqual(['Any:c', 'Big:ad', 'Small:d', 'Unclassified:a'])
    expect(lines('line_desc')).toEqual(['Small:d', 'Big:ad', 'Any:c', 'Unclassified:a'])
  })
  it('sorts lines and their items by a number', () => {
    // Any and Big both have 3 units, so they stay in the default order
    expect(lines(`units_desc_${DECEMBER}`)).toEqual(['Small:d', 'Any:c', 'Big:da', 'Unclassified:a'])
    expect(lines(`totalCost_asc_${DECEMBER}`)).toEqual(['Big:ad', 'Small:d', 'Any:c', 'Unclassified:a'])
  })
  it('sorts only the items by SKU', () => {
    expect(lines('sku_desc')).toEqual(['Any:c', 'Big:da', 'Small:d', 'Unclassified:a'])
  })
})

// ---- Columns in the export ---------------------------------------------------

describe('the export', () => {
  const table = (params: RawSearchParams) =>
    buildReportExport(run(params), 'now').rows
      .filter(({ type }) => type === 'header' || type === 'item' || type === 'total')
      .map(({ cells }) => cells.map((cell) => cell && cell.value))

  it('has the same columns in the same order', () => {
    expect(table({ column: ['value', 'units', 'changeValue'], count: '2' })[0]).toEqual([
      'SKU', 'Name', 'November 2026 Value', 'November 2026 Units', 'December 2026 Value', 'December 2026 Units', 'Change Value',
    ])
    expect(table({ view: 'movement', count: '1', column: ['closing', 'costChange', 'used'], show: 'units' })[0])
      .toEqual(['SKU', 'Name', 'December 2026 Closing units', 'December 2026 Used units'])
    expect(table({ view: 'movement', count: '1', column: ['closing', 'costChange'] })[0])
      .toEqual(['SKU', 'Name', 'December 2026 Closing units', 'December 2026 Closing value', 'December 2026 Cost change value'])
  })
  it('has "Items with no cost" only with dollars', () => {
    const names = (show: string) => table({ view: 'cogs', count: '1', show })[0].slice(5)
    expect(names('dollars')).toEqual(['December 2026 Total cost', 'December 2026 Items with no cost'])
    expect(names('units')).toEqual(['December 2026 Units'])
  })
  it('has rows as wide as the header', () => {
    for (const view of ['value', 'movement', 'cogs']) {
      for (const show of ['both', 'units', 'dollars']) {
        for (const group of view === 'cogs' ? [undefined] : [undefined, 'line']) {
          const rows = table({ view, show, ...(group ? { group } : {}) })
          expect(new Set(rows.map((row) => row.length)).size).toBe(1)
        }
      }
    }
  })
  it('keeps the checks when columns are left out', () => {
    const report = run({ view: 'movement', column: 'used', group: 'line' })
    if (report.kind !== 'movement') throw new Error('Not the movement view')
    expect(report.view.hasFailures).toBe(false)
    expect(report.grouped!.problems).toEqual([])
    expect(report.view.periods).toEqual((run({ view: 'movement' }) as typeof report).view.periods)
  })
})

// ---- The total row -----------------------------------------------------------

describe('the total row without known costs', () => {
  // The last row of the table, for these items only
  function totalOf(ids: string[], params: RawSearchParams = {}) {
    const data = { ...DATA, items: DATA.items.filter(({ id }) => ids.includes(id)) }
    const report = run({ count: '1', ...params }, data)
    const content = buildReportExport(report, 'now')
    expect(content.rows.some(({ cells }) => String(cells[0]?.value).startsWith('ERROR'))).toBe(false)
    return content.rows.filter((row) => row.type === 'total').pop()!.cells.slice(1).map((cell) => cell && cell.value)
  }
  it('says "No cost" when no item has a cost', () => {
    expect(totalOf(['c'])).toEqual([null, 6, null, 'No cost'])
    expect(totalOf(['c', 'e'])).toEqual([null, 56, null, 'No cost'])
    expect(totalOf(['c'], { count: '2' }).slice(-3)).toEqual([-3, 'No cost', 'n/a'])
  })
  it('says "Excluded" when all items are excluded', () => {
    expect(totalOf(['e'])).toEqual([null, 50, null, 'Excluded'])
    expect(totalOf(['e'], { count: '2' }).slice(-3)).toEqual([0, 'Excluded', 'n/a'])
  })
  it('shows the known dollars of mixed items', () => {
    expect(totalOf(['c', 'd', 'e'])).toEqual([null, 59, null, 15])
  })
  it('keeps $0.00 for a report without items, and for a real zero', () => {
    expect(totalOf([])).toEqual([null, 0, null, 0])
    expect(totalOf(['f'])).toEqual([null, 0, null, 0])
  })
  it('does not upset the subtotal check when the first cost comes later', () => {
    // Nothing is known in November, and everything is in December
    const later = { ...cost('c', 4), effective_date: '2026-12-01' }
    const data = { ...DATA, items: DATA.items.filter(({ id }) => id === 'c'), costChanges: [later] }
    const report = run({ group: 'line' }, data)
    if (report.kind !== 'value') throw new Error('Not the value view')
    expect(report.view.totals.map(({ dollars }) => dollars)).toEqual([null, 24])
    expect(report.view.totalChange).toEqual({ units: -3, value: null, percent: null })
    expect(report.grouped!.problems).toEqual([])
  })
  it('works for each Movement column, also with groups', () => {
    // Without a cost, the stock is unknown. Nothing received is a real $0.00.
    const total = totalOf(['c'], { view: 'movement', show: 'dollars' })
    expect(total).toEqual([null, 'No cost', 0, 'No cost', 0, 0, 'No cost'])
    expect(totalOf(['e'], { view: 'movement', show: 'dollars' }).slice(1)).toEqual(Array(6).fill('Excluded'))
    expect(totalOf(['c'], { count: '2', group: 'line' }).slice(-2)).toEqual(['No cost', 'n/a'])
    expect(totalOf(['c'], { view: 'movement', group: 'line' })).toContain('No cost')
  })
})
