// -----------------------------------------------------------------------------
// Transactions Page
// -----------------------------------------------------------------------------
// Lets active admins and accounting users search every inventory transaction:
// each receive, consume, adjust, and return event, with what item it affected and
// notes. Admins also see who made it, and can correct it. Accounting users can
// change nothing, and see the price paid on each receipt instead.
//
// The filters and page number live in the page address, so reload and the Back
// button work. The database does the filtering, one page of rows at a time.
// This page only reads data. Corrections are saved by actions.ts, which checks
// again that the user is an active admin.
// -----------------------------------------------------------------------------

import { requireReportUser } from '@/lib/auth'
import { fetchAllRows, PAGE_SIZE } from '@/lib/fetch-all'
import { createClient } from '@/lib/supabase/server'
import {
  getPageRange,
  noteSearchPattern,
  listReportLines,
  parseTransactionSearch,
  RECEIVED,
  RECEIVED_TYPES,
  reportLineCondition,
  type RawSearchParams,
  type ReportLineLists,
  type TransactionFilters,
} from '@/lib/transaction-search'
import TransactionLog, {
  type EditOptions,
  type ItemOption,
  type SearchResults,
  type Transaction,
} from '@/components/admin/transaction-log'

export const metadata = {
  title: 'Transactions — DL Inventory',
}

type Supabase = Awaited<ReturnType<typeof createClient>>

// Every item for the Item list, including inactive ones, sorted by SKU.
// Returns null if the list could not be loaded.
async function loadItems(supabase: Supabase): Promise<ItemOption[] | null> {
  try {
    const items = await fetchAllRows<ItemOption>(
      (afterId) => {
        let query = supabase.from('items').select('id, sku, name').order('id').limit(PAGE_SIZE)
        if (afterId) query = query.gt('id', afterId)
        return query
      },
      (item) => item.id
    )
    return items.sort((a, b) => a.sku.localeCompare(b.sku))
  } catch (error) {
    console.error('Transaction Log: could not load items', error)
    return null
  }
}

// Every reason and kit type for the edit form, including retired ones, because
// an old transaction may still use one. Their report lines are for the search.
// Returns null if they could not be loaded.
async function loadEditOptions(supabase: Supabase): Promise<(EditOptions & ReportLineLists) | null> {
  const [reasons, kitTypes] = await Promise.all([
    supabase
      .from('transaction_reasons')
      .select('id, name, applies_to, needs_kit_type, is_active, report_line')
      .order('sort_order')
      .order('name'),
    supabase
      .from('kit_types')
      .select('id, name, is_active, report_line')
      .order('sort_order')
      .order('name'),
  ])
  const error = reasons.error ?? kitTypes.error
  if (error) {
    console.error('Transaction Log: could not load reasons and kit types', error)
    return null
  }
  return { reasons: reasons.data ?? [], kitTypes: kitTypes.data ?? [] }
}

// Load one page of matching transactions, the exact number of matches and their
// total units. Returns null if the search failed. Only the total units are null
// if just those could not be loaded.
async function searchTransactions(
  supabase: Supabase,
  filters: TransactionFilters,
  lineCondition: string | null, // see reportLineCondition(); null = every line
  requestedPage: number,
  canEdit: boolean // decides which columns are loaded
): Promise<SearchResults | null> {
  // Start a query with every filter applied. All of them must match (AND).
  // `countOnly` asks for just the exact number of matches, without any rows.
  function matching(columns: string, countOnly: boolean) {
    let query = supabase
      .from('inventory_transactions')
      .select(columns, countOnly ? { count: 'exact', head: true } : undefined)
    if (filters.from) query = query.gte('transaction_date', filters.from)
    if (filters.to) query = query.lte('transaction_date', filters.to)
    if (filters.item) query = query.eq('item_id', filters.item)
    if (filters.type === RECEIVED) query = query.in('transaction_type', RECEIVED_TYPES)
    else if (filters.type) query = query.eq('transaction_type', filters.type)
    if (lineCondition !== null) query = query.or(lineCondition)
    // "Contains this text", ignoring upper and lower case
    if (filters.note) query = query.regexIMatch('notes', noteSearchPattern(filters.note))
    return query
  }

  // Count first. Supabase returns an error for a range past the last row, so the
  // page number has to be corrected before any rows are requested.
  const { count, error: countError } = await matching('id', true)
  if (countError || count === null) {
    console.error('Transaction Log: could not count transactions', countError)
    return null
  }

  const { page, lastPage, start, end } = getPageRange(requestedPage, count)
  if (count === 0) return { transactions: [], total: 0, totalUnits: 0, page, lastPage, start }

  // Add up the units of every match, not only of this page
  async function loadTotalUnits(expected: number): Promise<number | null> {
    try {
      const rows = await fetchAllRows<{ id: string; quantity: number }>(
        (afterId) => {
          let query = matching('id, quantity', false).order('id').limit(PAGE_SIZE)
          if (afterId) query = query.gt('id', afterId)
          return query.returns<{ id: string; quantity: number }[]>()
        },
        (row) => row.id
      )
      // Something was added or changed in between, so the two would not match
      if (rows.length !== expected) throw new Error(`Expected ${expected} rows, but got ${rows.length}`)
      return rows.reduce((sum, row) => sum + row.quantity, 0)
    } catch (error) {
      console.error('Transaction Log: could not add up the units', error)
      return null
    }
  }

  // Fetch this page's rows, joined with item, reason and kit type. An admin also
  // gets who logged each one. An accounting user cannot read the profiles of
  // others, and gets the price paid instead.
  const extraColumn = canEdit ? 'profiles(full_name, email)' : 'receipt_costs(unit_cost)'
  const rowsQuery = matching(
    `id, transaction_type, quantity, notes, transaction_date, created_at, item_id, reason_id, kit_type_id, items(sku, name), ${extraColumn}, transaction_reasons(name), kit_types(name)`,
    false
  )
    // Newest first by the date the movement actually happened, then by entry
    // time. The id settles ties, so no row is repeated or missed between pages.
    .order('transaction_date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(start, end)
  const [{ data, error }, totalUnits] = await Promise.all([rowsQuery, loadTotalUnits(count)])
  if (error) {
    console.error('Transaction Log: could not load transactions', error)
    return null
  }

  // Supabase infers joined tables as arrays, but they're actually single objects
  // (or null) when coming from a foreign key. The same goes for the price paid,
  // because a transaction has at most one. Cast through unknown to fix this.
  const transactions = (data ?? []) as unknown as Transaction[]
  return { transactions, total: count, totalUnits, page, lastPage, start }
}

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: RawSearchParams
}) {
  // Only active admins and accounting users can view this page, and only admins
  // can edit
  const profile = await requireReportUser()
  const canEdit = profile.role === 'admin'

  // Clean up whatever is in the page address
  const { filters, page, errors } = parseTransactionSearch(searchParams)

  // Create a Supabase client for server-side data fetching
  const supabase = await createClient()

  // A report line can only be searched with the lists of reasons and kit types.
  // Any other search does not wait for them.
  const editOptionsRequest = loadEditOptions(supabase)
  async function search(): Promise<SearchResults | null> {
    if (errors.length > 0) return null // bad dates skip the search
    let lineCondition: string | null = null
    if (filters.line) {
      const lists = await editOptionsRequest
      if (lists === null) return null
      lineCondition = reportLineCondition(filters.line, lists)
      if (lineCondition === null) {
        errors.push('This report line does not exist. Choose another report line.')
        return null
      }
    }
    return searchTransactions(supabase, filters, lineCondition, page, canEdit)
  }

  // Load the lists and the results together
  const [items, editOptions, results] = await Promise.all([loadItems(supabase), editOptionsRequest, search()])

  // Collect everything that went wrong, so it is never shown as "nothing found"
  const messages = [...errors]
  if (items === null) {
    messages.push('The item list could not be loaded. Reload the page to try again.')
  }
  if (editOptions === null) {
    messages.push(canEdit
      ? 'Transactions cannot be edited, because the reasons and kit types could not be loaded. Reload the page to try again.'
      : 'The report lines could not be loaded. Reload the page to try again.')
  }
  if (errors.length === 0 && results === null) {
    messages.push('The transactions could not be loaded. Reload the page to try again.')
  }
  if (results !== null && results.totalUnits === null) {
    messages.push('The total units could not be loaded. Reload the page to try again.')
  }

  return (
    <div className="space-y-6">

      {/* Page heading */}
      <div>
        <h2 className="text-2xl font-bold text-slate-800">Transaction Log</h2>
        <p className="text-slate-500 mt-1">
          Every inventory transaction, newest first. Search by date, item, type, report line or note.
        </p>
      </div>

      {/* Search form, results table and page buttons */}
      <TransactionLog
        filters={filters}
        items={items ?? []}
        canEdit={canEdit}
        // Never sent to the browser of someone who cannot edit
        editOptions={canEdit ? editOptions : null}
        reportLines={editOptions === null ? [] : listReportLines(editOptions)}
        messages={messages}
        results={results}
      />

    </div>
  )
}
