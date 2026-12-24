'use client'

// -----------------------------------------------------------------------------
// Settings: Receiving Sets
// -----------------------------------------------------------------------------
// Lists the saved sets (boxes bought at one price that hold several items) and
// lets an admin add, edit, copy, reorder, retire and restore them.
// The form itself is in receiving-set-form.tsx.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatUnitCost } from '@/lib/costs'
import { moveInList, type SetDraft } from '@/lib/settings'
import type { SplitMethod } from '@/lib/receiving-sets'
import {
  reorderReceivingSets,
  setReceivingSetActive,
} from '@/app/(protected)/settings/actions'
import ReceivingSetForm from './receiving-set-form'
import { HEAD_ROW_CLASS, MoveButtons, RowButton, Section } from './settings-ui'

// An inventory item with its cost today (null = "No cost")
export type SettingsItem = {
  id: string
  sku: string
  name: string
  is_active: boolean
  currentCost: number | null
}

// A set as it comes from the database
export type SettingsSet = {
  id: string
  name: string
  split_method: SplitMethod
  default_price: number | null
  note: string | null
  is_active: boolean
  receiving_set_items: {
    item_id: string
    quantity_per_set: number
    is_remainder: boolean
    fixed_unit_cost: number | null
  }[]
}

// The form that is open: a set being edited, or a new one (setId = null)
type OpenForm = { setId: string | null; title: string; draft: SetDraft }

const EMPTY_DRAFT: SetDraft = {
  name: '', splitMethod: 'equal', defaultPrice: '', note: '',
  items: [{ itemId: '', quantity: '1', isRemainder: false, fixedUnitCost: '' }],
}

// Turn a saved set into form text
function toDraft(set: SettingsSet): SetDraft {
  return {
    name: set.name,
    splitMethod: set.split_method,
    defaultPrice: set.default_price === null ? '' : String(set.default_price),
    note: set.note ?? '',
    items: set.receiving_set_items.map((i) => ({
      itemId: i.item_id,
      quantity: String(i.quantity_per_set),
      isRemainder: i.is_remainder,
      fixedUnitCost: i.fixed_unit_cost === null ? '' : String(i.fixed_unit_cost),
    })),
  }
}

export default function ReceivingSetsSection({ sets, items }: { sets: SettingsSet[]; items: SettingsItem[] }) {
  const [openForm, setOpenForm] = useState<OpenForm | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const activeSets = sets.filter((s) => s.is_active)
  const retiredSets = sets.filter((s) => !s.is_active)
  const itemsById = new Map(items.map((i) => [i.id, i]))
  const isBusy = isPending || openForm !== null // one thing at a time

  function run(action: () => Promise<{ error: string | null }>) {
    setError(null)
    startTransition(async () => {
      const result = await action()
      if (result.error) setError(result.error)
    })
  }

  function open(form: OpenForm) {
    setError(null)
    setOpenForm(form)
  }

  // A copy is only saved when the admin presses Save in the form
  function handleCopy(set: SettingsSet) {
    open({ setId: null, title: `Copy of ${set.name}`, draft: { ...toDraft(set), name: `${set.name} (Copy)` } })
  }

  function handleMove(index: number, step: -1 | 1) {
    run(() => reorderReceivingSets(moveInList(activeSets, index, step).map((s) => s.id)))
  }

  function handleRetire(set: SettingsSet) {
    if (!confirm(`Retire "${set.name}"? It can no longer be picked when receiving. You can restore it later.`)) return
    run(() => setReceivingSetActive(set.id, false))
  }

  // "Remainder to STM-005", or "Equal"
  function splitText(set: SettingsSet): string {
    if (set.split_method === 'equal') return 'Equal'
    const remainder = set.receiving_set_items.find((i) => i.is_remainder)
    return `Remainder to ${remainder ? itemsById.get(remainder.item_id)?.sku ?? '?' : 'no item'}`
  }

  function renderTable(list: SettingsSet[]) {
    return (
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead>
            <tr className={HEAD_ROW_CLASS}>
              <th className="px-4 py-3 font-semibold">Name</th>
              <th className="px-4 py-3 font-semibold">Price split</th>
              <th className="px-4 py-3 font-semibold">Default price</th>
              <th className="px-4 py-3 font-semibold">Items</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((set, index) => (
              <tr key={set.id} className="align-top">
                <td className="px-4 py-3">
                  <span className="font-medium text-slate-800">{set.name}</span>
                  {set.note && <p className="text-xs text-slate-500">{set.note}</p>}
                </td>
                <td className="px-4 py-3 text-slate-600">{splitText(set)}</td>
                <td className="px-4 py-3 text-slate-600">
                  {set.default_price === null ? 'None' : formatUnitCost(set.default_price)}
                </td>
                <td className="px-4 py-3 text-slate-600">
                  <ul>
                    {set.receiving_set_items.map((i) => (
                      <li key={i.item_id}>
                        {i.quantity_per_set}× <span className="font-mono text-xs">{itemsById.get(i.item_id)?.sku}</span>{' '}
                        {itemsById.get(i.item_id)?.name}
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="px-4 py-3 text-slate-600">{set.is_active ? 'Active' : 'Retired'}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-3">
                    {set.is_active && (
                      <MoveButtons
                        name={set.name}
                        isFirst={index === 0}
                        isLast={index === list.length - 1}
                        disabled={isBusy}
                        onMove={(step) => handleMove(index, step)}
                      />
                    )}
                    <RowButton
                      onClick={() => open({ setId: set.id, title: `Edit ${set.name}`, draft: toDraft(set) })}
                      disabled={isBusy}
                    >
                      Edit
                    </RowButton>
                    <RowButton onClick={() => handleCopy(set)} disabled={isBusy}>Copy</RowButton>
                    {set.is_active ? (
                      <RowButton onClick={() => handleRetire(set)} disabled={isBusy}>Retire</RowButton>
                    ) : (
                      <RowButton onClick={() => run(() => setReceivingSetActive(set.id, true))} disabled={isBusy}>
                        Restore
                      </RowButton>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <Section
      title="Receiving sets"
      description="A set is a box bought at one price that holds several items. Sets are used in Receive a Set."
    >
      {openForm ? (
        <ReceivingSetForm
          title={openForm.title}
          setId={openForm.setId}
          startingDraft={openForm.draft}
          otherNames={sets.filter((s) => s.id !== openForm.setId).map((s) => s.name)}
          items={items}
          onClose={() => setOpenForm(null)}
        />
      ) : (
        <Button
          onClick={() => open({ setId: null, title: 'Add a set', draft: EMPTY_DRAFT })}
          disabled={isPending}
          className="bg-brand-navy text-white hover:bg-brand-navy/90"
        >
          <Plus className="h-4 w-4" />
          Add Set
        </Button>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {activeSets.length > 0
        ? renderTable(activeSets)
        : <p className="text-sm text-slate-500">No active sets.</p>}

      {retiredSets.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-semibold text-slate-700 text-sm">Retired sets</h4>
          {renderTable(retiredSets)}
        </div>
      )}
    </Section>
  )
}
