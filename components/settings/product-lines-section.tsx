'use client'

// -----------------------------------------------------------------------------
// Settings: Product Lines
// -----------------------------------------------------------------------------
// Groups of items, used by the reports. Admins can add, rename, reorder, retire
// and restore them. Product lines are never deleted, because items point to
// them. Each item's own product line is set in Item Manager.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { checkProductLineName, moveInList, type ProductLine } from '@/lib/settings'
import { reorderProductLines, saveProductLine, setProductLineActive } from '@/app/(protected)/settings/actions'
import { HEAD_ROW_CLASS, MoveButtons, RowButton, Section } from './settings-ui'

// activeItems = the number of active items that use it
export type SettingsProductLine = ProductLine & { activeItems: number }

export default function ProductLinesSection({ productLines }: { productLines: SettingsProductLine[] }) {
  // The form that is open (null = none). id = null is a new product line.
  const [form, setForm] = useState<{ id: string | null; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const activeLines = productLines.filter((p) => p.is_active)
  const retiredLines = productLines.filter((p) => !p.is_active)
  const isBusy = isPending || form !== null // one thing at a time

  function run(action: () => Promise<{ error: string | null }>, onSuccess?: () => void) {
    setError(null)
    startTransition(async () => {
      const result = await action()
      if (result.error) setError(result.error)
      else onSuccess?.()
    })
  }

  function openForm(id: string | null, name: string) {
    setError(null)
    setForm({ id, name })
  }

  function handleSave() {
    if (!form) return
    // Quick check in the browser; the server checks again
    const otherNames = productLines.filter((p) => p.id !== form.id).map((p) => p.name)
    const nameError = checkProductLineName(form.name, otherNames)
    if (nameError) { setError(nameError); return }
    run(() => saveProductLine(form.id, form.name), () => setForm(null))
  }

  // The server refuses this while active items still use the product line
  function handleRetire(p: SettingsProductLine) {
    if (!confirm(`Retire "${p.name}"? It can no longer be picked for items. You can restore it later.`)) return
    run(() => setProductLineActive(p.id, false))
  }

  function renderRow(p: SettingsProductLine, index: number) {
    return (
      <tr key={p.id} className={p.is_active ? undefined : 'opacity-60'}>
        <td className="px-4 py-2 font-medium text-slate-800">{p.name}</td>
        <td className="px-4 py-2 text-slate-600">{p.activeItems}</td>
        <td className="px-4 py-2 text-slate-600">{p.is_active ? 'Active' : 'Retired'}</td>
        <td className="px-4 py-2">
          <div className="flex items-center justify-end gap-3">
            {p.is_active && (
              <MoveButtons
                name={p.name}
                isFirst={index === 0}
                isLast={index === activeLines.length - 1}
                disabled={isBusy}
                onMove={(step) =>
                  run(() => reorderProductLines(moveInList(activeLines, index, step).map((a) => a.id)))}
              />
            )}
            <RowButton onClick={() => openForm(p.id, p.name)} disabled={isBusy}>Rename</RowButton>
            {p.is_active ? (
              <RowButton onClick={() => handleRetire(p)} disabled={isBusy}>Retire</RowButton>
            ) : (
              <RowButton onClick={() => run(() => setProductLineActive(p.id, true))} disabled={isBusy}>Restore</RowButton>
            )}
          </div>
        </td>
      </tr>
    )
  }

  return (
    <Section
      title="Product lines"
      description="Used to filter and group items in the reports. They do not change any inventory value or cost of goods sold."
    >
      <div className="flex justify-end">
        <Button variant="outline" onClick={() => openForm(null, '')} disabled={isBusy}>
          <Plus className="h-4 w-4" />
          Add Product Line
        </Button>
      </div>

      {form && (
        <div className="border border-brand-orange/30 bg-amber-50 rounded-xl p-4 space-y-3">
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="product-line-name">Name</Label>
            <Input
              id="product-line-name" value={form.name} disabled={isPending}
              onChange={(e) => { setError(null); setForm({ ...form, name: e.target.value }) }}
            />
          </div>
          {form.id !== null && (
            <p className="text-xs text-slate-500">The new name is also shown in reports for past periods.</p>
          )}
          <div className="flex gap-2">
            <Button onClick={handleSave} disabled={isPending} className="bg-brand-navy text-white hover:bg-brand-navy/90">
              {isPending ? 'Saving…' : 'Save Product Line'}
            </Button>
            <Button variant="ghost" onClick={() => { setError(null); setForm(null) }} disabled={isPending}>Cancel</Button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead>
            <tr className={HEAD_ROW_CLASS}>
              <th className="px-4 py-3 font-semibold">Name</th>
              <th className="px-4 py-3 font-semibold">Active items</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {/* Active product lines in order, then retired ones */}
            {[...activeLines, ...retiredLines].map(renderRow)}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
