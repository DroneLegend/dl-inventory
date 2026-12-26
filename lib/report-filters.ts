// -----------------------------------------------------------------------------
// Report Filters
// -----------------------------------------------------------------------------
// Chooses the items of a report, before anything is calculated. It never touches
// transactions or costs, because the cost of an item needs its full history.
//
// Within one filter, an item matches if it matches any chosen value. Between
// filters, it must match every filter that is used.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import type { DateBalances, PeriodReport } from './reports'

// ---- The choices -------------------------------------------------------------

// The filters that are lists with check boxes. They are also the names in the
// page address.
export const LIST_FILTERS = ['line', 'kit', 'source', 'item'] as const
export type ListFilter = (typeof LIST_FILTERS)[number]
export const STATUSES = ['all', 'active', 'inactive'] as const
export type Status = (typeof STATUSES)[number]

// For each list: the chosen values, or null when everything is selected, which
// means that the filter is not used. An empty list means nothing is selected.
export type ReportFilters = Record<ListFilter, string[] | null> & { status: Status }

export const NO_FILTERS: ReportFilters = { line: null, kit: null, source: null, item: null, status: 'all' }

// How each filter is called: above its list, and in "Choose at least one ..."
export const FILTER_NAMES: Record<ListFilter, { title: string; one: string }> = {
  line: { title: 'Product line', one: 'product line' },
  kit: { title: 'Kit type', one: 'kit type' },
  source: { title: 'Source', one: 'source' },
  item: { title: 'Items', one: 'item' },
}
export const STATUS_LABELS: Record<Status, string> = {
  all: 'All items', active: 'Active items', inactive: 'Inactive items',
}

// The value for "No product line". Real ones are long ids, so it cannot be one.
export const NO_LINE = 'none'
// The value for "No source". A real source always has text.
export const NO_SOURCE = ''

// Sources that differ only in outer spaces or capital letters are the same
export const sourceKey = (source: string) => source.trim().toLowerCase()

export function countFilters(filters: ReportFilters): number {
  return LIST_FILTERS.filter((key) => filters[key] !== null).length + (filters.status === 'all' ? 0 : 1)
}

// ---- What can be chosen ------------------------------------------------------

export type FilterItem = {
  id: string
  sku: string
  name: string
  is_active: boolean
  product_line_id: string | null
  source: string // '' = none
}
type Named = { id: string; name: string; is_active: boolean }
export type FilterData = {
  items: FilterItem[]
  productLines: Named[] // in the order of the Settings page, also retired ones
  kitTypes: Named[] // in order, also inactive ones
  bomItems: { item_id: string; kit_type_id: string }[]
}

// `short` is the name in the notice above the table, if it is not the label
export type FilterOption = { value: string; label: string; short?: string }
export type FilterOptions = Record<ListFilter, FilterOption[]>

const bySku = (a: FilterItem, b: FilterItem) => a.sku.localeCompare(b.sku)

// Everything that can be chosen, in the order it is shown
export function buildFilterOptions({ items, productLines, kitTypes }: FilterData): FilterOptions {
  const sorted = [...items].sort(bySku)

  // Each source once, spelled as on the first item that has it
  const sources = new Map<string, string>()
  for (const { source } of sorted) {
    const key = sourceKey(source)
    if (key !== NO_SOURCE && !sources.has(key)) sources.set(key, source.trim())
  }

  return {
    line: [
      ...productLines.map((line) => ({ value: line.id, label: line.is_active ? line.name : `${line.name} (retired)` })),
      { value: NO_LINE, label: 'No product line' },
    ],
    kit: kitTypes.map((kit) => ({ value: kit.id, label: kit.is_active ? kit.name : `${kit.name} (inactive)` })),
    source: [
      ...Array.from(sources.values()).sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name })),
      { value: NO_SOURCE, label: 'No source' },
    ],
    item: sorted.map((item) => ({
      value: item.id,
      label: `${item.sku} ${item.name}${item.is_active ? '' : ' (inactive)'}`,
      short: item.sku,
    })),
  }
}

// The product line and source of an item, as the value of its option
export function optionOf(item: FilterItem, filter: 'line' | 'source', options: FilterOptions): string {
  if (filter === 'line') {
    return options.line.some(({ value }) => value === item.product_line_id) ? item.product_line_id! : NO_LINE
  }
  const key = sourceKey(item.source)
  return options.source.find(({ value }) => sourceKey(value) === key)?.value ?? NO_SOURCE
}

// ---- Checking the choices ----------------------------------------------------

export const UNKNOWN_FILTER = 'A filter in this address no longer exists. Clear the filters and choose again.'

// Compare the chosen values with what exists now. The result has them in the
// order and spelling of the options. A list with everything selected is not used.
export function checkFilters(
  filters: ReportFilters,
  options: FilterOptions
): { filters: ReportFilters; error: null } | { filters: null; error: string } {
  const checked = { ...filters }
  for (const key of LIST_FILTERS) {
    const chosen = filters[key]
    if (chosen === null) continue
    const clean = (value: string) => (key === 'source' ? sourceKey(value) : value)
    const wanted = new Set(chosen.map(clean))
    const found = options[key].filter(({ value }) => wanted.has(clean(value)))
    if (found.length !== wanted.size) return { filters: null, error: UNKNOWN_FILTER }
    checked[key] = found.length === options[key].length ? null : found.map(({ value }) => value)
  }
  return { filters: checked, error: null }
}

// ---- Choosing the items ------------------------------------------------------

// The filters must come from checkFilters()
export function chooseItems<T extends FilterItem>(
  data: Omit<FilterData, 'items'> & { items: T[] },
  filters: ReportFilters,
  options: FilterOptions
): T[] {
  const { line, kit, source, item: ids, status } = filters
  // Everything in the parts list of a chosen kit type
  const inKits =
    kit && new Set(data.bomItems.filter((bom) => kit.includes(bom.kit_type_id)).map((bom) => bom.item_id))

  return data.items.filter((item) =>
    (line === null || line.includes(optionOf(item, 'line', options))) &&
    (inKits === null || inKits.has(item.id)) &&
    (source === null || source.includes(optionOf(item, 'source', options))) &&
    (ids === null || ids.includes(item.id)) &&
    (status === 'all' || item.is_active === (status === 'active'))
  )
}

// Example: "Product line: Retail, Marketing. Source: Amazon."
export function describeFilters(filters: ReportFilters, options: FilterOptions): string {
  const parts = LIST_FILTERS.flatMap((key) => {
    const chosen = filters[key]
    if (chosen === null) return []
    const names = options[key].filter(({ value }) => chosen.includes(value)).map(({ label, short }) => short ?? label)
    return [`${FILTER_NAMES[key].title}: ${names.join(', ')}.`]
  })
  if (filters.status !== 'all') parts.push(`Status: ${STATUS_LABELS[filters.status]}.`)
  return parts.join(' ')
}

// ---- Hiding empty items ------------------------------------------------------

const isNotZero = (amount: number | null) => amount !== null && amount !== 0

// The items without stock or activity in every period. An item with a value, or
// with a check that failed, is never one of them.
export function emptyInPeriods(reports: PeriodReport[]): Set<string> {
  return emptyInAll(reports.map(({ movement }) => movement.rows), (row) =>
    !row.hasStockOrActivity &&
    row.unitCheck.status !== 'failed' &&
    row.dollarCheck.status !== 'failed' &&
    !Object.values(row.dollars).some(isNotZero)
  )
}

// The items without units on every date. An item with a value is never one of them.
export function emptyOnDates(balances: DateBalances[]): Set<string> {
  return emptyInAll(balances.map(({ rows }) => rows), (row) => row.units === 0 && !isNotZero(row.value))
}

function emptyInAll<Row extends { itemId: string }>(columns: Row[][], isEmpty: (row: Row) => boolean): Set<string> {
  const all = columns.flat()
  const kept = new Set(all.filter((row) => !isEmpty(row)).map((row) => row.itemId))
  return new Set(all.map((row) => row.itemId).filter((id) => !kept.has(id)))
}
