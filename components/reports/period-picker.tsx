'use client'

// -----------------------------------------------------------------------------
// Period Picker
// -----------------------------------------------------------------------------
// The form that chooses the periods or dates of a report. Nothing is calculated
// or checked here. Run changes the page address, and the server then reads the
// address, checks it and builds the report.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  buildReportsHref,
  defaultChoices,
  defaultPeriods,
  type Comparison,
  type PeriodType,
  type ReportChoices,
  type ReportMode,
  type ReportView,
} from '@/lib/report-periods'
import { MAX_PERIODS } from '@/lib/reports'
import { cn } from '@/lib/utils'

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring'

const VIEW_LABELS: Record<ReportView, string> = {
  value: 'Inventory value',
  movement: 'Movement',
}
const MODE_LABELS: Record<ReportMode, string> = {
  periods: 'Periods',
  dates: 'Balances on dates',
}
// The Movement view has no balances on dates
const MOVEMENT_MODE_LABELS = { periods: MODE_LABELS.periods }
const TYPE_LABELS: Record<PeriodType, string> = {
  day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter', year: 'Year', custom: 'Custom dates',
}
const COMPARE_LABELS: Record<Comparison, string> = {
  previous: 'Previous periods',
  earlier: 'Same period in earlier years',
  choose: 'Periods I choose',
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
].map((label, i) => ({ value: String(i + 1).padStart(2, '0'), label }))
const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'].map((value) => ({ value, label: value }))

type Props = {
  choices: ReportChoices // what the address says now
  today: string // 'YYYY-MM-DD' in Eastern time, from the server
}

// The key rebuilds the form when the address changes, so after the Back button
// it always matches the report below it
export default function PeriodPicker(props: Props) {
  return <PickerForm key={buildReportsHref(props.choices)} {...props} />
}

function PickerForm({ choices, today }: Props) {
  const router = useRouter()
  // True while the server is building the report
  const [isPending, startTransition] = useTransition()
  // What is chosen in the form. Nothing happens until Run is pressed.
  const [draft, setDraft] = useState(choices)

  // Update some choices and keep the others
  function change(fields: Partial<ReportChoices>) {
    setDraft((current) => ({ ...current, ...fields }))
  }

  function goTo(href: string) {
    startTransition(() => {
      // Same address as now: ask the server again, so Run also works as a retry
      if (href === window.location.pathname + window.location.search) router.refresh()
      else router.push(href)
    })
  }

  const isChoosing = draft.compare === 'choose'

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        goTo(buildReportsHref(draft))
      }}
      className="rounded-xl border border-slate-200 bg-white p-4 space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField
          id="report-view" label="View" value={draft.view} labels={VIEW_LABELS}
          // The periods stay as they are, so the same ones can be seen both ways
          onChange={(view) => change(view === 'movement' ? { view, mode: 'periods' } : { view })}
        />
        <SelectField
          id="report-mode" label="Mode" value={draft.mode}
          labels={draft.view === 'movement' ? MOVEMENT_MODE_LABELS : MODE_LABELS}
          onChange={(mode) => change({ mode })}
        />
        {draft.mode === 'periods' && (
          <>
            <SelectField
              id="report-type" label="Period type" value={draft.type} labels={TYPE_LABELS}
              // A month cannot be read as a quarter, so start again from the
              // current period of the new type
              onChange={(type) => change({ type, periods: defaultPeriods(type, draft.compare, today) })}
            />
            <SelectField
              id="report-compare" label="Compare with" value={draft.compare} labels={COMPARE_LABELS}
              // Only "Periods I choose" can hold more than one period
              onChange={(compare) => change({
                compare,
                periods: compare === 'choose' ? draft.periods : draft.periods.slice(0, 1),
              })}
            />
            {!isChoosing && (
              <div className="space-y-1.5">
                <Label htmlFor="report-count">{`Number of periods (1 to ${MAX_PERIODS})`}</Label>
                <Input
                  id="report-count" inputMode="numeric" value={draft.count}
                  onChange={(e) => change({ count: e.target.value })}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* The periods or dates themselves */}
      {draft.mode === 'dates' ? (
        <ValueList
          title="Dates" noun="date" values={draft.dates}
          onChange={(dates) => change({ dates })}
          renderInput={(value, onChange, label) => (
            <Input type="date" max={today} aria-label={label} value={value}
                   onChange={(e) => onChange(e.target.value)} className="w-40" />
          )}
        />
      ) : isChoosing ? (
        <ValueList
          title="Periods" noun="period" values={draft.periods}
          onChange={(periods) => change({ periods })}
          renderInput={(value, onChange, label) => (
            <PeriodInput type={draft.type} value={value} onChange={onChange} label={label} />
          )}
        />
      ) : (
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">Period</legend>
          <PeriodInput
            type={draft.type} value={draft.periods[0] ?? ''} label="Period"
            onChange={(value) => change({ periods: [value] })}
          />
        </fieldset>
      )}

      <div className="flex gap-2">
        <Button type="submit" disabled={isPending}>{isPending ? 'Running…' : 'Run'}</Button>
        <Button
          type="button" variant="outline" disabled={isPending}
          onClick={() => {
            // Reset the form as well, in case something was changed but not run
            setDraft(defaultChoices(today))
            goTo('/reports')
          }}
        >
          Reset
        </Button>
      </div>
    </form>
  )
}

// ---- Form pieces -------------------------------------------------------------

// A labeled list to pick one option from
function SelectField<T extends string>({ id, label, value, labels, onChange }: {
  id: string
  label: string
  value: T
  labels: Partial<Record<T, string>> // only the options to offer
  onChange: (value: T) => void
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} value={value} className={SELECT_CLASS}
              onChange={(e) => onChange(e.target.value as T)}>
        {(Object.keys(labels) as T[]).map((option) => (
          <option key={option} value={option}>{labels[option]}</option>
        ))}
      </select>
    </div>
  )
}

// A list of 1 to 12 periods or dates, with buttons to add and remove them
function ValueList({ title, noun, values, onChange, renderInput }: {
  title: string
  noun: string
  values: string[]
  onChange: (values: string[]) => void
  renderInput: (value: string, onChange: (value: string) => void, label: string) => React.ReactNode
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{title}</legend>
      {values.map((value, i) => (
        // The position is the key: two rows may hold the same value while typing
        <div key={i} className="flex flex-wrap items-center gap-2">
          <span className="w-5 text-right text-xs text-slate-400">{i + 1}</span>
          {renderInput(
            value,
            (newValue) => onChange(values.map((old, j) => (j === i ? newValue : old))),
            `${title.slice(0, -1)} ${i + 1}`
          )}
          <Button
            type="button" variant="ghost" size="sm" disabled={values.length === 1}
            aria-label={`Remove ${noun} ${i + 1}`}
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            Remove
          </Button>
        </div>
      ))}
      <Button
        type="button" variant="outline" size="sm" disabled={values.length >= MAX_PERIODS}
        onClick={() => onChange([...values, ''])}
      >
        {`Add ${noun}`}
      </Button>
    </fieldset>
  )
}

// Picks one period. The value is written the way the page address holds it.
// Month and quarter use a list and a year, because not every browser has a
// month picker.
function PeriodInput({ type, value, onChange, label }: {
  type: PeriodType
  value: string
  onChange: (value: string) => void
  label: string
}) {
  switch (type) {
    case 'day':
    case 'week':
      return (
        <span className="flex flex-wrap items-center gap-2">
          <Input type="date" aria-label={label} value={value} className="w-40"
                 onChange={(e) => onChange(e.target.value)} />
          {type === 'week' && (
            <span className="text-xs text-slate-500">Any day in the week. Weeks start on Sunday.</span>
          )}
        </span>
      )
    case 'year':
      return <YearInput label={`${label}, year`} value={value} onChange={onChange} />
    case 'month':
    case 'quarter': {
      const options = type === 'month' ? MONTHS : QUARTERS
      const [year, part = ''] = value.split('-')
      return (
        <span className="flex items-center gap-2">
          <select
            aria-label={`${label}, ${type}`} value={options.some((o) => o.value === part) ? part : ''}
            className={cn(SELECT_CLASS, 'w-40')}
            onChange={(e) => onChange(`${year}-${e.target.value}`)}
          >
            <option value="">{`Choose a ${type}`}</option>
            {options.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <YearInput label={`${label}, year`} value={year}
                     onChange={(newYear) => onChange(`${newYear}-${part}`)} />
        </span>
      )
    }
    case 'custom': {
      const [start, end = ''] = value.split('..')
      return (
        <span className="flex flex-wrap items-center gap-2">
          <Input type="date" aria-label={`${label}, start date`} value={start} className="w-40"
                 onChange={(e) => onChange(`${e.target.value}..${end}`)} />
          <span className="text-sm text-slate-500">to</span>
          <Input type="date" aria-label={`${label}, end date`} value={end} className="w-40"
                 onChange={(e) => onChange(`${start}..${e.target.value}`)} />
        </span>
      )
    }
  }
}

function YearInput({ label, value, onChange }: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Input inputMode="numeric" maxLength={4} placeholder="Year" aria-label={label} value={value}
           // Digits only: a dash would be read as the start of the month
           onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} className="w-20" />
  )
}
