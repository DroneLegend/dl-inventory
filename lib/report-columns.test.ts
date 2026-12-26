// Tests for choosing the columns of a report. Run with: npm test

import { describe, expect, it } from 'vitest'
import { MOVEMENT_COLUMNS } from './movement-view'
import {
  chosenColumns,
  defaultColumns,
  isAvailable,
  moveColumn,
  orderForForm,
  shownColumns,
} from './report-columns'
import { buildExportHref, buildReportsHref, defaultChoices, parseReportSearch, type RawSearchParams } from './report-periods'

const TODAY = '2026-12-24'
const parse = (params: RawSearchParams) => parseReportSearch(params, TODAY)

describe('units, dollars or both', () => {
  it('has every column by default', () => {
    expect(shownColumns('value', null, 'both', 2)).toEqual(defaultColumns('value'))
    expect(shownColumns('movement', null, 'both', 2)).toEqual(MOVEMENT_COLUMNS.map(({ key }) => key))
    expect(shownColumns('cogs', null, 'both', 1)).toEqual(['units', 'unitCost', 'totalCost'])
  })
  it('leaves out dollars, or units and unit costs', () => {
    expect(shownColumns('value', null, 'units', 2)).toEqual(['units', 'changeUnits'])
    expect(shownColumns('value', null, 'dollars', 2)).toEqual(['value', 'changeValue', 'changePercent'])
    expect(shownColumns('movement', null, 'units', 2)).toEqual(['opening', 'received', 'used', 'adjustments', 'closing'])
    expect(shownColumns('movement', null, 'dollars', 2)).toContain('costChange')
    expect(shownColumns('cogs', null, 'units', 2)).toEqual(['units'])
    expect(shownColumns('cogs', null, 'dollars', 2)).toEqual(['totalCost'])
  })
  it('has no change columns with one period', () => {
    expect(shownColumns('value', null, 'both', 1)).toEqual(['units', 'unitCost', 'value'])
    expect(isAvailable('value', 'changeUnits', 'both', 1)).toBe(false)
  })
})

describe('order', () => {
  it('keeps the chosen order, with the change columns at the end', () => {
    expect(shownColumns('value', ['changeValue', 'value', 'changeUnits', 'units'], 'both', 2))
      .toEqual(['value', 'units', 'changeValue', 'changeUnits'])
  })
  it('is not a choice when it is the default', () => {
    expect(chosenColumns('cogs', ['units', 'unitCost', 'totalCost'])).toBeNull()
    expect(chosenColumns('cogs', ['unitCost', 'units', 'totalCost'])).toEqual(['unitCost', 'units', 'totalCost'])
  })
  it('keeps the place of a column that is not chosen', () => {
    expect(orderForForm('value', ['units', 'value'])).toEqual(defaultColumns('value'))
    expect(orderForForm('cogs', ['totalCost', 'units'])).toEqual(['totalCost', 'units', 'unitCost'])
    expect(orderForForm('cogs', [])).toEqual(defaultColumns('cogs'))
  })
  it('moves columns, but not into or out of the change columns', () => {
    const order = defaultColumns('value')
    expect(moveColumn('value', order, 'value', -1).slice(0, 3)).toEqual(['units', 'value', 'unitCost'])
    for (const [key, step] of [['units', -1], ['value', 1], ['changeUnits', -1], ['changePercent', 1]] as const) {
      expect(moveColumn('value', order, key, step)).toBe(order)
    }
  })
})

describe('the address', () => {
  it('leaves out the defaults', () => {
    const { choices } = parse({ show: 'both', column: ['units', 'unitCost', 'value', 'changeUnits', 'changeValue', 'changePercent'] })
    expect(choices).toMatchObject({ show: 'both', columns: null, sort: null })
    expect(buildReportsHref(choices)).toBe(buildReportsHref(defaultChoices(TODAY)))
    expect(buildReportsHref(choices)).not.toMatch(/show|column|sort/)
  })

  it('writes and reads every value', () => {
    const choices = {
      ...defaultChoices(TODAY), show: 'dollars' as const, columns: ['value', 'units', 'changeValue'] as const,
      sort: { key: 'value', period: '2026-11-01..2026-11-30', direction: 'asc' } as const,
    }
    const href = buildReportsHref({ ...choices, columns: [...choices.columns] })
    expect(href).toContain('&show=dollars&column=value&column=units&column=changeValue&sort=value_asc_2026-11-01..2026-11-30')
    const search = new URLSearchParams(href.split('?')[1])
    const params = Object.fromEntries(Array.from(search.keys()).map((key) => [key, search.getAll(key)]))
    // Units are not shown now, but the choice is kept
    expect(parse(params)).toMatchObject({ errors: [], choices })
    expect(buildExportHref({ ...choices, columns: [...choices.columns] }, 'xlsx')).toContain('column=changeValue&sort=')
  })

  it('needs a column', () => {
    const message = ['Choose at least one column.']
    expect(buildReportsHref({ ...defaultChoices(TODAY), columns: [] })).toContain('column=none')
    expect(parse({ column: 'none' })).toMatchObject({ errors: message, periods: [], choices: { columns: [] } })
    // Chosen, but left out by "Show" or by having one period
    expect(parse({ column: 'units', show: 'dollars' }).errors).toEqual(message)
    expect(parse({ column: 'changeUnits', count: '1' }).errors).toEqual(message)
    expect(parse({ mode: 'dates', date: '2026-12-01', column: 'changeUnits' }).errors).toEqual(message)
    expect(parse({ column: 'changeUnits' }).errors).toEqual([])
  })

  it('refuses wrong and repeated values', () => {
    const errorsOf = (params: RawSearchParams) => parse(params).errors
    expect(errorsOf({ show: 'all' })).toEqual(['The page address has an unknown choice of units or dollars.'])
    expect(errorsOf({ show: ['units', 'units'] })).toEqual(['The page address has more than one choice of units or dollars.'])
    expect(errorsOf({ column: 'opening' })).toEqual(['The page address has an unknown column.'])
    expect(errorsOf({ column: ['units', 'none'] })).toEqual(['The page address has an unknown column.'])
    expect(errorsOf({ column: ['units', 'units'] })).toEqual(['The page address has the same column more than once.'])
    expect(errorsOf({ sort: ['sku_asc', 'sku_desc'] })).toEqual(['The page address has more than one sorting.'])
    for (const sort of [
      '', 'sku', 'sku_up', 'line_asc', 'opening_asc_2026-12-01..2026-12-31', 'units_desc', 'changeUnits_asc_2026-12-01',
      'sku_asc_2026-12-01', 'units_desc_2026-12', 'toString_asc',
    ]) {
      expect(errorsOf({ sort })).toEqual(['The page address has an unknown sorting.'])
    }
  })
})
