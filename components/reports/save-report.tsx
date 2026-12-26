'use client'

// -----------------------------------------------------------------------------
// Save Report
// -----------------------------------------------------------------------------
// Above the table: the name of the open saved report, and the buttons that save
// the report on the screen. Choices in the form that were not run yet are not
// part of it, because the page passes in the choices of the table.
// -----------------------------------------------------------------------------

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { saveReport, updateReport, type NewReport } from '@/app/(protected)/reports/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { checkReportName, MAX_NAME_LENGTH, savedTitle } from '@/lib/saved-reports'
import { ActionMessage, useReportAction } from './saved-report-parts'

type Props = {
  query: string // the choices of the table, without "?"
  runOn: string // the Eastern date on which it was run
  canMove: boolean // false for dates that always stay fixed
  ownNames: string[] | null // null if the saved reports could not be loaded
  saved: { id: string; name: string; isOwn: boolean; isRelative: boolean; isChanged: boolean } | null
}

type Draft = Omit<NewReport, 'query' | 'runOn'>
const EMPTY_DRAFT: Draft = { name: '', isRelative: true, isShared: false, isDefault: false }

export default function SaveReport({ query, runOn, canMove, ownNames, saved }: Props) {
  const router = useRouter()
  const [draft, setDraft] = useState<Draft | null>(null) // null: the form is closed
  const { run, isPending, message, setMessage } = useReportAction(`/reports?${query}`)

  function change(fields: Partial<Draft>) {
    setMessage(null)
    setDraft((current) => current && { ...current, ...fields })
  }

  function handleSave() {
    if (!draft || !ownNames) return
    // Quick check in the browser; the server checks again
    const nameError = checkReportName(draft.name, ownNames)
    if (nameError) { setMessage({ text: nameError, isError: true }); return }
    run(async () => {
      const result = await saveReport({ ...draft, query, runOn })
      // Saved, so open it. This is also right if only the default failed.
      if (result.href !== null) {
        setDraft(null)
        router.replace(result.href)
      }
      return result
    }, () => `Saved as "${draft.name.trim()}".`)
  }

  function handleUpdate({ id, name, isRelative }: NonNullable<Props['saved']>) {
    const periods = !canMove
      ? 'Its dates stay fixed.'
      : isRelative ? 'Its periods keep updating automatically.' : 'Its periods stay fixed.'
    if (!confirm(`Replace the choices of "${name}" with those on the screen? ${periods}`)) return
    run(() => updateReport(id, query, runOn), () => `"${name}" was updated.`)
  }

  return (
    <div className="space-y-3">
      {saved && (
        <h3 className="text-lg font-semibold text-slate-800 break-words">{savedTitle(saved.name, saved.isChanged)}</h3>
      )}

      {ownNames && draft === null && (
        <div className="flex flex-wrap gap-2">
          {saved?.isOwn && saved.isChanged && (
            <Button
              type="button" variant="outline" disabled={isPending} onClick={() => handleUpdate(saved)}
              className="h-auto min-h-8 max-w-full whitespace-normal break-words text-left"
            >
              Update {saved.name}
            </Button>
          )}
          <Button type="button" variant="outline" disabled={isPending} onClick={() => { setMessage(null); setDraft(EMPTY_DRAFT) }}>
            Save as new report
          </Button>
        </div>
      )}

      {draft && (
        <form
          onSubmit={(e) => { e.preventDefault(); handleSave() }}
          className="max-w-xl rounded-xl border border-brand-orange/30 bg-amber-50 p-4 space-y-4"
        >
          <div className="space-y-1.5">
            <Label htmlFor="report-name">Name</Label>
            <Input
              id="report-name" value={draft.name} maxLength={MAX_NAME_LENGTH} disabled={isPending} autoFocus
              onChange={(e) => change({ name: e.target.value })}
            />
          </div>

          {canMove ? (
            <Choice
              legend="Periods" name="report-periods" value={draft.isRelative} disabled={isPending}
              onChange={(isRelative) => change({ isRelative })}
              options={[
                { value: true, label: 'Update automatically', hint: 'The periods move forward with the calendar.' },
                { value: false, label: 'Keep these periods', hint: 'The report always shows the periods on the screen.' },
              ]}
            />
          ) : (
            <p className="text-sm text-slate-600">These dates stay fixed.</p>
          )}

          <Choice
            legend="Sharing" name="report-sharing" value={draft.isShared} disabled={isPending}
            onChange={(isShared) => change({ isShared })}
            options={[
              { value: false, label: 'Private', hint: 'Only you can open it.' },
              { value: true, label: 'Shared', hint: 'All admins and accounting users can open it. Only you can change it.' },
            ]}
          />

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox" checked={draft.isDefault} disabled={isPending}
              onChange={(e) => change({ isDefault: e.target.checked })}
            />
            Set as my default
          </label>

          <div className="flex gap-2">
            <Button type="submit" disabled={isPending}>{isPending ? 'Saving…' : 'Save report'}</Button>
            <Button type="button" variant="ghost" disabled={isPending} onClick={() => { setMessage(null); setDraft(null) }}>Cancel</Button>
          </div>
        </form>
      )}

      <ActionMessage message={message} />
    </div>
  )
}

// Two options, of which one is always chosen
function Choice({ legend, name, value, options, disabled, onChange }: {
  legend: string
  name: string
  value: boolean
  options: { value: boolean; label: string; hint: string }[]
  disabled: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <fieldset disabled={disabled} className="space-y-1.5">
      <legend className="text-sm font-medium">{legend}</legend>
      {options.map((option) => (
        <label key={option.label} className="flex items-baseline gap-2 text-sm">
          <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span>{option.label} <span className="text-slate-500">{option.hint}</span></span>
        </label>
      ))}
    </fieldset>
  )
}
