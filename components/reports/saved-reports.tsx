'use client'

// -----------------------------------------------------------------------------
// Saved Reports
// -----------------------------------------------------------------------------
// The list of saved reports above the report form: the user's own first, then
// those that others share. A name opens the report. Only the owner can rename,
// share or delete a report; the server checks this again.
// -----------------------------------------------------------------------------

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import {
  copyReport, deleteReport, removeDefaultReport, renameReport, setDefaultReport, setReportShared,
} from '@/app/(protected)/reports/actions'
import { HEAD_ROW_CLASS, RowButton } from '@/components/settings/settings-ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { checkReportName, MAX_NAME_LENGTH } from '@/lib/saved-reports'
import PickerSection from './picker-section'
import { ActionMessage, useReportAction } from './saved-report-parts'

// What the list shows of a report. Its choices stay on the server.
export type SavedReportRow = {
  id: string
  name: string
  viewName: string
  isRelative: boolean
  isShared: boolean
  isOwn: boolean
  ownerName: string
}

type Props = {
  reports: SavedReportRow[] | null // null if they could not be loaded
  error: string | null // why not
  defaultId: string | null
  openId: string | null // the saved report on the screen
  plainHref: string // the address of the screen without the saved report
}

export default function SavedReports({ reports, error, defaultId, openId, plainHref }: Props) {
  const router = useRouter()
  const [isOpen, setIsOpen] = useState(false)
  // The report whose name is being changed
  const [form, setForm] = useState<{ id: string; name: string } | null>(null)
  const { run, isPending, message, setMessage } = useReportAction(plainHref)

  if (reports === null) {
    return <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">{error}</p>
  }
  const isBusy = isPending || form !== null // one thing at a time
  // The default was a shared report that its owner made private
  const isDefaultGone = defaultId !== null && !reports.some(({ id }) => id === defaultId)

  function handleRename() {
    if (!form) return
    // Quick check in the browser; the server checks again
    const otherNames = reports!.filter(({ isOwn, id }) => isOwn && id !== form.id).map(({ name }) => name)
    const nameError = checkReportName(form.name, otherNames)
    if (nameError) { setMessage({ text: nameError, isError: true }); return }
    run(() => renameReport(form.id, form.name), () => {
      setForm(null)
      return `Renamed to "${form.name.trim()}".`
    })
  }

  function handleShare({ id, name, isShared }: SavedReportRow) {
    if (isShared && !confirm(`Make "${name}" private? Other users can no longer open it.`)) return
    run(() => setReportShared(id, !isShared), () =>
      isShared ? `"${name}" is private now.` : `"${name}" is shared with all admins and accounting users now.`)
  }

  function handleDelete({ id, name, isShared }: SavedReportRow) {
    const warning = isShared ? ' It is shared, so other users can no longer open it either.' : ''
    if (!confirm(`Delete "${name}"?${warning} This cannot be undone.`)) return
    run(() => deleteReport(id), () => {
      // The report stays on the screen, but without the name that is gone
      if (id === openId) router.replace(plainHref)
      return `"${name}" was deleted.`
    })
  }

  function renderRow(report: SavedReportRow) {
    const { id, name, isOwn, isShared } = report
    const isDefault = id === defaultId
    return (
      <tr key={id} className={id === openId ? 'bg-amber-50' : undefined}>
        <td className="px-4 py-2 font-medium">
          {/* Not loaded before a click, because opening it runs the report */}
          <Link href={`/reports?saved=${id}`} prefetch={false} className="text-brand-navy underline-offset-2 hover:underline focus-visible:underline break-words">
            {name}
          </Link>
          {isDefault && (
            <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-700">Default</span>
          )}
        </td>
        <td className="px-4 py-2 text-slate-600">{report.viewName}</td>
        <td className="px-4 py-2 text-slate-600">{report.isRelative ? 'Updates automatically' : 'Fixed periods'}</td>
        <td className="px-4 py-2 text-slate-600">{isShared ? 'Shared' : 'Private'}</td>
        <td className="px-4 py-2 text-slate-600">{isOwn ? 'You' : report.ownerName}</td>
        <td className="px-4 py-2">
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            {isOwn && (
              <>
                <RowButton disabled={isBusy} onClick={() => { setMessage(null); setForm({ id, name }) }}>Rename</RowButton>
                <RowButton disabled={isBusy} onClick={() => handleShare(report)}>{isShared ? 'Make private' : 'Share'}</RowButton>
              </>
            )}
            {isDefault ? (
              <RowButton disabled={isBusy} onClick={() => run(() => removeDefaultReport(id), () => `"${name}" is no longer your default.`)}>
                Remove as default
              </RowButton>
            ) : (
              <RowButton disabled={isBusy} onClick={() => run(() => setDefaultReport(id), () => `"${name}" is your default now.`)}>
                Set as default
              </RowButton>
            )}
            <RowButton disabled={isBusy} onClick={() => run(() => copyReport(id), (result) => `Saved as "${result.name}".`)}>
              Copy
            </RowButton>
            {isOwn && <RowButton disabled={isBusy} onClick={() => handleDelete(report)}>Delete</RowButton>}
          </div>
        </td>
      </tr>
    )
  }

  return (
    <div className="rounded-xl bg-white">
      <PickerSection
        id="saved-reports" title={`Saved reports (${reports.length})`} action={null}
        isOpen={isOpen} onOpenChange={setIsOpen}
      >
        <div className="space-y-3">
          {form && (
            <form
              onSubmit={(e) => { e.preventDefault(); handleRename() }}
              className="max-w-md rounded-xl border border-brand-orange/30 bg-amber-50 p-4 space-y-3"
            >
              <div className="space-y-1.5">
                <Label htmlFor="rename-report">New name</Label>
                <Input
                  id="rename-report" value={form.name} maxLength={MAX_NAME_LENGTH} disabled={isPending} autoFocus
                  onChange={(e) => { setMessage(null); setForm({ ...form, name: e.target.value }) }}
                />
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={isPending}>{isPending ? 'Saving…' : 'Save name'}</Button>
                <Button type="button" variant="ghost" disabled={isPending} onClick={() => { setMessage(null); setForm(null) }}>Cancel</Button>
              </div>
            </form>
          )}

          <ActionMessage message={message} />

          {isDefaultGone && (
            <p className="flex flex-wrap items-center gap-x-3 text-sm text-slate-600">
              Your default report can no longer be opened.
              <RowButton disabled={isBusy} onClick={() => run(() => removeDefaultReport(null), () => 'You have no default report now.')}>
                Remove as default
              </RowButton>
            </p>
          )}

          {reports.length === 0 ? (
            <p className="text-sm text-slate-600">There are no saved reports yet. Use “Save as new report” above the table.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead>
                  <tr className={HEAD_ROW_CLASS}>
                    <th scope="col" className="px-4 py-3 font-semibold">Name</th>
                    <th scope="col" className="px-4 py-3 font-semibold">View</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Periods</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Sharing</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Saved by</th>
                    <th scope="col" className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">{reports.map(renderRow)}</tbody>
              </table>
            </div>
          )}
        </div>
      </PickerSection>
    </div>
  )
}
