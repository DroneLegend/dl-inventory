// Tests for choosing the items of a report. Run with: npm test

import { describe, expect, it } from 'vitest'
import {
  buildFilterOptions,
  checkFilters,
  chooseItems,
  countFilters,
  describeFilters,
  NO_FILTERS,
  UNKNOWN_FILTER,
  type FilterData,
  type ReportFilters,
} from './report-filters'

const item = (id: string, product_line_id: string | null, source: string, is_active = true) => ({
  id, sku: id.toUpperCase(), name: `Item ${id}`, product_line_id, source, is_active,
})
const DATA: FilterData = {
  // Not in order of SKU
  items: [
    item('d', null, 'Zeta', false), item('a', 'retail', 'Amazon'), item('b', 'old', '  AMAZON '), item('c', 'retail', ''),
  ],
  productLines: [
    { id: 'retail', name: 'Retail', is_active: true }, { id: 'promo', name: 'Promo', is_active: true },
    { id: 'old', name: 'Old line', is_active: false },
  ],
  kitTypes: [
    { id: 'starter', name: 'Starter', is_active: true }, { id: 'past', name: 'Past kit', is_active: false },
    { id: 'bare', name: 'Bare kit', is_active: true },
  ],
  bomItems: [
    { item_id: 'a', kit_type_id: 'starter' }, { item_id: 'c', kit_type_id: 'starter' },
    { item_id: 'a', kit_type_id: 'past' }, { item_id: 'd', kit_type_id: 'past' },
  ],
}
const OPTIONS = buildFilterOptions(DATA)

function check(filters: Partial<ReportFilters>): ReportFilters {
  const result = checkFilters({ ...NO_FILTERS, ...filters }, OPTIONS)
  if (result.error !== null) throw new Error(result.error)
  return result.filters
}
const choose = (filters: Partial<ReportFilters>) =>
  chooseItems(DATA, check(filters), OPTIONS).map(({ id }) => id).sort().join('')

describe('what can be chosen', () => {
  it('has product lines in their order, also retired ones, then "No product line"', () => {
    expect(OPTIONS.line.map(({ label }) => label)).toEqual(['Retail', 'Promo', 'Old line (retired)', 'No product line'])
  })
  it('has inactive kit types', () => {
    expect(OPTIONS.kit.map(({ label }) => label)).toEqual(['Starter', 'Past kit (inactive)', 'Bare kit'])
  })
  it('has each source once, by name, then "No source"', () => {
    expect(OPTIONS.source).toEqual([
      { value: 'Amazon', label: 'Amazon' }, { value: 'Zeta', label: 'Zeta' }, { value: '', label: 'No source' },
    ])
  })
  it('has the items by SKU', () => {
    expect(OPTIONS.item.map(({ label }) => label)).toEqual(['A Item a', 'B Item b', 'C Item c', 'D Item d (inactive)'])
  })
})

describe('choosing items', () => {
  it('has every item without filters', () => {
    expect(choose({})).toBe('abcd')
  })
  it('filters by product line', () => {
    expect(choose({ line: ['retail'] })).toBe('ac')
    expect(choose({ line: ['retail', 'old'] })).toBe('abc')
    expect(choose({ line: ['none'] })).toBe('d')
  })
  it('filters by the parts list of a kit type', () => {
    expect(choose({ kit: ['starter'] })).toBe('ac')
    expect(choose({ kit: ['starter', 'past'] })).toBe('acd')
  })
  it('filters by source, whatever its spaces and capital letters', () => {
    expect(choose({ source: ['Amazon'] })).toBe('ab')
    expect(choose({ source: [' amaZON'] })).toBe('ab')
    expect(choose({ source: [''] })).toBe('c')
  })
  it('filters by status', () => {
    expect(choose({ status: 'active' })).toBe('abc')
    expect(choose({ status: 'inactive' })).toBe('d')
  })
  it('filters by single items', () => {
    expect(choose({ item: ['d', 'a'] })).toBe('ad')
  })
  it('needs a match in every filter that is used', () => {
    expect(choose({ line: ['retail'], source: ['Amazon'] })).toBe('a')
    expect(choose({ line: ['retail'], source: ['Zeta'] })).toBe('')
    expect(choose({ kit: ['past'], status: 'inactive' })).toBe('d')
  })
  it('finds nothing for a kit type without parts', () => {
    expect(choose({ kit: ['bare'] })).toBe('')
  })
  it('counts a product line that is not in the list as "No product line"', () => {
    const data = { ...DATA, items: [item('x', 'gone', '')] }
    const options = buildFilterOptions(data)
    expect(chooseItems(data, { ...NO_FILTERS, line: ['none'] }, options)).toHaveLength(1)
  })
})

describe('checking the choices', () => {
  it('does not use a filter with everything selected', () => {
    const filters = check({ line: ['none', 'old', 'promo', 'retail'], source: ['', 'zeta', 'amazon'] })
    expect(filters).toEqual(NO_FILTERS)
    expect(countFilters(filters)).toBe(0)
  })
  it.each([
    [{ line: ['gone'] }], [{ kit: ['starter', 'gone'] }], [{ source: ['eBay'] }], [{ item: ['gone'] }],
  ])('refuses a value that no longer exists: %j', (filters) => {
    expect(checkFilters({ ...NO_FILTERS, ...filters }, OPTIONS)).toEqual({ filters: null, error: UNKNOWN_FILTER })
  })
  it('counts and describes the filters that are used', () => {
    const filters = check({ line: ['old', 'retail'], source: ['AMAZON', ''], item: ['b', 'a'], status: 'active' })
    expect(countFilters(filters)).toBe(4)
    expect(describeFilters(filters, OPTIONS)).toBe(
      'Product line: Retail, Old line (retired). Source: Amazon, No source. Items: A, B. Status: Active items.'
    )
  })
})
