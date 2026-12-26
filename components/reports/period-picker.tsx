'use client'

// -----------------------------------------------------------------------------
// Period Picker
// -----------------------------------------------------------------------------
// The form that chooses the periods or dates of a report, its filters, its
// groups and its columns. Nothing is calculated
// or checked here. Run changes the page address, and the server then reads the
// address, checks it and builds the report.
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import ColumnPicker from '@/components/reports/column-picker'
import FilterPicker from '@/components/reports/filter-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { defaultColumns, orderForForm, SHOW_LABELS, type ColumnKey } from '@/lib/report-columns'
import { NO_FILTERS, type FilterOptions } from '@/lib/report-filters'
import { GROUPING_LABELS } from '@/lib/report-groups'
import {
  buildReportsHref,
  changeFiscal,
  defaultChoices,
  defaultPeriods,
  periodHeading,
  readPeriod,
  usesFiscal,
  VIEW_NAMES,
  type Comparison,
  type PeriodType,
  type ReportChoices,
  type ReportMode,
  type StartChoices,
} from '@/lib/report-periods'
import { MONTH_NAMES } from '@/lib/report-settings'
import { MAX_PERIODS } from '@/lib/reports'
import { cn } from '@/lib/utils'

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring'

const MODE_LABELS: Record<ReportMode, string> = {
  periods: 'Periods',
  dates: 'Balances on dates',
}
// Only the Inventory value view has balances on dates
const PERIODS_ONLY_LABELS = { periods: MODE_LABELS.periods }
const TYPE_LABELS: Record<PeriodType, string> = {
  day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter', year: 'Year', custom: 'Custom dates',
}
const COMPARE_LABELS: Record<Comparison, string> = {
  previous: 'Previous periods',
  earlier: 'Same period in earlier years',
  choose: 'Periods I choose',
}

const MONTHS = MONTH_NAMES.map((label, i) => ({ value: String(i + 1).padStart(2, '0'), label }))
const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'].map((value) => ({ value, label: value }))

type Props = {
  choices: ReportChoices // what the address says now
  savedId: string | null // the saved report that is open. It stays in the address after Run.
  today: string // 'YYYY-MM-DD' in Eastern time, from the server
  start: StartChoices // from the report settings, for Reset and for new quarters and years
  options: FilterOptions | null // what the filters offer; null if it could not be loaded
}

// The key rebuilds the form when the address changes, so after the Back button
// it always matches the report below it
export default function PeriodPicker(props: Props) {
  // Kept here, so an open section stays open after Run
  const [open, setOpen] = useState({ filters: false, columns: false })
  return (
    <PickerForm
      // Not the sorting: a click on a column heading must not undo what was
      // chosen in the form and not run yet
      key={buildReportsHref({ ...props.choices, sort: null })} {...props}
      open={open} onOpen={(sections) => setOpen((current) => ({ ...current, ...sections }))}
    />
  )
}

type OpenSections = { filters: boolean; columns: boolean }

function PickerForm({ choices, savedId, today, start, options, open, onOpen }: Props & {
  open: OpenSections
  onOpen: (sections: Partial<OpenSections>) => void
}) {
  const router = useRouter()
  // True while the server is building the report
  const [isPending, startTransition] = useTransition()
  // What is chosen in the form. Nothing happens until Run is pressed.
  const [draft, setDraft] = useState(choices)
  // The order of all columns in the form, also of those that are not chosen
  const [columnOrder, setColumnOrder] = useState<ColumnKey[]>(() => orderForForm(choices.view, choices.columns))

  // Update some choices and keep the others
  function change(fields: Partial<ReportChoices>) {
    setDraft((current) => ({ ...current, ...fields }))
  }

  // The periods themselves were changed. From then on, the form uses the first
  // month of the fiscal year from the settings. `edited` is the position of the
  // period that was typed; the others stay the same period under a new name.
  function changePeriods(periods: string[], edited: number | null) {
    const { type, fiscal } = draft
    if (!usesFiscal(type) || fiscal === start.fiscal) { change({ periods }); return }
    const renamed = changeFiscal(type, periods, fiscal, start.fiscal)
    change({ fiscal: start.fiscal, periods: renamed.map((text, i) => (i === edited ? periods[i] : text)) })
  }

  function goTo(href: string) {
    startTransition(() => {
      // Same address as now: ask the server again, so Run also works as a retry
      if (href === window.location.pathname + window.location.search) router.refresh()
      else router.push(href)
    })
  }

  // The address of what is chosen in the form. The sorting is not part of the
  // form, so it is the one of the report on the screen.
  const hrefOf = (chosen: ReportChoices) =>
    buildReportsHref({ ...chosen, sort: chosen.view === choices.view ? choices.sort : null }, savedId)

  const isChoosing = draft.compare === 'choose'
  const periodCount =
    draft.mode === 'dates' ? draft.dates.length : isChoosing ? draft.periods.length : Number(draft.count)

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        goTo(hrefOf(draft))
      }}
      className="rounded-xl border border-slate-200 bg-white p-4 space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField
          id="report-view" label="View" value={draft.view} labels={VIEW_NAMES}
          // The periods stay as they are, so the same ones can be seen both ways
          onChange={(view) => {
            // Each view has its own columns
            change({ view, columns: null, ...(view === 'value' ? {} : { mode: 'periods' }) })
            setColumnOrder(defaultColumns(view))
          }}
        />
        <SelectField
          id="report-mode" label="Mode" value={draft.mode}
          labels={draft.view === 'value' ? MODE_LABELS : PERIODS_ONLY_LABELS}
          onChange={(mode) => change({ mode })}
        />
        {draft.mode === 'periods' && (
          <>
            <SelectField
              id="report-type" label="Period type" value={draft.type} labels={TYPE_LABELS}
              // A month cannot be read as a quarter, so start again from the
              // current period of the new type
              onChange={(type) => {
                const fiscal = usesFiscal(type) ? start.fiscal : 1
                change({ type, fiscal, periods: defaultPeriods(type, draft.compare, today, fiscal) })
              }}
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
          onChange={changePeriods}
          renderInput={(value, onChange, label) => (
            <PeriodInput type={draft.type} fiscal={draft.fiscal} value={value} onChange={onChange} label={label} />
          )}
        />
      ) : (
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">Period</legend>
          <PeriodInput
            type={draft.type} fiscal={draft.fiscal} value={draft.periods[0] ?? ''} label="Period"
            onChange={(value) => changePeriods([value], 0)}
          />
        </fieldset>
      )}

      {/* Which months a quarter or year has, if it is not the calendar year */}
      {draft.mode === 'periods' && usesFiscal(draft.type) && (draft.fiscal !== 1 || start.fiscal !== 1) && (
        <p className="text-xs text-slate-500">
          {`Years start in ${MONTH_NAMES[draft.fiscal - 1]}.`}
          {draft.fiscal !== 1 && ' A fiscal year has the number of the year in which it ends.'}
          {draft.fiscal !== start.fiscal &&
            ` The report settings say ${MONTH_NAMES[start.fiscal - 1]}. The form uses that when you change the periods.`}
        </p>
      )}

      <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField
          id="report-show" label="Show" value={draft.show} labels={SHOW_LABELS}
          onChange={(show) => change({ show })}
        />
        {/* The COGS view has its own lines, so it has no groups and nothing to hide */}
        {draft.view !== 'cogs' && (
          <>
            <SelectField
              id="report-group" label="Group by" value={draft.group} labels={GROUPING_LABELS}
              onChange={(group) => change({ group })}
            />
            <label className="flex min-h-8 items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={draft.hideEmpty}
                     onChange={(e) => change({ hideEmpty: e.target.checked })} />
              Hide items with zero stock and no activity
            </label>
          </>
        )}
      </div>

      <FilterPicker
        filters={draft.filters} options={options} isPending={isPending}
        isOpen={open.filters} onOpenChange={(filters) => onOpen({ filters })}
        onChange={(filters) => change({ filters })}
        // Keeps everything else, and shows the report without filters right away
        onClear={() => {
          const cleared = { ...draft, filters: NO_FILTERS }
          setDraft(cleared)
          goTo(hrefOf(cleared))
        }}
      />

      <ColumnPicker
        view={draft.view} show={draft.show} periodCount={periodCount}
        order={columnOrder} chosen={draft.columns}
        isOpen={open.columns} onOpenChange={(columns) => onOpen({ columns })}
        onChange={(order, columns) => {
          setColumnOrder(order)
          change({ columns })
        }}
      />

      <div className="flex gap-2">
        <Button type="submit" disabled={isPending}>{isPending ? 'Running…' : 'Run'}</Button>
        <Button
          type="button" variant="outline" disabled={isPending}
          onClick={() => {
            // Reset the form as well, in case something was changed but not run
            setDraft(defaultChoices(today, start))
            setColumnOrder(defaultColumns('value'))
            // Not plain /reports, because that opens the default saved report
            goTo('/reports?view=value')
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
  // `edited` is the position of a value that was typed, or null if one was added
  // or removed
  onChange: (values: string[], edited: number | null) => void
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
            (newValue) => onChange(values.map((old, j) => (j === i ? newValue : old)), i),
            `${title.slice(0, -1)} ${i + 1}`
          )}
          <Button
            type="button" variant="ghost" size="sm" disabled={values.length === 1}
            aria-label={`Remove ${noun} ${i + 1}`}
            onClick={() => onChange(values.filter((_, j) => j !== i), null)}
          >
            Remove
          </Button>
        </div>
      ))}
      <Button
        type="button" variant="outline" size="sm" disabled={values.length >= MAX_PERIODS}
        onClick={() => onChange([...values, ''], null)}
      >
        {`Add ${noun}`}
      </Button>
    </fieldset>
  )
}

// Picks one period. The value is written the way the page address holds it.
// Month and quarter use a list and a year, because not every browser has a
// month picker.
function PeriodInput({ type, fiscal, value, onChange, label }: {
  type: PeriodType
  fiscal: number // the first month of the fiscal year
  value: string
  onChange: (value: string) => void
  label: string
}) {
  // With a fiscal year, the number alone does not say which months it has
  const { period } = usesFiscal(type) && fiscal !== 1 ? readPeriod(type, value, fiscal) : { period: null }
  const dates = period && (
    <span className="text-xs text-slate-500">{periodHeading(type, period, fiscal).dates}</span>
  )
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
      return (
        <span className="flex items-center gap-2">
          <YearInput label={`${label}, year`} value={value} onChange={onChange} />
          {dates}
        </span>
      )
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
          {dates}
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
