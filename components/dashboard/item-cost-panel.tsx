'use client'

// -----------------------------------------------------------------------------
// Item Cost Panel
// -----------------------------------------------------------------------------
// Opens under an item in Item Manager. Lets an admin:
//   - Set a new unit cost, with the date it takes effect and a note
//   - See the item's full cost history
//   - Correct or remove a cost entry
//   - See every past correction and removal: who did it and when
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { COST_INPUT_MESSAGES, formatUnitCost, parseCostInput } from '@/lib/costs'
import { formatDateOnly, todayInEastern, WAREHOUSE_TIME_ZONE } from '@/lib/dates'
import {
  correctCostEntry,
  getCostHistory,
  removeCostEntry,
  saveItemCosts,
  type CostHistory,
  type LoggedCost,
} from '@/app/(protected)/dashboard/cost-actions'

// ---- Helpers -----------------------------------------------------------------

type Entry = CostHistory['entries'][number]
type CostForm = { unitCost: string; effectiveDate: string; note: string }

function emptyForm(): CostForm {
  return { unitCost: '', effectiveDate: todayInEastern(), note: '' }
}

// Date and time something was entered, in Eastern time
function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    timeZone: WAREHOUSE_TIME_ZONE,
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

function personName(person: { full_name: string | null; email: string } | null): string {
  return person?.full_name || person?.email || 'System'
}

// One-line summary of a cost entry, used in the list of corrections
function describe(cost: LoggedCost): string {
  const note = cost.note ? ` (${cost.note})` : ''
  return `${formatUnitCost(cost.unit_cost)} from ${formatDateOnly(cost.effective_date)}${note}`
}

// ---- Cost, date and note fields (used for new entries and corrections) --------
// Top-level component so inputs keep focus while typing.

function CostFields({
  idPrefix, form, onChange, disabled,
}: {
  idPrefix: string
  form: CostForm
  onChange: (form: CostForm) => void
  disabled: boolean
}) {
  return (
    <div className="flex flex-wrap gap-3">
      <div className="w-32 space-y-1">
        <Label htmlFor={`${idPrefix}-cost`}>Unit cost ($)</Label>
        <Input
          id={`${idPrefix}-cost`}
          inputMode="decimal"
          value={form.unitCost}
          onChange={(e) => onChange({ ...form, unitCost: e.target.value })}
          placeholder="e.g. 25.00"
          disabled={disabled}
        />
      </div>
      <div className="w-40 space-y-1">
        <Label htmlFor={`${idPrefix}-date`}>Takes effect on</Label>
        <Input
          id={`${idPrefix}-date`}
          type="date"
          value={form.effectiveDate}
          onChange={(e) => onChange({ ...form, effectiveDate: e.target.value })}
          disabled={disabled}
        />
      </div>
      <div className="flex-1 min-w-[180px] space-y-1">
        <Label htmlFor={`${idPrefix}-note`}>Note</Label>
        <Input
          id={`${idPrefix}-note`}
          value={form.note}
          onChange={(e) => onChange({ ...form, note: e.target.value })}
          placeholder="Why did the cost change? (optional)"
          disabled={disabled}
        />
      </div>
    </div>
  )
}

// ---- Main component ----------------------------------------------------------

export default function ItemCostPanel({ itemId }: { itemId: string }) {
  const [history, setHistory] = useState<CostHistory | null>(null)
  const [newCost, setNewCost] = useState<CostForm>(emptyForm)

  // The entry being corrected (null = none) and its edited values
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<CostForm>(emptyForm)

  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const loadHistory = useCallback(async () => {
    const result = await getCostHistory(itemId)
    if (result.error !== null) setError(result.error)
    else setHistory(result.data)
  }, [itemId])

  // Load the history when the panel opens
  useEffect(() => {
    loadHistory()
  }, [loadHistory])

  // Run an action, then refresh the history. onSuccess resets the form used.
  function run(action: () => Promise<{ error: string | null }>, onSuccess: () => void) {
    setError(null)
    startTransition(async () => {
      const result = await action()
      if (result.error) { setError(result.error); return }
      onSuccess()
      await loadHistory()
    })
  }

  // Quick check in the browser; the server checks again
  function hasCostError(form: CostForm): boolean {
    const { error: costError } = parseCostInput(form.unitCost)
    if (costError) setError(COST_INPUT_MESSAGES[costError])
    return costError !== null
  }

  function handleAdd() {
    if (hasCostError(newCost)) return
    run(
      () => saveItemCosts({
        entries: [{ itemId, unitCost: newCost.unitCost }],
        effectiveDate: newCost.effectiveDate,
        note: newCost.note,
      }),
      () => setNewCost(emptyForm())
    )
  }

  function startCorrection(entry: Entry) {
    setError(null)
    setEditingId(entry.id)
    setEditForm({
      unitCost: String(entry.unit_cost),
      effectiveDate: entry.effective_date,
      note: entry.note ?? '',
    })
  }

  function handleCorrect() {
    if (!editingId || hasCostError(editForm)) return
    run(() => correctCostEntry(editingId, editForm), () => setEditingId(null))
  }

  function handleRemove(entry: Entry) {
    if (!confirm(`Remove the cost ${describe(entry)}? The removal will stay in the history.`)) return
    run(() => removeCostEntry(entry.id), () => setEditingId(null))
  }

  const today = todayInEastern()

  return (
    <div className="bg-amber-50 border-y border-brand-orange/30 p-5 space-y-5">

      {/* New cost */}
      <div className="space-y-3">
        <h4 className="font-semibold text-slate-700 text-sm">Change unit cost</h4>
        <CostFields idPrefix="new" form={newCost} onChange={setNewCost} disabled={isPending} />
        <Button
          onClick={handleAdd}
          disabled={isPending}
          className="bg-brand-navy text-white hover:bg-brand-navy/90"
        >
          {isPending ? 'Saving…' : 'Save Cost'}
        </Button>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {/* Cost entries, newest effective date first */}
      <div className="space-y-2">
        <h4 className="font-semibold text-slate-700 text-sm">Cost history</h4>
        {!history && !error && <p className="text-sm text-slate-500">Loading…</p>}
        {history?.entries.length === 0 && <p className="text-sm text-slate-500">No cost</p>}
        {history?.entries.map((entry) => (
          <div key={entry.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
            {editingId === entry.id ? (
              <div className="space-y-3">
                <CostFields idPrefix="edit" form={editForm} onChange={setEditForm} disabled={isPending} />
                <div className="flex gap-2">
                  <Button
                    onClick={handleCorrect}
                    disabled={isPending}
                    className="bg-brand-navy text-white hover:bg-brand-navy/90"
                  >
                    Save Correction
                  </Button>
                  <Button variant="ghost" onClick={() => setEditingId(null)} disabled={isPending}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="font-semibold text-slate-800">{formatUnitCost(entry.unit_cost)}</span>
                <span className="text-slate-600">
                  from {formatDateOnly(entry.effective_date)}
                  {entry.effective_date > today && ' (scheduled)'}
                </span>
                <span className="text-slate-500">{entry.note}</span>
                <span className="text-xs text-slate-400">
                  Entered by {personName(entry.profiles)}, {formatTimestamp(entry.created_at)}
                </span>
                <span className="ml-auto flex gap-3 text-xs">
                  <button
                    onClick={() => startCorrection(entry)}
                    disabled={isPending}
                    className="text-slate-500 hover:text-brand-navy"
                  >
                    Correct
                  </button>
                  <button
                    onClick={() => handleRemove(entry)}
                    disabled={isPending}
                    className="text-slate-500 hover:text-red-500"
                  >
                    Remove
                  </button>
                </span>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Corrections and removals, newest first */}
      {history && history.changes.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-semibold text-slate-700 text-sm">Corrections and removals</h4>
          <ul className="space-y-1 text-sm text-slate-600">
            {history.changes.map((change) => (
              <li key={change.id}>
                {change.new_values
                  ? `Corrected: ${describe(change.old_values)} → ${describe(change.new_values)}`
                  : `Removed: ${describe(change.old_values)}`}
                <span className="text-xs text-slate-400">
                  {' '}by {personName(change.profiles)}, {formatTimestamp(change.changed_at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

    </div>
  )
}
