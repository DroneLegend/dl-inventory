'use client'

// -----------------------------------------------------------------------------
// Settings: Reasons
// -----------------------------------------------------------------------------
// Two lists of reasons, one for shipments and one for adjustments. Admins can
// add, rename, reorder, retire and restore them. Reasons are never deleted,
// because past entries point to them.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { checkReasonDraft, moveInList, type ReasonDraft, type ReasonList } from '@/lib/settings'
import { reorderReasons, saveReason, setReasonActive } from '@/app/(protected)/settings/actions'
import { HEAD_ROW_CLASS, MoveButtons, REPORT_LINE_LIST_ID, RowButton, Section } from './settings-ui'

type SettingsReason = {
  id: string
  applies_to: ReasonList
  name: string
  name_es: string
  report_line: string
  needs_kit_type: boolean
  is_active: boolean
}

const EMPTY_DRAFT: ReasonDraft = { name: '', nameEs: '', reportLine: '', needsKitType: false }

// ---- One list ----------------------------------------------------------------

function ReasonTable({ title, list, reasons }: { title: string; list: ReasonList; reasons: SettingsReason[] }) {
  // The form that is open (null = none). id = null is a new reason.
  const [form, setForm] = useState<{ id: string | null; draft: ReasonDraft } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const activeReasons = reasons.filter((r) => r.is_active)
  const retiredReasons = reasons.filter((r) => !r.is_active)
  const isBusy = isPending || form !== null // one thing at a time

  function run(action: () => Promise<{ error: string | null }>, onSuccess?: () => void) {
    setError(null)
    startTransition(async () => {
      const result = await action()
      if (result.error) setError(result.error)
      else onSuccess?.()
    })
  }

  function change(changes: Partial<ReasonDraft>) {
    setError(null)
    setForm((prev) => prev && { ...prev, draft: { ...prev.draft, ...changes } })
  }

  function startEdit(r: SettingsReason) {
    setError(null)
    setForm({
      id: r.id,
      draft: { name: r.name, nameEs: r.name_es, reportLine: r.report_line, needsKitType: r.needs_kit_type },
    })
  }

  function handleSave() {
    if (!form) return
    // Quick check in the browser; the server checks again
    const otherNames = reasons.filter((r) => r.id !== form.id).map((r) => r.name)
    const draftError = checkReasonDraft(form.draft, otherNames)
    if (draftError) { setError(draftError); return }
    run(() => saveReason(form.id, list, form.draft), () => setForm(null))
  }

  function handleRetire(r: SettingsReason) {
    if (!confirm(`Retire "${r.name}"? It can no longer be picked. Past entries keep it, and you can restore it later.`)) return
    run(() => setReasonActive(r.id, false))
  }

  function renderRow(r: SettingsReason, index: number) {
    return (
      <tr key={r.id} className={r.is_active ? undefined : 'opacity-60'}>
        <td className="px-4 py-2 font-medium text-slate-800">{r.name}</td>
        <td className="px-4 py-2 text-slate-600">{r.name_es}</td>
        <td className="px-4 py-2 text-slate-600">{r.report_line}</td>
        {list === 'shipment' && (
          <td className="px-4 py-2 text-slate-600">{r.needs_kit_type ? 'Yes' : 'No'}</td>
        )}
        <td className="px-4 py-2 text-slate-600">{r.is_active ? 'Active' : 'Retired'}</td>
        <td className="px-4 py-2">
          <div className="flex items-center justify-end gap-3">
            {r.is_active && (
              <MoveButtons
                name={r.name}
                isFirst={index === 0}
                isLast={index === activeReasons.length - 1}
                disabled={isBusy}
                onMove={(step) =>
                  run(() => reorderReasons(moveInList(activeReasons, index, step).map((a) => a.id)))}
              />
            )}
            <RowButton onClick={() => startEdit(r)} disabled={isBusy}>Edit</RowButton>
            {r.is_active ? (
              <RowButton onClick={() => handleRetire(r)} disabled={isBusy}>Retire</RowButton>
            ) : (
              <RowButton onClick={() => run(() => setReasonActive(r.id, true))} disabled={isBusy}>Restore</RowButton>
            )}
          </div>
        </td>
      </tr>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold text-slate-700">{title}</h4>
        <Button
          variant="outline"
          onClick={() => { setError(null); setForm({ id: null, draft: EMPTY_DRAFT }) }}
          disabled={isBusy}
        >
          <Plus className="h-4 w-4" />
          Add Reason
        </Button>
      </div>

      {form && (
        <div className="border border-brand-orange/30 bg-amber-50 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap gap-3">
            <div className="flex-1 min-w-[180px] space-y-1.5">
              <Label htmlFor={`${list}-name`}>English name</Label>
              <Input id={`${list}-name`} value={form.draft.name} disabled={isPending}
                     onChange={(e) => change({ name: e.target.value })} />
            </div>
            <div className="flex-1 min-w-[180px] space-y-1.5">
              <Label htmlFor={`${list}-name-es`}>Spanish name</Label>
              <Input id={`${list}-name-es`} value={form.draft.nameEs} disabled={isPending}
                     onChange={(e) => change({ nameEs: e.target.value })} />
            </div>
            <div className="flex-1 min-w-[180px] space-y-1.5">
              <Label htmlFor={`${list}-line`}>Report line</Label>
              <Input id={`${list}-line`} list={REPORT_LINE_LIST_ID} value={form.draft.reportLine}
                     disabled={isPending} onChange={(e) => change({ reportLine: e.target.value })} />
            </div>
          </div>
          {list === 'shipment' && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={form.draft.needsKitType} disabled={isPending}
                     onChange={(e) => change({ needsKitType: e.target.checked })} />
              Also ask for the kit type
            </label>
          )}
          {form.id !== null && (
            <p className="text-xs text-slate-500">A new name is also shown on past entries.</p>
          )}
          <div className="flex gap-2">
            <Button onClick={handleSave} disabled={isPending} className="bg-brand-navy text-white hover:bg-brand-navy/90">
              {isPending ? 'Saving…' : 'Save Reason'}
            </Button>
            <Button variant="ghost" onClick={() => { setError(null); setForm(null) }} disabled={isPending}>Cancel</Button>
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead>
            <tr className={HEAD_ROW_CLASS}>
              <th className="px-4 py-3 font-semibold">English name</th>
              <th className="px-4 py-3 font-semibold">Spanish name</th>
              <th className="px-4 py-3 font-semibold">Report line</th>
              {list === 'shipment' && <th className="px-4 py-3 font-semibold">Asks for kit type</th>}
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {/* Active reasons in order, then retired ones */}
            {activeReasons.map(renderRow)}
            {retiredReasons.map(renderRow)}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---- Both lists --------------------------------------------------------------

export default function ReasonsSection({ reasons }: { reasons: SettingsReason[] }) {
  return (
    <Section
      title="Reasons"
      description="Why stock was shipped or adjusted. Renaming a reason also changes the name shown on past entries."
    >
      <ReasonTable title="Shipments" list="shipment" reasons={reasons.filter((r) => r.applies_to === 'shipment')} />
      <ReasonTable title="Adjustments" list="adjustment" reasons={reasons.filter((r) => r.applies_to === 'adjustment')} />
    </Section>
  )
}
