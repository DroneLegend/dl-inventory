'use client'

// -----------------------------------------------------------------------------
// Costs Tab
// -----------------------------------------------------------------------------
// Update many unit costs on one screen: every active item with an editable cost,
// plus one effective date, one note and one Save button for all of them.
// Only items whose cost was actually changed get a new cost entry.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { COST_INPUT_MESSAGES, formatUnitCost, parseCostInput } from '@/lib/costs'
import { formatDateOnly, todayInEastern } from '@/lib/dates'
import { saveItemCosts } from '@/app/(protected)/dashboard/cost-actions'
import type { CurrentCost } from '@/lib/cost-data'

type Item = { id: string; sku: string; name: string; unit_of_measure: string }

type Props = {
  items: Item[]
  currentCosts: Record<string, CurrentCost>
}

export default function CostsTable({ items, currentCosts }: Props) {
  // What has been typed, by item id. Items not touched are not in here.
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [effectiveDate, setEffectiveDate] = useState(todayInEastern())
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  // The cost shown in an item's box before anything is typed ('' = No cost)
  function startingText(itemId: string): string {
    const unitCost = currentCosts[itemId]?.unitCost ?? null
    return unitCost === null ? '' : formatUnitCost(unitCost).replace('$', '')
  }

  // Has this item's cost really changed? Typing 12.5 over 12.50 is no change.
  function isChanged(itemId: string): boolean {
    const draft = drafts[itemId]
    if (draft === undefined) return false
    const before = startingText(itemId)
    if (draft.trim() === before) return false
    const typed = parseCostInput(draft)
    return typed.error !== null || typed.cost !== parseCostInput(before).cost
  }

  const changedItems = items.filter((item) => isChanged(item.id))

  function handleSave() {
    setError(null)
    setSuccess(null)

    // Quick check in the browser; the server checks again
    for (const item of changedItems) {
      const draft = drafts[item.id]
      if (!draft.trim()) {
        setError(`${item.sku}: the cost is blank. To remove a cost, use its history in Item Manager.`)
        return
      }
      const { error: costError } = parseCostInput(draft)
      if (costError) { setError(`${item.sku}: ${COST_INPUT_MESSAGES[costError]}`); return }
    }

    startTransition(async () => {
      const result = await saveItemCosts({
        entries: changedItems.map((item) => ({ itemId: item.id, unitCost: drafts[item.id] })),
        effectiveDate,
        note,
      })
      if (result.error) { setError(result.error); return }
      const count = changedItems.length
      setSuccess(`Saved ${count} cost${count === 1 ? '' : 's'}, effective ${formatDateOnly(effectiveDate)}.`)
      setDrafts({})
      setNote('')
    })
  }

  return (
    <div className="space-y-5">

      {/* One date, one note and one Save button for every change */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="w-40 space-y-1.5">
          <Label htmlFor="costs-date">Takes effect on</Label>
          <Input
            id="costs-date"
            type="date"
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
            disabled={isPending}
          />
        </div>
        <div className="flex-1 min-w-[200px] space-y-1.5">
          <Label htmlFor="costs-note">Note</Label>
          <Input
            id="costs-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Why did these costs change? (optional)"
            disabled={isPending}
          />
        </div>
        <Button
          onClick={handleSave}
          disabled={isPending || changedItems.length === 0}
          className="bg-brand-navy text-white hover:bg-brand-navy/90"
        >
          {isPending ? 'Saving…' : `Save (${changedItems.length} changed)`}
        </Button>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {success && <p className="text-sm text-green-700">{success}</p>}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="px-4 py-3 font-semibold">SKU</th>
              <th className="px-4 py-3 font-semibold">Name</th>
              <th className="px-4 py-3 font-semibold">Unit</th>
              <th className="px-4 py-3 font-semibold w-44">Unit Cost ($)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {items.map((item) => (
              <tr key={item.id} className={isChanged(item.id) ? 'bg-amber-50' : undefined}>
                <td className="px-4 py-2 font-mono text-xs text-slate-500">{item.sku}</td>
                <td className="px-4 py-2 text-slate-800 font-medium">{item.name}</td>
                <td className="px-4 py-2 text-slate-500">{item.unit_of_measure}</td>
                <td className="px-4 py-2">
                  <Input
                    inputMode="decimal"
                    aria-label={`Unit cost of ${item.name}`}
                    value={drafts[item.id] ?? startingText(item.id)}
                    onChange={(e) => {
                      setDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                      setSuccess(null)
                    }}
                    placeholder="No cost"
                    disabled={isPending}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

    </div>
  )
}
