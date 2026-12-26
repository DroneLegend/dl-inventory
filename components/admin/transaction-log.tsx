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
//
// With canEdit (admins), the Edit button on a row opens a form below it. Without
// it (accounting users), nothing can be changed: there is no Edit and no Logged By
// column, but a Price Paid column.
// -----------------------------------------------------------------------------

import { Fragment, useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import TransactionEditForm from '@/components/admin/transaction-edit-form'
import TransactionDetails from '@/components/admin/transaction-details'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { formatDateOnly } from '@/lib/dates'
import { reasonLabel } from '@/lib/reasons'
import { pricePaidLabel } from '@/lib/transaction-price'
import {
  buildTransactionsHref,
  EMPTY_FILTERS,
  RECEIVED,
  TYPE_FILTERS,
  type TransactionFilters,
} from '@/lib/transaction-search'
import type { EditKitType, EditReason } from '@/lib/transaction-edit'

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
  item_id: string
  reason_id: string | null
  kit_type_id: string | null
  // Joined from items table
  items: { sku: string; name: string } | null
  // Joined from profiles table. Only loaded for users who can edit.
  profiles?: { full_name: string | null; email: string } | null
  // Price paid on a receipt. Only loaded for users who cannot edit.
  receipt_costs?: { unit_cost: number } | null
  // Why it moved, and the kit it was for (both may be empty)
  transaction_reasons: { name: string } | null
  kit_types: { name: string } | null
}

// One choice in the Item list
export type ItemOption = { id: string; sku: string; name: string }

// Every reason and kit type the edit form may need, including retired ones
export type EditOptions = { reasons: EditReason[]; kitTypes: EditKitType[] }

// One page of search results
export type SearchResults = {
  transactions: Transaction[]
  total: number // exact number of matching transactions on all pages
  totalUnits: number | null // of all of them; null if it could not be loaded
  page: number
  lastPage: number
  start: number // position of this page's first row, counting from 0
}

type Props = {
  filters: TransactionFilters
  items: ItemOption[]
  // Decided on the server. The server also checks every change again.
  canEdit: boolean
  // null when they could not be loaded, and for users who cannot edit. Editing is
  // then switched off.
  editOptions: EditOptions | null
  // Every report line in use, and "Unclassified". Empty if not loaded.
  reportLines: string[]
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

function SearchForm({ filters, items, reportLines, isPending, onSearch }: {
  filters: TransactionFilters
  items: ItemOption[]
  reportLines: string[]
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
          {TYPE_FILTERS.map((type) => (
            <option key={type} value={type}>
              {type === RECEIVED ? 'Received and returned' : getTypeBadge(type).label}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="search-line">Report line</Label>
        <select
          id="search-line" value={draft.line ?? ''} className={SELECT_CLASS}
          onChange={(e) => change({ line: e.target.value || undefined })}
        >
          <option value="">All report lines</option>
          {/* Like an unknown item: never claim to be showing everything */}
          {draft.line && !reportLines.includes(draft.line) && (
            <option value={draft.line}>Unknown report line</option>
          )}
          {reportLines.map((line) => <option key={line} value={line}>{line}</option>)}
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

export default function TransactionLog({ filters, items, canEdit, editOptions, reportLines, messages, results }: Props) {
  const router = useRouter()
  // True while the server is loading the next set of rows
  const [isPending, startTransition] = useTransition()
  // True while a correction is being saved. Searching and changing pages wait
  // for it, because they would close the form before its result is known.
  const [isSaving, setIsSaving] = useState(false)
  const isBusy = isPending || isSaving

  // Short confirmation after a correction. It goes away by itself.
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  useEffect(() => {
    if (savedMessage === null) return
    const timer = setTimeout(() => setSavedMessage(null), 5000)
    return () => clearTimeout(timer)
  }, [savedMessage])

  // The address of the results being shown
  const currentHref = buildTransactionsHref(filters, results?.page)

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
        key={`search-${currentHref}`}
        filters={filters}
        items={items}
        reportLines={reportLines}
        isPending={isBusy}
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
        // The key closes an open edit form when the address changes
        <ResultsTable
          key={`results-${currentHref}`}
          results={results}
          canEdit={canEdit}
          editOptions={editOptions}
          isPending={isPending}
          isSaving={isSaving}
          onSavingChange={(saving) => {
            setIsSaving(saving)
            if (saving) setSavedMessage(null) // clear the previous confirmation
          }}
          onSaved={setSavedMessage}
          onPage={(page) => goTo(filters, page)}
        />
      )}

      {/* Stays in view wherever the page is scrolled, because the corrected
          transaction may have moved or no longer match the search */}
      <div role="status" className="fixed bottom-6 right-6 z-50">
        {savedMessage !== null && (
          <p className="rounded-lg bg-green-700 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
            {savedMessage}
          </p>
        )}
      </div>

    </div>
  )
}

// ---- Results: count, page buttons and table ----------------------------------

function ResultsTable({
  results, canEdit, editOptions, isPending, isSaving, onSavingChange, onSaved, onPage,
}: {
  results: SearchResults
  canEdit: boolean
  editOptions: EditOptions | null
  isPending: boolean
  isSaving: boolean
  onSavingChange: (isSaving: boolean) => void
  onSaved: (message: string) => void
  onPage: (page: number) => void
}) {
  const { transactions, total, totalUnits, page, lastPage, start } = results
  const isBusy = isPending || isSaving
  // The transaction being edited. One id, so only one form can be open.
  const [editingId, setEditingId] = useState<string | null>(null)

  return (
    <div className={cn('space-y-4', isPending && 'opacity-60')}>

      {/* Which rows are shown, and the page buttons */}
      {total > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-500">
            {`Showing ${(start + 1).toLocaleString('en-US')} to ${(start + transactions.length).toLocaleString('en-US')} of ${total.toLocaleString('en-US')} transaction${total !== 1 ? 's' : ''}`}
            {/* Stock out counts as negative, like in the Qty column */}
            {totalUnits !== null && `. Total units: ${totalUnits.toLocaleString('en-US', { signDisplay: 'exceptZero' })}`}
          </span>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" disabled={isBusy || page <= 1} onClick={() => onPage(page - 1)}>
              Previous
            </Button>
            <Button variant="outline" disabled={isBusy || page >= lastPage} onClick={() => onPage(page + 1)}>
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
          // The container type lets the edit form measure the visible width (cqw)
          <div className="overflow-x-auto [container-type:inline-size]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50">
                  {canEdit && <th className="relative px-4 py-3"><span className="sr-only">Edit</span></th>}
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide whitespace-nowrap">Transaction Date</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide whitespace-nowrap">Logged At</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Item</th>
                  <th className="px-4 py-3 text-center font-semibold text-slate-500 text-xs uppercase tracking-wide">Type</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-500 text-xs uppercase tracking-wide">Qty</th>
                  {!canEdit && (
                    <th className="px-4 py-3 text-right font-semibold text-slate-500 text-xs uppercase tracking-wide whitespace-nowrap">Price paid</th>
                  )}
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Reason</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Kit Type</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Notes</th>
                  {canEdit && (
                    <th className="px-4 py-3 text-left font-semibold text-slate-500 text-xs uppercase tracking-wide">Logged By</th>
                  )}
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
                    <Fragment key={tx.id}>
                    <tr className="hover:bg-slate-50 transition-colors">

                      {/* Opens the edit form below this row */}
                      {canEdit && (
                        <td className="px-4 py-3">
                          <Button
                            variant="outline" size="sm"
                            disabled={isBusy || editOptions === null}
                            aria-expanded={editingId === tx.id}
                            onClick={() => setEditingId(tx.id)}
                          >
                            Edit
                          </Button>
                        </td>
                      )}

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

                      {/* Price paid for one unit, on receipts that have one */}
                      {!canEdit && (
                        <td className="px-4 py-3 text-right text-slate-600 whitespace-nowrap">
                          {pricePaidLabel(tx.transaction_type, tx.receipt_costs) ?? <span className="text-slate-300">—</span>}
                        </td>
                      )}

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
                      {canEdit && (
                        <td className="px-4 py-3 text-slate-400 text-xs whitespace-nowrap">
                          {tx.profiles?.full_name ?? tx.profiles?.email ?? '—'}
                        </td>
                      )}

                    </tr>

                    {/* Edit form, in a full-width row of its own. The table has 10
                        columns for everyone who can edit. */}
                    {canEdit && editingId === tx.id && editOptions && (
                      <tr className="bg-slate-50">
                        <td colSpan={10} className="px-4 py-4">
                          {/* Never wider than the visible part of the table, and
                              stays in view when the table is scrolled sideways */}
                          <div className="sticky left-4 w-[min(48rem,calc(100cqw-2rem))]">
                            <TransactionEditForm
                              transactionId={tx.id}
                              transactionType={tx.transaction_type}
                              itemLabel={tx.items ? `${tx.items.sku} - ${tx.items.name}` : '—'}
                              typeLabel={badge.label}
                              quantityLabel={qtyLabel}
                              values={{
                                date: tx.transaction_date,
                                note: tx.notes,
                                reasonId: tx.reason_id,
                                kitTypeId: tx.kit_type_id,
                              }}
                              reasons={editOptions.reasons}
                              kitTypes={editOptions.kitTypes}
                              isSaving={isSaving}
                              onSavingChange={onSavingChange}
                              onSaved={(message) => {
                                setEditingId(null)
                                onSaved(message)
                              }}
                              onCancel={() => setEditingId(null)}
                            />
                            {/* Price paid and history. Outside the form above, so
                                its buttons and fields never save that form. */}
                            <TransactionDetails
                              transactionId={tx.id}
                              isReceipt={tx.transaction_type === 'receive'}
                              isSaving={isSaving}
                              onSavingChange={onSavingChange}
                            />
                          </div>
                        </td>
                      </tr>
                    )}
                    </Fragment>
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
