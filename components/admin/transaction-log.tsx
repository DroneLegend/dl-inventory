'use client'

// -----------------------------------------------------------------------------
// Transaction Log Component
// -----------------------------------------------------------------------------
// The search form, one page of matching transactions, and the page buttons.
// Each transaction records when items were received, consumed, adjusted, or
// returned — along with who did it and any notes they left.
//
// Nothing is filtered here. Searching changes the page address, and the server
// then loads the matching rows.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { formatDateOnly } from '@/lib/dates'
import { reasonLabel } from '@/lib/reasons'
import {
  buildTransactionsHref,
  EMPTY_FILTERS,
  TRANSACTION_TYPES,
  type TransactionFilters,
} from '@/lib/transaction-search'

// ---- Type definitions --------------------------------------------------------

// One transaction record, joined with item and user profile info
export type Transaction = {
  id: string
  transaction_type: 'receive' | 'consume' | 'adjust' | 'return' | string
  quantity: number
  notes: string | null
  // The day the movement actually happened (a plain DATE, no time).
  // May be earlier than created_at when someone logs paperwork after the fact.
  transaction_date: string
  created_at: string
  // Joined from items table
  items: { sku: string; name: string } | null
  // Joined from profiles table
  profiles: { full_name: string | null; email: string } | null
  // Why it moved, and the kit it was for (both may be empty)
  transaction_reasons: { name: string } | null
  kit_types: { name: string } | null
}

// One choice in the Item list
export type ItemOption = { id: string; sku: string; name: string }

// One page of search results
export type SearchResults = {
  transactions: Transaction[]
  total: number // exact number of matching transactions on all pages
  page: number
  lastPage: number
  start: number // position of this page's first row, counting from 0
}

type Props = {
  filters: TransactionFilters
  items: ItemOption[]
  // Problems to show, such as an invalid date or a failed database request
  messages: string[]
  // null when there was no search because of a problem
  results: SearchResults | null
}

// ---- Helper: type badge styling -----------------------------------------------

// Returns a color-coded badge style for each transaction type
function getTypeBadge(type: string): { label: string; className: string } {
  switch (type) {
    case 'receive':
      return { label: 'Receive', className: 'bg-green-100 text-green-700' }
    case 'consume':
      return { label: 'Consume', className: 'bg-red-100 text-red-600' }
    case 'adjust':
      return { label: 'Adjust', className: 'bg-blue-100 text-blue-700' }
    case 'return':
      return { label: 'Return', className: 'bg-purple-100 text-purple-700' }
    default:
      return { label: type, className: 'bg-slate-100 text-slate-600' }
  }
}

// Format a date/time string for display in the table
function formatDate(isoString: string): string {
  return new Date(isoString).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

// ---- Search form -------------------------------------------------------------

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring'

function SearchForm({ filters, items, isPending, onSearch }: {
  filters: TransactionFilters
  items: ItemOption[]
  isPending: boolean
  onSearch: (filters: TransactionFilters) => void
}) {
  // What is typed in the form. Nothing happens until Search is pressed.
  const [draft, setDraft] = useState(filters)

  // Update one field and keep the others
  function change(field: Partial<TransactionFilters>) {
    setDraft((current) => ({ ...current, ...field }))
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSearch(draft)
      }}
      className="rounded-xl border border-slate-200 bg-white p-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
    >
      <div className="space-y-1.5">
        <Label htmlFor="search-from">From date</Label>
        <Input
          id="search-from" type="date" value={draft.from}
          onChange={(e) => change({ from: e.target.value })}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="search-to">To date</Label>
        <Input
          id="search-to" type="date" value={draft.to}
          onChange={(e) => change({ to: e.target.value })}
        />
      </div>

      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="search-item">Item</Label>
        <select
          id="search-item" value={draft.item} className={SELECT_CLASS}
          onChange={(e) => change({ item: e.target.value })}
        >
          <option value="">All items</option>
          {/* If the address names an item that is not in the list, say so.
              Otherwise the form would claim to be showing all items. */}
          {draft.item && !items.some((item) => item.id === draft.item) && (
            <option value={draft.item}>Unknown item</option>
          )}
          {items.map((item) => (
            <option key={item.id} value={item.id}>{item.sku} - {item.name}</option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="search-type">Type</Label>
        <select
          id="search-type" value={draft.type} className={SELECT_CLASS}
          onChange={(e) => change({ type: e.target.value as TransactionFilters['type'] })}
        >
          <option value="">All types</option>
          {TRANSACTION_TYPES.map((type) => (
            <option key={type} value={type}>{getTypeBadge(type).label}</option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5 lg:col-span-2">
        <Label htmlFor="search-note">Note contains</Label>
        <Input
          id="search-note" type="text" value={draft.note}
          onChange={(e) => change({ note: e.target.value })}
        />
      </div>

      <div className="flex items-end gap-2">
        <Button type="submit" disabled={isPending}>Search</Button>
        <Button
          type="button" variant="outline" disabled={isPending}
          onClick={() => {
            // Empty the form as well, in case something was typed but not searched
            setDraft(EMPTY_FILTERS)
            onSearch(EMPTY_FILTERS)
          }}
        >
          Clear
        </Button>
      </div>
    </form>
  )
}

// ---- Main component ----------------------------------------------------------

export default function TransactionLog({ filters, items, messages, results }: Props) {
  const router = useRouter()
  // True while the server is loading the next set of rows
  const [isPending, startTransition] = useTransition()

  // Go to a page of results by changing the page address
  function goTo(newFilters: TransactionFilters, page = 1) {
    const href = buildTransactionsHref(newFilters, page)
    startTransition(() => {
      // Same address as now: ask the server again, so Search also works as a retry
      if (href === window.location.pathname + window.location.search) router.refresh()
      else router.push(href)
    })
  }

  return (
    <div className="space-y-4">

      {/* The key rebuilds the form when the address changes, so after the Back
          button it always matches the results below it */}
      <SearchForm
        key={buildTransactionsHref(filters, results?.page)}
        filters={filters}
        items={items}
        isPending={isPending}
        onSearch={(newFilters) => goTo(newFilters)}
      />

      {/* Problems, such as an invalid date or a failed request */}
      {messages.length > 0 && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 space-y-1">
          {messages.map((message) => (
            <p key={message} className="text-sm text-red-600">{message}</p>
          ))}
        </div>
      )}

      {/* No results section at all when the search did not run or failed */}
      {results && (
        <ResultsTable
          results={results}
          isPending={isPending}
          onPage={(page) => goTo(filters, page)}
        />
      )}

    </div>
  )
}

// ---- Results: count, page buttons and table ----------------------------------

function ResultsTable({ results, isPending, onPage }: {
  results: SearchResults
  isPending: boolean
  onPage: (page: number) => void
}) {
  const { transactions, total, page, lastPage, start } = results

  return (
    <div className={cn('space-y-4', isPending && 'opacity-60')}>

      {/* Which rows are shown, and the page buttons */}
      {total > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-500">
            {`Showing ${(start + 1).toLocaleString('en-US')} to ${(start + transactions.length).toLocaleString('en-US')} of ${total.toLocaleString('en-US')} transaction${total !== 1 ? 's' : ''}`}
          </span>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" disabled={isPending || page <= 1} onClick={() => onPage(page - 1)}>
              Previous
            </Button>
            <Button variant="outline" disabled={isPending || page >= lastPage} onClick={() => onPage(page + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}

      {/* Transactions table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {total === 0 ? (
          <div className="p-10 text-center">
            <p className="text-slate-400 text-sm">No transactions found.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50">
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide whitespace-nowrap">Transaction Date</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide whitespace-nowrap">Logged At</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Item</th>
                  <th className="px-4 py-3 text-center font-semibold text-slate-500 text-xs uppercase tracking-wide">Type</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-500 text-xs uppercase tracking-wide">Qty</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Reason</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Kit Type</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Notes</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Logged By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => {
                  const badge = getTypeBadge(tx.transaction_type)
                  // Positive quantities are green (adding stock), negative are red (removing stock)
                  const qtyColor = tx.quantity > 0 ? 'text-green-600' : 'text-red-500'
                  const reason = reasonLabel({
                    transaction_type: tx.transaction_type,
                    notes: tx.notes,
                    reasonName: tx.transaction_reasons?.name ?? null,
                    kitTypeName: tx.kit_types?.name ?? null,
                  })
                  const qtyLabel = tx.quantity > 0 ? `+${tx.quantity}` : String(tx.quantity)

                  return (
                    <tr key={tx.id} className="hover:bg-slate-50 transition-colors">

                      {/* The day the movement happened — the audit date */}
                      <td className="px-4 py-3 text-slate-700 font-medium whitespace-nowrap text-xs">
                        {tx.transaction_date ? formatDateOnly(tx.transaction_date) : '—'}
                      </td>

                      {/* When the row was actually entered into the system */}
                      <td className="px-4 py-3 text-slate-400 whitespace-nowrap text-xs">
                        {formatDate(tx.created_at)}
                      </td>

                      {/* SKU + name */}
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">{tx.items?.name ?? '—'}</div>
                        <div className="text-xs text-slate-400 font-mono">{tx.items?.sku ?? ''}</div>
                      </td>

                      {/* Type badge (color-coded) */}
                      <td className="px-4 py-3 text-center">
                        <span className={cn(
                          'inline-block text-xs font-medium px-2.5 py-0.5 rounded-full',
                          badge.className
                        )}>
                          {badge.label}
                        </span>
                      </td>

                      {/* Quantity — green for positive, red for negative */}
                      <td className={cn('px-4 py-3 text-right font-semibold', qtyColor)}>
                        {qtyLabel}
                      </td>

                      {/* Reason — "Unclassified" when one is needed but missing */}
                      <td className="px-4 py-3 text-slate-500 text-xs">
                        {reason ?? <span className="text-slate-300">—</span>}
                      </td>

                      {/* Kit type */}
                      <td className="px-4 py-3 text-slate-500 text-xs">
                        {tx.kit_types?.name ?? <span className="text-slate-300">—</span>}
                      </td>

                      {/* Notes — the full text, wrapped onto as many lines as needed */}
                      <td className="px-4 py-3 text-slate-500 min-w-[16rem] max-w-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {tx.notes ?? <span className="text-slate-300">—</span>}
                      </td>

                      {/* Who logged it */}
                      <td className="px-4 py-3 text-slate-400 text-xs whitespace-nowrap">
                        {tx.profiles?.full_name ?? tx.profiles?.email ?? '—'}
                      </td>

                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </div>
  )
}
