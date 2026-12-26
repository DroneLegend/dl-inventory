// -----------------------------------------------------------------------------
// Transaction Log Search Rules
// -----------------------------------------------------------------------------
// Turns the raw values in the page address (?from=...&item=...&page=...) into
// clean filters, and works out which rows belong on each page. Anyone can type
// anything into the address bar, so nothing in it is trusted.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { validateCalendarDate } from './dates'
import { UNCLASSIFIED } from './reports'

// How many transactions one page of the log shows
export const ROWS_PER_PAGE = 100

// The transaction types an admin can filter by, in the order the list shows them
export const TRANSACTION_TYPES = ['receive', 'consume', 'adjust', 'return'] as const
export type TransactionType = (typeof TRANSACTION_TYPES)[number]
// One more choice, which finds receive and return together
export const RECEIVED = 'received'
export const TYPE_FILTERS = [...TRANSACTION_TYPES, RECEIVED] as const
export const RECEIVED_TYPES: TransactionType[] = ['receive', 'return']

// Clean filters. An empty string always means "no filter".
export type TransactionFilters = {
  from: string // 'YYYY-MM-DD', inclusive
  to: string // 'YYYY-MM-DD', inclusive
  item: string // item id
  type: (typeof TYPE_FILTERS)[number] | ''
  note: string // text the note must contain
  line?: string // name of a report line; left out means "no filter"
}

export const EMPTY_FILTERS: TransactionFilters = { from: '', to: '', item: '', type: '', note: '' }

// What Next.js hands a page: a repeated value (?type=a&type=b) arrives as a list
export type RawSearchParams = Record<string, string | string[] | undefined>

// The shape of an item id (a UUID)
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// A whole number from 1 up
const PAGE_PATTERN = /^[1-9]\d*$/

// Read one address value as trimmed text. A repeated value uses the first one.
// The invisible "null" character is removed because the database refuses it.
function readText(value: string | string[] | undefined): string {
  const first = Array.isArray(value) ? value[0] : value
  return (first ?? '').replace(/\0/g, '').trim()
}

// Read every filter and the page number from the address.
// - Bad dates produce an error message. The page must then show no results.
// - A bad type, item id or page number quietly falls back to its default.
export function parseTransactionSearch(params: RawSearchParams): {
  filters: TransactionFilters
  page: number
  errors: string[]
} {
  const errors: string[] = []

  // Check one optional date. A bad date leaves the filter empty and adds an error.
  function readDate(value: string | string[] | undefined, label: string): string {
    const text = readText(value)
    if (text === '') return ''
    const result = validateCalendarDate(text)
    if (result.error !== null) {
      errors.push(`${label}: ${result.error}`)
      return ''
    }
    return result.date
  }

  const from = readDate(params.from, 'From date')
  const to = readDate(params.to, 'To date')

  // 'YYYY-MM-DD' text sorts by date, so a plain comparison is enough
  if (from && to && from > to) {
    errors.push('The From date must be on or before the To date.')
  }

  const item = readText(params.item)
  const type = readText(params.type)
  const page = readText(params.page)
  const line = readText(params.line)

  return {
    filters: {
      from,
      to,
      item: ID_PATTERN.test(item) ? item.toLowerCase() : '',
      type: TYPE_FILTERS.find((t) => t === type) ?? '',
      note: readText(params.note),
      // Whether it exists is checked by reportLineCondition(), with the lists
      ...(line ? { line } : {}),
    },
    page: PAGE_PATTERN.test(page) ? Number(page) : 1,
    errors,
  }
}

// Build the page address for a set of filters. Empty filters and page 1 are
// left out, so the address stays short.
export function buildTransactionsHref(filters: TransactionFilters, page = 1): string {
  const params = new URLSearchParams()
  for (const key of ['from', 'to', 'item', 'type', 'line', 'note'] as const) {
    const value = filters[key]
    if (value) params.set(key, value)
  }
  if (page > 1) params.set('page', String(page))
  const query = params.toString()
  return query ? `/transactions?${query}` : '/transactions'
}

// ---- Report lines ------------------------------------------------------------
// The same rules as lib/reports.ts, which the tests compare:
//   consume            the line of its kit type if it has one, otherwise the line
//                      of its reason, otherwise "Unclassified"
//   adjust             the line of its reason, otherwise "Unclassified"
//   receive, return    no report line

export type ReportLineLists = {
  // All of them, including retired ones
  kitTypes: { id: string; report_line: string }[]
  reasons: { id: string; report_line: string }[]
}

// Every report line in use, by name, then "Unclassified"
export function listReportLines({ kitTypes, reasons }: ReportLineLists): string[] {
  const names = new Set([...kitTypes, ...reasons].map((source) => source.report_line))
  names.delete(UNCLASSIFIED)
  return [...Array.from(names).sort((a, b) => a.localeCompare(b)), UNCLASSIFIED]
}

// The report line of one transaction, or null if its type has none
export function reportLineOf(
  t: { transaction_type: string; kit_type_id: string | null; reason_id: string | null },
  { kitTypes, reasons }: ReportLineLists
): string | null {
  const lineIn = (list: ReportLineLists['reasons'], id: string | null) =>
    list.find((source) => source.id === id)?.report_line ?? UNCLASSIFIED
  if (t.transaction_type === 'consume' && t.kit_type_id !== null) return lineIn(kitTypes, t.kit_type_id)
  if (t.transaction_type === 'consume' || t.transaction_type === 'adjust') return lineIn(reasons, t.reason_id)
  return null
}

// The database condition that finds exactly the transactions of one report line,
// written for Supabase's or(). Returns null if there is no such line. It holds
// only ids from the database, never text from the address.
export function reportLineCondition(line: string, lists: ReportLineLists): string | null {
  if (!listReportLines(lists).includes(line)) return null
  const idsOn = (list: ReportLineLists['reasons']) =>
    list.filter((source) => source.report_line === line).map((source) => source.id)
  const kitIds = idsOn(lists.kitTypes)
  const reasonIds = idsOn(lists.reasons)

  const byReason = [
    ...(reasonIds.length > 0 ? [`reason_id.in.(${reasonIds.join(',')})`] : []),
    ...(line === UNCLASSIFIED ? ['reason_id.is.null'] : []),
  ]
  return [
    ...(kitIds.length > 0 ? [`and(transaction_type.eq.consume,kit_type_id.in.(${kitIds.join(',')}))`] : []),
    // The reason counts only without a kit type
    ...byReason.map((reason) => `and(transaction_type.eq.consume,kit_type_id.is.null,${reason})`),
    ...byReason.map((reason) => `and(transaction_type.eq.adjust,${reason})`),
  ].join(',')
}

// Turn the note text into a search pattern that matches exactly that text.
//
// The page searches with a "regular expression" (Supabase's regexIMatch) rather
// than the more common ilike. With ilike, Supabase also treats * as "anything",
// and there is no way to switch that off. In a regular expression %, _ are
// already ordinary, and a backslash makes every other special character ordinary.
export function noteSearchPattern(note: string): string {
  return note.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
}

// Work out which rows to show, given the exact number of matching transactions.
// A page number past the end becomes the last page.
export function getPageRange(page: number, total: number): {
  page: number
  lastPage: number
  start: number // first row to load, counting from 0
  end: number // last row to load, counting from 0 (inclusive)
} {
  const lastPage = Math.max(1, Math.ceil(total / ROWS_PER_PAGE))
  const current = Math.min(Math.max(1, page), lastPage)
  const start = (current - 1) * ROWS_PER_PAGE
  return {
    page: current,
    lastPage,
    start,
    end: Math.min(start + ROWS_PER_PAGE, total) - 1,
  }
}
