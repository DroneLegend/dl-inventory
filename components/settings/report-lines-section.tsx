'use client'

// -----------------------------------------------------------------------------
// Settings: Report Lines
// -----------------------------------------------------------------------------
// One table of every kit type and reason with the name of the report line it is
// counted under. Several rows can use the same name. Retired entries are listed
// too, because their past activity still belongs to a report line.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { saveReportLines } from '@/app/(protected)/settings/actions'
import { HEAD_ROW_CLASS, REPORT_LINE_LIST_ID, Section } from './settings-ui'

export type ReportLineRow = {
  kind: 'kit' | 'reason'
  id: string
  type: string // shown in the table, e.g. "Kit type"
  name: string
  report_line: string
  is_active: boolean
}

export default function ReportLinesSection({ rows }: { rows: ReportLineRow[] }) {
  // What has been typed, by row id. Rows not touched are not in here.
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function isChanged(row: ReportLineRow): boolean {
    return drafts[row.id] !== undefined && drafts[row.id].trim() !== row.report_line
  }
  const changedRows = rows.filter(isChanged)

  function handleSave() {
    setError(null)
    setSuccess(null)

    // Quick check in the browser; the server checks again
    const emptyRow = changedRows.find((row) => !drafts[row.id].trim())
    if (emptyRow) { setError(`${emptyRow.name}: type a report line name.`); return }

    startTransition(async () => {
      const result = await saveReportLines(
        changedRows.map((row) => ({ kind: row.kind, id: row.id, reportLine: drafts[row.id] }))
      )
      if (result.error) { setError(result.error); return }
      setSuccess(`Saved ${changedRows.length} name${changedRows.length === 1 ? '' : 's'}.`)
      setDrafts({})
    })
  }

  return (
    <Section
      title="Report lines"
      description="The report line each kit type and reason is counted under. Use the same name on several rows to combine them."
    >
      <Button
        onClick={handleSave}
        disabled={isPending || changedRows.length === 0}
        className="bg-brand-navy text-white hover:bg-brand-navy/90"
      >
        {isPending ? 'Saving…' : `Save (${changedRows.length} changed)`}
      </Button>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {success && <p className="text-sm text-green-700">{success}</p>}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead>
            <tr className={HEAD_ROW_CLASS}>
              <th className="px-4 py-3 font-semibold">Type</th>
              <th className="px-4 py-3 font-semibold">Name</th>
              <th className="px-4 py-3 font-semibold w-80">Report line</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={row.id} className={isChanged(row) ? 'bg-amber-50' : undefined}>
                <td className="px-4 py-2 text-slate-500">{row.type}</td>
                <td className="px-4 py-2 font-medium text-slate-800">
                  {row.name}
                  {!row.is_active && <span className="font-normal text-slate-400"> (retired)</span>}
                </td>
                <td className="px-4 py-2">
                  <Input
                    list={REPORT_LINE_LIST_ID}
                    aria-label={`Report line of ${row.name}`}
                    value={drafts[row.id] ?? row.report_line}
                    onChange={(e) => {
                      setDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))
                      setError(null)
                      setSuccess(null)
                    }}
                    disabled={isPending}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
