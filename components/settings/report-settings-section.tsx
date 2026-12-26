'use client'

// -----------------------------------------------------------------------------
// Settings: Report Settings
// -----------------------------------------------------------------------------
// How the Reports page starts and shows its numbers, for all admins. None of it
// changes a transaction, a cost or a saved report.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { checkSettings, draftOf, MONTH_NAMES, type ReportSettings, type SettingsDraft } from '@/lib/report-settings'
import { MAX_PERIODS } from '@/lib/reports'
import { saveReportSettings } from '@/app/(protected)/settings/actions'
import { Section, SELECT_CLASS } from './settings-ui'

const MONTH_OPTIONS = MONTH_NAMES.map((label, i) => ({ value: String(i + 1), label }))
const TYPE_OPTIONS = [
  { value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' },
  { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' },
]
const COMPARE_OPTIONS = [
  { value: 'previous', label: 'Previous periods' }, { value: 'earlier', label: 'Same period in earlier years' },
]
const DECIMAL_OPTIONS = [
  { value: '2', label: '2 decimals ($1,234.56)' }, { value: '0', label: 'Whole dollars ($1,235)' },
]

type Props = {
  settings: ReportSettings
  loadError: string | null // why they could not be loaded, or null
}

export default function ReportSettingsSection({ settings, loadError }: Props) {
  const [draft, setDraft] = useState<SettingsDraft>(() => draftOf(settings))
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null)
  const [isPending, startTransition] = useTransition()

  function change(fields: Partial<SettingsDraft>) {
    setMessage(null)
    setDraft((current) => ({ ...current, ...fields }))
  }

  function handleSave() {
    // Quick check in the browser; the server checks again
    const { error } = checkSettings(draft)
    if (error !== null) { setMessage({ text: error, isError: true }); return }
    startTransition(async () => {
      const result = await saveReportSettings(draft)
      setMessage(result.error !== null
        ? { text: result.error, isError: true }
        : { text: 'The report settings were saved.', isError: false })
    })
  }

  const select = (id: string, label: string, key: keyof SettingsDraft, options: { value: string; label: string }[]) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} value={draft[key]} disabled={isPending} className={SELECT_CLASS}
              onChange={(e) => change({ [key]: e.target.value })}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  )

  return (
    <Section
      title="Report settings"
      description="How the Reports page starts and shows its numbers, for all admins. They do not change any transaction or cost."
    >
      {/* Without the current settings, saving could overwrite them by mistake */}
      {loadError !== null ? <p role="alert" className="text-sm text-red-600">{loadError}</p> : (
        <form onSubmit={(e) => { e.preventDefault(); handleSave() }} className="space-y-5">
          <div className="max-w-xl space-y-1.5">
            <div className="max-w-xs">{select('settings-fiscal', 'First month of the fiscal year', 'fiscal', MONTH_OPTIONS)}</div>
            <p className="text-xs text-slate-500">
              Changes quarters and years. Q1 starts with this month, and a fiscal year has the number of the year in
              which it ends. Existing saved reports and bookmarks keep the first month that they were saved with.
            </p>
          </div>

          <div className="max-w-xl space-y-1.5">
            <Label htmlFor="settings-start-date">Reporting start date</Label>
            <Input id="settings-start-date" type="date" value={draft.startDate} disabled={isPending} className="w-44"
                   onChange={(e) => change({ startDate: e.target.value })} />
            <p className="text-xs text-slate-500">
              A report with earlier periods shows a note that costs can be missing. Leave it empty for no note.
            </p>
          </div>

          <fieldset className="max-w-3xl space-y-1.5">
            <legend className="text-sm font-semibold text-slate-700">Default comparison</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              {select('settings-type', 'Period type', 'type', TYPE_OPTIONS)}
              {select('settings-compare', 'Compare with', 'compare', COMPARE_OPTIONS)}
              <div className="space-y-1.5">
                <Label htmlFor="settings-count">{`Number of periods (1 to ${MAX_PERIODS})`}</Label>
                <Input id="settings-count" inputMode="numeric" value={draft.count} disabled={isPending}
                       onChange={(e) => change({ count: e.target.value })} />
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Used when the Reports page opens without a default saved report, and by Reset. The first period is
              always the current one.
            </p>
          </fieldset>

          <div className="max-w-xl space-y-1.5">
            <div className="max-w-xs">{select('settings-decimals', 'Decimals for dollar amounts', 'decimals', DECIMAL_OPTIONS)}</div>
            <p className="text-xs text-slate-500">
              For the Reports page and printing. Unit costs stay as they are, and Excel and CSV files always have 2 decimals.
            </p>
          </div>

          {message && (
            <p role={message.isError ? 'alert' : 'status'} className={`text-sm ${message.isError ? 'text-red-600' : 'text-green-700'}`}>
              {message.text}
            </p>
          )}
          <Button type="submit" disabled={isPending} className="bg-brand-navy text-white hover:bg-brand-navy/90">
            {isPending ? 'Saving…' : 'Save Report Settings'}
          </Button>
        </form>
      )}
    </Section>
  )
}
