'use client'

// -----------------------------------------------------------------------------
// Settings: Locked Period
// -----------------------------------------------------------------------------
// Shows the locked-through date and lets an admin set, change or clear it. The
// database enforces the lock and records every change by itself.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatDateOnly, formatTimestamp, todayInEastern, validateTransactionDate } from '@/lib/dates'
import { lockConfirmText } from '@/lib/period-lock'
import { personName } from '@/lib/utils'
import { savePeriodLock } from '@/app/(protected)/settings/actions'
import { HEAD_ROW_CLASS, Section } from './settings-ui'

export type LockChange = {
  id: string
  old_date: string | null // null = nothing was locked
  new_date: string | null // null = the lock was cleared
  changed_at: string
  profiles: { full_name: string | null; email: string } | null
}

type Props = {
  lockedThrough: string | null // null = nothing is locked
  history: LockChange[]
}

function dateText(date: string | null): string {
  return date === null ? 'Nothing locked' : formatDateOnly(date)
}

export default function PeriodLockSection({ lockedThrough, history }: Props) {
  const [date, setDate] = useState(lockedThrough ?? '')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  // newDate = null clears the lock
  function save(newDate: string | null) {
    setError(null)
    if (newDate !== null) {
      // Quick check in the browser; the server checks again
      const { error: dateError } = validateTransactionDate(newDate)
      if (dateError) { setError(dateError); return }
    }
    if (!confirm(lockConfirmText(lockedThrough, newDate))) return

    startTransition(async () => {
      const result = await savePeriodLock(newDate, lockedThrough)
      if (result.error) setError(result.error)
      else setDate(newDate ?? '')
    })
  }

  return (
    <Section
      title="Locked period"
      description="A lock stops everyone from adding, changing or removing stock entries, costs and prices dated on or before the locked-through date."
    >
      <p className="text-slate-800">
        {lockedThrough === null
          ? <strong>Nothing is locked</strong>
          : <>Locked through <strong>{formatDateOnly(lockedThrough)}</strong></>}
      </p>

      <div className="flex flex-wrap items-end gap-3">
        <div className="w-44 space-y-1.5">
          <Label htmlFor="lock-date">Lock through</Label>
          <Input
            id="lock-date"
            type="date"
            value={date}
            max={todayInEastern()}
            onChange={(e) => { setDate(e.target.value); setError(null) }}
            disabled={isPending}
          />
        </div>
        <Button
          onClick={() => save(date)}
          disabled={isPending || !date || date === lockedThrough}
          className="bg-brand-navy text-white hover:bg-brand-navy/90"
        >
          {isPending ? 'Saving…' : 'Save Date'}
        </Button>
        {lockedThrough !== null && (
          <Button variant="outline" onClick={() => save(null)} disabled={isPending}>Clear Lock</Button>
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="space-y-2">
        <h4 className="font-semibold text-slate-700 text-sm">History</h4>
        {history.length === 0 ? (
          <p className="text-sm text-slate-500">The lock date has never been changed.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead>
                <tr className={HEAD_ROW_CLASS}>
                  <th className="px-4 py-3 font-semibold">Old date</th>
                  <th className="px-4 py-3 font-semibold">New date</th>
                  <th className="px-4 py-3 font-semibold">Changed by</th>
                  <th className="px-4 py-3 font-semibold">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-600">
                {history.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-2">{dateText(entry.old_date)}</td>
                    <td className="px-4 py-2">{dateText(entry.new_date)}</td>
                    <td className="px-4 py-2">{personName(entry.profiles)}</td>
                    <td className="px-4 py-2">{formatTimestamp(entry.changed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Section>
  )
}
