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

// How many transactions one page of the log shows
export const ROWS_PER_PAGE = 100

// The transaction types an admin can filter by, in the order the list shows them
export const TRANSACTION_TYPES = ['receive', 'consume', 'adjust', 'return'] as const
export type TransactionType = (typeof TRANSACTION_TYPES)[number]

// Clean filters. An empty string always means "no filter".
export type TransactionFilters = {
  from: string // 'YYYY-MM-DD', inclusive
  to: string // 'YYYY-MM-DD', inclusive
  item: string // item id
  type: TransactionType | ''
  note: string // text the note must contain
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

  return {
    filters: {
      from,
      to,
      item: ID_PATTERN.test(item) ? item.toLowerCase() : '',
      type: TRANSACTION_TYPES.find((t) => t === type) ?? '',
      note: readText(params.note),
    },
    page: PAGE_PATTERN.test(page) ? Number(page) : 1,
    errors,
  }
}

// Build the page address for a set of filters. Empty filters and page 1 are
// left out, so the address stays short.
export function buildTransactionsHref(filters: TransactionFilters, page = 1): string {
  const params = new URLSearchParams()
  for (const key of ['from', 'to', 'item', 'type', 'note'] as const) {
    if (filters[key]) params.set(key, filters[key])
  }
  if (page > 1) params.set('page', String(page))
  const query = params.toString()
  return query ? `/transactions?${query}` : '/transactions'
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
