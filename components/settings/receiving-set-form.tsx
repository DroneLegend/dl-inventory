'use client'

// -----------------------------------------------------------------------------
// Settings: Receiving Set Form
// -----------------------------------------------------------------------------
// Adds or edits one set. The preview shows what each item would cost at the
// default price, using the same calculation as the Receive a Set form.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatUnitCost, parseCostInput } from '@/lib/costs'
import { receiveErrorText, splitSetPrice, type SplitMethod } from '@/lib/receiving-sets'
import { checkSetDraft, checkSetItems, type SetDraft, type SetDraftItem } from '@/lib/settings'
import { saveReceivingSet } from '@/app/(protected)/settings/actions'
import type { SettingsItem } from './receiving-sets-section'
import { HEAD_ROW_CLASS, RowButton, SELECT_CLASS } from './settings-ui'

type Props = {
  title: string
  setId: string | null // null = a new set
  startingDraft: SetDraft
  otherNames: string[] // names of all other sets
  items: SettingsItem[]
  onClose: () => void
}

export default function ReceivingSetForm({ title, setId, startingDraft, otherNames, items, onClose }: Props) {
  const [draft, setDraft] = useState<SetDraft>(startingDraft)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const itemsById = new Map(items.map((i) => [i.id, i]))
  const isRemainderSet = draft.splitMethod === 'remainder'

  // ---- Changing the form -----------------------------------------------------

  function change(changes: Partial<SetDraft>) {
    setError(null)
    setDraft((prev) => ({ ...prev, ...changes }))
  }
  function changeItem(index: number, changes: Partial<SetDraftItem>) {
    change({ items: draft.items.map((item, i) => (i === index ? { ...item, ...changes } : item)) })
  }
  // Only one item can take the remainder
  function pickRemainder(index: number) {
    change({ items: draft.items.map((item, i) => ({ ...item, isRemainder: i === index })) })
  }
  function addItem() {
    change({ items: [...draft.items, { itemId: '', quantity: '1', isRemainder: false, fixedUnitCost: '' }] })
  }

  function handleSave() {
    // Quick check in the browser; the server and the database check again
    const { error: draftError } = checkSetDraft(draft, otherNames)
    if (draftError !== null) { setError(draftError); return }

    startTransition(async () => {
      const result = await saveReceivingSet(setId, draft)
      if (result.error) setError(result.error)
      else onClose()
    })
  }

  // ---- Live preview ----------------------------------------------------------

  const checked = checkSetItems(draft)
  const defaultPrice = parseCostInput(draft.defaultPrice).cost
  const split = checked.items !== null && defaultPrice !== null
    ? splitSetPrice({
        splitMethod: draft.splitMethod,
        setPrice: defaultPrice,
        items: checked.items.map((i) => ({
          ...i,
          sku: itemsById.get(i.itemId)?.sku ?? '?',
          currentCost: itemsById.get(i.itemId)?.currentCost ?? null,
        })),
      })
    : null

  function renderPreview() {
    if (checked.items === null) return <p className="text-sm text-slate-500">{checked.error}</p>
    if (!split) return <p className="text-sm text-slate-500">Type a default price to see the costs.</p>
    if (split.error) {
      return (
        <p className="rounded-lg border border-amber-300 bg-amber-100 px-3 py-2 text-sm text-amber-900">
          {receiveErrorText(split.error.code, 'en', split.error.sku)}
          {split.error.code === 'set_remainder_negative'
            ? ' You can still save this set, because the price can be changed when receiving.'
            : ' You can still save this set.'}
        </p>
      )
    }
    return (
      <ul className="space-y-1 text-sm text-slate-700">
        {checked.items.map((i, index) => (
          <li key={i.itemId}>
            <span className="font-mono text-xs text-slate-500">{itemsById.get(i.itemId)?.sku}</span>{' '}
            {itemsById.get(i.itemId)?.name}: <strong>{formatUnitCost(split.unitCosts[index])}</strong> per unit
            {i.quantityPerSet > 1 && `, ${i.quantityPerSet} per set`}
          </li>
        ))}
      </ul>
    )
  }

  // What happens when an item's fixed cost is left empty
  function currentCostText(itemId: string): string {
    const item = itemsById.get(itemId)
    if (!item) return ''
    return item.currentCost === null
      ? 'If empty, the current cost is used, but this item has no cost yet.'
      : `If empty, the current cost of ${formatUnitCost(item.currentCost)} will be used.`
  }

  // ---- Render ----------------------------------------------------------------

  return (
    <div className="border border-brand-orange/30 bg-amber-50 rounded-xl p-5 space-y-4">
      <h4 className="font-semibold text-slate-700 text-sm">{title}</h4>

      <div className="flex flex-wrap gap-4">
        <div className="flex-1 min-w-[200px] space-y-1.5">
          <Label htmlFor="set-name">Name</Label>
          <Input id="set-name" value={draft.name} disabled={isPending}
                 onChange={(e) => change({ name: e.target.value })} />
        </div>
        <div className="w-56 space-y-1.5">
          <Label htmlFor="set-split">Split the price</Label>
          <select
            id="set-split"
            value={draft.splitMethod}
            onChange={(e) => change({ splitMethod: e.target.value as SplitMethod })}
            disabled={isPending}
            className={SELECT_CLASS}
          >
            <option value="equal">Equal</option>
            <option value="remainder">Remainder to one item</option>
          </select>
        </div>
        <div className="w-40 space-y-1.5">
          <Label htmlFor="set-price">Default price ($)</Label>
          <Input id="set-price" inputMode="decimal" value={draft.defaultPrice} disabled={isPending}
                 onChange={(e) => change({ defaultPrice: e.target.value })} placeholder="Optional" />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="set-note">Note</Label>
        <Input id="set-note" value={draft.note} disabled={isPending}
               onChange={(e) => change({ note: e.target.value })} placeholder="Optional" />
      </div>

      {/* Items in the set */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className={HEAD_ROW_CLASS}>
              <th className="px-3 py-2 font-semibold">Item</th>
              <th className="px-3 py-2 font-semibold w-28">Qty per set</th>
              {isRemainderSet && <th className="px-3 py-2 font-semibold w-28">Remainder</th>}
              {isRemainderSet && <th className="px-3 py-2 font-semibold w-64">Fixed cost ($)</th>}
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {draft.items.map((item, index) => (
              <tr key={index} className="align-top">
                <td className="px-3 py-2 min-w-[220px]">
                  <select
                    aria-label={`Item ${index + 1}`}
                    value={item.itemId}
                    onChange={(e) => changeItem(index, { itemId: e.target.value })}
                    disabled={isPending}
                    className={SELECT_CLASS}
                  >
                    <option value="">Pick an item...</option>
                    {/* Inactive items are only offered where they are already used */}
                    {items.filter((i) => i.is_active || i.id === item.itemId).map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.sku} — {i.name}{i.is_active ? '' : ' (inactive)'}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <Input inputMode="numeric" aria-label={`Quantity per set of item ${index + 1}`}
                         value={item.quantity} disabled={isPending}
                         onChange={(e) => changeItem(index, { quantity: e.target.value })} />
                </td>
                {isRemainderSet && (
                  <td className="px-3 py-2 text-center">
                    <input type="radio" name="set-remainder" className="mt-2"
                           aria-label={`Item ${index + 1} takes the remainder`}
                           checked={item.isRemainder} disabled={isPending}
                           onChange={() => pickRemainder(index)} />
                  </td>
                )}
                {isRemainderSet && (
                  <td className="px-3 py-2">
                    {item.isRemainder ? (
                      <p className="pt-1.5 text-xs text-slate-500">Takes what is left of the price.</p>
                    ) : (
                      <>
                        <Input inputMode="decimal" aria-label={`Fixed cost of item ${index + 1}`}
                               value={item.fixedUnitCost} disabled={isPending} placeholder="Optional"
                               onChange={(e) => changeItem(index, { fixedUnitCost: e.target.value })} />
                        {!item.fixedUnitCost.trim() && (
                          <p className="mt-1 text-xs text-slate-500">{currentCostText(item.itemId)}</p>
                        )}
                      </>
                    )}
                  </td>
                )}
                <td className="px-3 py-3 text-right">
                  <RowButton
                    onClick={() => change({ items: draft.items.filter((_, i) => i !== index) })}
                    disabled={isPending}
                  >
                    Remove
                  </RowButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button variant="outline" onClick={addItem} disabled={isPending}>
        <Plus className="h-4 w-4" />
        Add Item
      </Button>

      <div className="space-y-1.5">
        <h5 className="font-semibold text-slate-700 text-sm">Cost of each item at the default price</h5>
        {renderPreview()}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
        <Button onClick={handleSave} disabled={isPending} className="bg-brand-navy text-white hover:bg-brand-navy/90">
          {isPending ? 'Saving…' : 'Save Set'}
        </Button>
        <Button variant="ghost" onClick={onClose} disabled={isPending}>Cancel</Button>
      </div>
    </div>
  )
}
