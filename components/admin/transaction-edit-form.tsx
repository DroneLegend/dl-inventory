'use client'

// -----------------------------------------------------------------------------
// Transaction Edit Form
// -----------------------------------------------------------------------------
// Corrects the date, reason, kit type and note of one transaction. It opens in
// the Transaction Log, directly below the transaction it belongs to.
//
// For a kit shipment, the correction can be applied to all its lines at once.
//
// Which fields are shown depends on the kind of transaction. The rules are in
// lib/transaction-edit.ts, and the server checks them again when saving.
// -----------------------------------------------------------------------------

import { useEffect, useState } from 'react'
import {
  getShipmentSummary,
  saveShipmentEdit,
  saveTransactionEdit,
} from '@/app/(protected)/transactions/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { todayInEastern } from '@/lib/dates'
import {
  getTransactionKind,
  offeredChoices,
  type EditKitType,
  type EditReason,
  type EditValues,
} from '@/lib/transaction-edit'

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-input bg-white px-2 text-sm outline-none focus-visible:border-ring'

type Props = {
  transactionId: string
  transactionType: string
  // Shown as plain text, because these cannot be changed
  itemLabel: string
  typeLabel: string
  quantityLabel: string
  // What the transaction holds now
  values: EditValues
  // Every reason and kit type, including retired ones
  reasons: EditReason[]
  kitTypes: EditKitType[]
  isSaving: boolean
  onSavingChange: (isSaving: boolean) => void
  onSaved: (message: string) => void // the confirmation to show
  onCancel: () => void
}

// List text for a reason or kit type
function choiceLabel(choice: { name: string; is_active: boolean }): string {
  return choice.is_active ? choice.name : `${choice.name} (retired)`
}

export default function TransactionEditForm({
  transactionId, transactionType, itemLabel, typeLabel, quantityLabel, values,
  reasons, kitTypes, isSaving, onSavingChange, onSaved, onCancel,
}: Props) {
  // What the admin saw when the form opened. Sent along when saving, so a change
  // made by someone else in the meantime is never overwritten.
  const [original] = useState(values)
  const [draft, setDraft] = useState(values)
  const [error, setError] = useState<string | null>(null)

  // Kit shipments only: what the server says about all lines of the shipment.
  // null while loading, 'failed' if it could not be loaded.
  const [shipment, setShipment] =
    useState<{ lineCount: number; allMatch: boolean } | 'failed' | null>(null)
  const [applyToAll, setApplyToAll] = useState(false)

  // Work out which fields this transaction has
  const kind = getTransactionKind(transactionType, original)
  const showReason = kind === 'shipment' || kind === 'adjustment'
  const pickedReason = reasons.find((r) => r.id === draft.reasonId)
  const showKitType =
    kind === 'kit_shipment' || (kind === 'shipment' && pickedReason?.needs_kit_type === true)

  const reasonChoices = offeredChoices(
    reasons.filter((r) => r.applies_to === kind), original.reasonId
  )
  const kitTypeChoices = offeredChoices(kitTypes, original.kitTypeId)

  // Load the shipment when the form opens
  useEffect(() => {
    if (kind !== 'kit_shipment') return
    let isClosed = false // ignore the answer if the form was closed meanwhile
    getShipmentSummary(transactionId)
      .then((result) => {
        if (!isClosed) setShipment(result.error !== null ? 'failed' : result)
      })
      .catch(() => {
        if (!isClosed) setShipment('failed')
      })
    return () => { isClosed = true }
  }, [kind, transactionId])

  // The number of lines Save will change together, or null for just this one
  const canApplyToAll =
    shipment !== null && shipment !== 'failed' && shipment.allMatch && shipment.lineCount >= 2
  const linesToSave = canApplyToAll && applyToAll ? shipment.lineCount : null

  // Update one field and keep the others
  function change(field: Partial<EditValues>) {
    setDraft((current) => ({ ...current, ...field }))
    setError(null)
  }

  async function save() {
    setError(null)
    onSavingChange(true)
    try {
      const values: EditValues = {
        ...draft,
        // Send only the fields this transaction has
        reasonId: showReason ? draft.reasonId : null,
        kitTypeId: showKitType ? draft.kitTypeId : null,
      }
      const result = linesToSave !== null
        ? await saveShipmentEdit(transactionId, original, values, linesToSave)
        : await saveTransactionEdit(transactionId, original, values)
      if (result.error !== null) setError(result.error)
      else onSaved(linesToSave !== null ? `${linesToSave} lines saved.` : 'Transaction saved.')
    } catch {
      // No answer from the server, so we cannot know if it was saved
      setError('No answer from the server. Reload the page to see if the change was saved.')
    } finally {
      onSavingChange(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      className="space-y-4"
    >
      {/* What cannot be changed */}
      <div className="space-y-1 text-sm text-slate-600">
        <p>
          <span className="font-medium text-slate-800">{itemLabel}</span>
          {` · ${typeLabel} · Quantity ${quantityLabel}`}
        </p>
        <p className="text-xs text-slate-500">
          Quantity, item and type cannot be changed. To change a quantity, add an adjustment.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="edit-date">Date</Label>
          <Input
            id="edit-date" type="date" required max={todayInEastern()} className="bg-white"
            value={draft.date} disabled={isSaving}
            onChange={(e) => change({ date: e.target.value })}
          />
        </div>

        {showReason && (
          <div className="space-y-1.5">
            <Label htmlFor="edit-reason">Reason</Label>
            <select
              id="edit-reason" className={SELECT_CLASS}
              value={draft.reasonId ?? ''} disabled={isSaving}
              onChange={(e) => change({ reasonId: e.target.value || null })}
            >
              {/* Only offered while no reason is saved: a saved one cannot be removed */}
              {original.reasonId === null && <option value="">Unclassified</option>}
              {reasonChoices.map((r) => (
                <option key={r.id} value={r.id}>{choiceLabel(r)}</option>
              ))}
            </select>
          </div>
        )}

        {showKitType && (
          <div className="space-y-1.5">
            <Label htmlFor="edit-kit-type">Kit type</Label>
            <select
              id="edit-kit-type" required className={SELECT_CLASS}
              value={draft.kitTypeId ?? ''} disabled={isSaving}
              onChange={(e) => change({ kitTypeId: e.target.value || null })}
            >
              <option value="">Pick a kit type</option>
              {kitTypeChoices.map((k) => (
                <option key={k.id} value={k.id}>{choiceLabel(k)}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Never remove a saved kit type without saying so */}
      {kind === 'shipment' && original.kitTypeId !== null && !showKitType && (
        <p className="text-xs text-slate-500">
          This reason does not use a kit type, so saving removes the kit type.
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="edit-note">Note (optional)</Label>
        <textarea
          id="edit-note" rows={3}
          className="w-full rounded-lg border border-input bg-white px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring disabled:opacity-50"
          value={draft.note ?? ''} disabled={isSaving}
          onChange={(e) => change({ note: e.target.value })}
        />
      </div>

      {/* Kit shipments: correct every line at once, or say why that is not possible */}
      {kind === 'kit_shipment' && shipment === null && (
        <p className="text-sm text-slate-500">Loading the other lines of this kit shipment…</p>
      )}
      {shipment === 'failed' && (
        <p className="text-sm text-red-600">
          The other lines of this kit shipment could not be loaded. You can still correct this line.
        </p>
      )}
      {shipment !== null && shipment !== 'failed' && !shipment.allMatch && (
        <p className="text-sm text-slate-600">
          The lines of this kit shipment do not all have the same date, kit type and note, so they
          must be corrected one at a time.
        </p>
      )}
      {canApplyToAll && (
        <label className="flex items-center gap-2 text-sm text-slate-800">
          <input
            type="checkbox" checked={applyToAll} disabled={isSaving}
            onChange={(e) => {
              setApplyToAll(e.target.checked)
              setError(null)
            }}
          />
          {`Apply to all ${shipment.lineCount} lines of this kit shipment`}
        </label>
      )}

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
        <Button type="submit" disabled={isSaving}>
          {isSaving ? 'Saving…' : linesToSave !== null ? `Save ${linesToSave} lines` : 'Save'}
        </Button>
        <Button type="button" variant="outline" disabled={isSaving} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
