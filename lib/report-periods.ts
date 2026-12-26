// -----------------------------------------------------------------------------
// Report Periods
// -----------------------------------------------------------------------------
// Turns the raw values in the page address (?type=month&period=2026-12&...) into
// the periods or dates of a report, and gives each period its name.
//
// Anyone can type anything into the address bar, so nothing in it is trusted. A
// value that is missing gets its default. A value that is there but wrong gives
// an error message, and the page must then show no numbers.
//
// The address holds:
//   view      value (default), movement or cogs
//   mode      periods (default) or dates. Only the value view has dates.
//   type      day, week, month (default), quarter, year or custom
//   compare   previous (default), earlier or choose
//   count     1 to 12, default 2. Not used with "choose".
//   period    the chosen period. Repeated for each one with "choose".
//             2026-12-24 for a day, or for the week that contains that day
//             2026-12, 2026-Q4 or 2026 for a month, quarter or year
//             2026-12-01..2026-12-24 for custom dates
//   date      only with mode=dates. Repeated for each date.
//   fiscal    1 to 12, only for quarters and years: the first month of the
//             fiscal year. Left out for January, so an address without it always
//             means January, whatever the settings say. With another month, 2027
//             is the fiscal year that ends in 2027.
//
// The filters. Without them, the report has all items (see lib/report-filters.ts):
//   line      the id of a product line, or "none". Repeated for each one.
//   kit       the id of a kit type. Repeated for each one.
//   source    a source as text. Empty means "No source". Repeated for each one.
//   item      the id of an item. Repeated for each one.
//   status    all (default), active or inactive
//   empty     the name of a list filter above in which nothing is selected. It
//             always gives an error message.
// The table. Without them, it has every column and is sorted by SKU:
//   show      both (default), units or dollars
//   column    a column of the view (see lib/report-columns.ts). Repeated for each
//             one, in order. "none" always gives an error message.
//   sort      a column and a direction (see lib/report-sort.ts)
// Not for the COGS view:
//   group     item (default), line or source
//   hide      yes or no (default): hide items with zero stock and no activity
// The saved report that was opened. It only gives the report its name, and this
// file does not check it (see lib/saved-reports.ts):
//   saved     the id of a saved report
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { formatDateOnly, validateCalendarDate } from './dates'
import {
  chosenColumns,
  isColumn,
  shownColumns,
  SHOWS,
  type ColumnKey,
  type Show,
} from './report-columns'
import {
  FILTER_NAMES,
  LIST_FILTERS,
  NO_FILTERS,
  sourceKey,
  STATUSES,
  type ListFilter,
  type ReportFilters,
} from './report-filters'
import { GROUPINGS, type Grouping } from './report-groups'
import { parseSort, periodId, sortText, usableSort, type Sort } from './report-sort'
import { MAX_PERIODS, type Period } from './reports'

export const REPORT_VIEWS = ['value', 'movement', 'cogs'] as const
export const REPORT_MODES = ['periods', 'dates'] as const
export const PERIOD_TYPES = ['day', 'week', 'month', 'quarter', 'year', 'custom'] as const
export const COMPARISONS = ['previous', 'earlier', 'choose'] as const

export type ReportView = (typeof REPORT_VIEWS)[number]
// How each view is called in the form and in messages
export const VIEW_NAMES: Record<ReportView, string> = {
  value: 'Inventory value',
  movement: 'Movement',
  cogs: 'COGS by report line',
}
export type ReportMode = (typeof REPORT_MODES)[number]
export type PeriodType = (typeof PERIOD_TYPES)[number]
export type Comparison = (typeof COMPARISONS)[number]

// What the form shows. Count, periods and dates stay text, exactly as in the
// address, so the form can still show a value that was refused.
export type ReportChoices = {
  view: ReportView
  mode: ReportMode
  type: PeriodType
  compare: Comparison
  count: string
  periods: string[]
  dates: string[]
  fiscal: number // the first month of the fiscal year. Always 1 if the type does not use it.
  filters: ReportFilters
  group: Grouping // not used by the COGS view
  hideEmpty: boolean // not used by the COGS view
  show: Show
  columns: ColumnKey[] | null // in order; null for the default columns of the view
  sort: Sort | null // null for the default order, by SKU
}

// What Next.js hands a page: a repeated value (?date=a&date=b) arrives as a list
export type RawSearchParams = Record<string, string | string[] | undefined>

// Nothing in this app is older. This catches typing mistakes such as "0206".
export const EARLIEST_DATE = '2000-01-01'

// ---- Date math ---------------------------------------------------------------
// All of it is done in UTC, so no time zone can shift a day.

function toDate(date: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

function toText(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  const result = toDate(date)
  result.setUTCDate(result.getUTCDate() + days)
  return toText(result)
}

// The number of days in a period, counting both its first and last day
function countDays({ start, end }: Period): number {
  return Math.round((toDate(end).getTime() - toDate(start).getTime()) / 86_400_000) + 1
}

// The same day in an earlier year. February 29 becomes February 28 in a year
// that has no February 29.
function yearsBefore(date: string, years: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const lastDayOfMonth = new Date(Date.UTC(year - years, month, 0)).getUTCDate()
  return toText(new Date(Date.UTC(year - years, month - 1, Math.min(day, lastDayOfMonth))))
}

// Whole months: `length` months, starting `offset` months from the month of `date`
export function wholeMonths(date: string, offset: number, length: number): Period {
  const [year, month] = date.split('-').map(Number)
  return {
    start: toText(new Date(Date.UTC(year, month - 1 + offset, 1))),
    // Day 0 of a month is the last day of the month before it
    end: toText(new Date(Date.UTC(year, month - 1 + offset + length, 0))),
  }
}

// The Sunday-to-Saturday week that contains a date
function weekOf(date: string): Period {
  const start = addDays(date, -toDate(date).getUTCDay()) // getUTCDay: Sunday is 0
  return { start, end: addDays(start, 6) }
}

export const MONTHS_IN = { month: 1, quarter: 3, year: 12 } as const

// Only quarters and years depend on the first month of the fiscal year
export const usesFiscal = (type: PeriodType) => type === 'quarter' || type === 'year'

// How many months a date is after the start of its fiscal year (0 to 11)
const monthsIntoYear = (date: string, fiscal: number) => (Number(date.slice(5, 7)) - fiscal + 12) % 12

// The day, week, month, quarter or year that contains a date. `fiscal` is the
// first month of the fiscal year; January gives calendar quarters and years.
export function periodContaining(type: Exclude<PeriodType, 'custom'>, date: string, fiscal = 1): Period {
  switch (type) {
    case 'day': return { start: date, end: date }
    case 'week': return weekOf(date)
    case 'month': return wholeMonths(date, 0, 1)
    // Go back to the first month of the quarter
    case 'quarter': return wholeMonths(date, -(monthsIntoYear(date, fiscal) % 3), 3)
    case 'year': return wholeMonths(date, -monthsIntoYear(date, fiscal), 12)
  }
}

// ---- Building the periods to compare -----------------------------------------

// The chosen period followed by the ones to compare it with, newest first
export function buildPeriods(
  type: PeriodType,
  chosen: Period,
  compare: 'previous' | 'earlier',
  count: number
): Period[] {
  // The period that is `steps` before the chosen one (0 = the chosen one)
  function stepBack(steps: number): Period {
    if (steps === 0) return chosen

    if (type === 'month' || type === 'quarter' || type === 'year') {
      const length = MONTHS_IN[type]
      return wholeMonths(chosen.start, -steps * (compare === 'previous' ? length : 12), length)
    }

    // Days, weeks and custom dates: the same number of days directly before
    if (compare === 'previous') {
      const days = steps * countDays(chosen)
      return { start: addDays(chosen.start, -days), end: addDays(chosen.end, -days) }
    }

    // The same dates in an earlier year fall on other weekdays, so a week
    // becomes the Sunday-to-Saturday week closest to them. That is the week that
    // contains the third day after the same start date.
    if (type === 'week') return weekOf(addDays(yearsBefore(chosen.start, steps), 3))

    return { start: yearsBefore(chosen.start, steps), end: yearsBefore(chosen.end, steps) }
  }
  return Array.from({ length: count }, (_, steps) => stepBack(steps))
}

// ---- Periods as text in the address ------------------------------------------

// The number of a fiscal year is that of the calendar year in which it ends
const fiscalYearOf = (date: string, fiscal: number) => periodContaining('year', date, fiscal).end.slice(0, 4)

// Write a period the way the address holds it
export function periodText(type: PeriodType, { start, end }: Period, fiscal = 1): string {
  switch (type) {
    case 'day':
    case 'week': return start
    case 'month': return start.slice(0, 7)
    case 'quarter': return `${fiscalYearOf(start, fiscal)}-Q${Math.floor(monthsIntoYear(start, fiscal) / 3) + 1}`
    case 'year': return fiscalYearOf(start, fiscal)
    case 'custom': return `${start}..${end}`
  }
}

type PeriodResult = { period: Period; error: null } | { period: null; error: string }

// Read one period from the address
export function readPeriod(type: PeriodType, text: string, fiscal = 1): PeriodResult {
  const refuse = (error: string): PeriodResult => ({ period: null, error })
  const accept = (period: Period): PeriodResult => ({ period, error: null })
  // Fiscal year 2027 starts in 2027 only if it starts in January
  const inFiscalYear = (year: string, months: number, length: number) =>
    accept(wholeMonths(`${year}-01-01`, (fiscal === 1 ? 0 : fiscal - 1 - 12) + months, length))

  switch (type) {
    case 'day':
    case 'week': {
      const { date, error } = validateCalendarDate(text)
      return error !== null ? refuse(error) : accept(periodContaining(type, date))
    }
    case 'month':
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return refuse('Choose a month and a 4-digit year.')
      return accept(periodContaining('month', `${text}-01`))
    case 'quarter': {
      const match = text.match(/^(\d{4})-Q([1-4])$/)
      if (!match) return refuse('Choose a quarter and a 4-digit year.')
      return inFiscalYear(match[1], (Number(match[2]) - 1) * 3, 3)
    }
    case 'year':
      if (!/^\d{4}$/.test(text)) return refuse('Enter a 4-digit year.')
      return inFiscalYear(text, 0, 12)
    case 'custom': {
      const [startText, endText = '', ...rest] = text.split('..')
      if (rest.length > 0) return refuse('Choose one start date and one end date.')
      const start = validateCalendarDate(startText)
      if (start.error !== null) return refuse(`Start date: ${start.error}`)
      const end = validateCalendarDate(endText)
      if (end.error !== null) return refuse(`End date: ${end.error}`)
      if (start.date > end.date) return refuse('The start date must be on or before the end date.')
      return accept({ start: start.date, end: end.date })
    }
  }
}

// Write periods for another first month of the fiscal year. Each one becomes the
// period that contains its first day. A text that is not a period stays as it is.
export function changeFiscal(type: PeriodType, texts: string[], from: number, to: number): string[] {
  if (from === to || type === 'custom' || !usesFiscal(type)) return texts
  return texts.map((text) => {
    const { period } = readPeriod(type, text, from)
    return period ? periodText(type, periodContaining(type, period.start, to), to) : text
  })
}

// ---- Defaults ----------------------------------------------------------------

// What a report without any choices of periods starts with. The admin can set it
// in the report settings.
export type StartChoices = { type: PeriodType; compare: Comparison; count: number; fiscal: number }

// This month and the previous month. Addresses that leave something out mean
// this, whatever the settings say.
export const BUILT_IN_START: StartChoices = { type: 'month', compare: 'previous', count: 2, fiscal: 1 }

// The periods to start from: the current one, plus the one before it when the
// admin chooses each period. Custom dates start as this month up to today.
export function defaultPeriods(type: PeriodType, compare: Comparison, today: string, fiscal = 1): string[] {
  const current =
    type === 'custom'
      ? { start: wholeMonths(today, 0, 1).start, end: today }
      : periodContaining(type, today, fiscal)
  return buildPeriods(type, current, 'previous', compare === 'choose' ? 2 : 1)
    .map((period) => periodText(type, period, fiscal))
}

// Inventory value for the current period and those to compare it with
export function defaultChoices(today: string, start: StartChoices = BUILT_IN_START): ReportChoices {
  const { type, compare, count } = start
  const fiscal = usesFiscal(type) ? start.fiscal : 1
  return {
    view: 'value',
    mode: 'periods',
    type,
    compare,
    count: String(count),
    periods: defaultPeriods(type, compare, today, fiscal),
    dates: [today, wholeMonths(today, -1, 1).end], // today and the end of last month
    fiscal,
    filters: NO_FILTERS,
    group: 'item',
    hideEmpty: false,
    show: 'both',
    columns: null,
    sort: null,
  }
}

// ---- Reading and writing the address -----------------------------------------

// How each address value is called in messages
const VALUE_NAMES = {
  view: 'view',
  mode: 'mode',
  type: 'period type',
  compare: 'comparison',
  count: 'number of periods',
  period: 'period',
  date: 'date',
  fiscal: 'first month of the fiscal year',
  line: 'product line filter',
  kit: 'kit type filter',
  source: 'source filter',
  item: 'item filter',
  status: 'status filter',
  empty: 'filter with nothing selected',
  group: 'grouping',
  hide: 'setting to hide empty items',
  show: 'choice of units or dollars',
  column: 'column',
  sort: 'sorting',
} as const
type Key = keyof typeof VALUE_NAMES

// The address values that a set of choices uses
function keysFor({ view, mode, type, compare }: Pick<ReportChoices, 'view' | 'mode' | 'type' | 'compare'>): Key[] {
  const filters: Key[] = [...LIST_FILTERS, 'status', 'empty']
  const table: Key[] = ['show', 'column', 'sort']
  const rest: Key[] = [...filters, ...(view === 'cogs' ? [] : ['group', 'hide'] as const), ...table]
  if (mode === 'dates') return ['view', 'mode', 'date', ...rest]
  const period: Key[] = usesFiscal(type) ? ['period', 'fiscal'] : ['period']
  if (compare === 'choose') return ['view', 'mode', 'type', 'compare', ...period, ...rest]
  return ['view', 'mode', 'type', 'compare', 'count', ...period, ...rest]
}

// Any of these says something about the periods. The others then keep the meaning
// they have always had, and the start from the settings is not used.
const PERIOD_KEYS = ['mode', 'type', 'compare', 'count', 'period', 'date', 'fiscal'] as const satisfies readonly Key[]

const NO_COLUMNS = 'Choose at least one column.'

// Read the address. `periods` and `dates` are ready for lib/reports.ts, oldest
// first, and only the one that matches the mode is filled. Both are empty when
// there are errors. `start` is only used if the address says nothing about periods.
export function parseReportSearch(params: RawSearchParams, today: string, start: StartChoices = BUILT_IN_START): {
  choices: ReportChoices
  periods: Period[]
  dates: string[]
  errors: string[]
} {
  const saysPeriods = PERIOD_KEYS.some((key) => params[key] !== undefined)
  const choices = defaultChoices(today, saysPeriods ? BUILT_IN_START : start)
  const errors: string[] = []
  const result = (periods: Period[], dates: string[]) =>
    errors.length > 0
      ? { choices, periods: [], dates: [], errors }
      : { choices, periods, dates, errors }

  // The end, once the periods or dates are known: is there a column left to show,
  // and is the sorted one among them?
  function finish(periods: Period[], dates: string[]) {
    if (errors.length > 0) return result([], [])
    const ids = choices.mode === 'dates' ? dates : periods.map(periodId)
    const columns = shownColumns(choices.view, choices.columns, choices.show, ids.length)
    if (columns.length === 0) errors.push(NO_COLUMNS)
    choices.sort = usableSort(choices.view, choices.sort, columns, ids)
    return result(periods, dates)
  }

  // Every value given for a key, or null if it is not in the address at all
  function readAll(key: Key): string[] | null {
    const value = params[key]
    if (value === undefined) return null
    return (Array.isArray(value) ? value : [value]).map((text) => text.trim())
  }

  // One value from a fixed list. Two values contradict each other, so they are
  // refused instead of picking one of them.
  function readOption<T extends string>(key: Key, options: readonly T[], fallback: T): T {
    const values = readAll(key)
    if (values === null) return fallback
    const option = options.find((o) => o === values[0])
    if (values.length > 1) errors.push(`The page address has more than one ${VALUE_NAMES[key]}.`)
    else if (option === undefined) errors.push(`The page address has an unknown ${VALUE_NAMES[key]}.`)
    return option ?? fallback
  }

  choices.view = readOption('view', REPORT_VIEWS, choices.view)
  choices.mode = readOption('mode', REPORT_MODES, choices.mode)
  choices.type = readOption('type', PERIOD_TYPES, choices.type)
  choices.compare = readOption('compare', COMPARISONS, choices.compare)
  const fiscals = readAll('fiscal')
  if (fiscals !== null && usesFiscal(choices.type)) {
    if (fiscals.length > 1) errors.push(`The page address has more than one ${VALUE_NAMES.fiscal}.`)
    else if (!/^([1-9]|1[0-2])$/.test(fiscals[0])) errors.push(`The page address has an unknown ${VALUE_NAMES.fiscal}.`)
    else choices.fiscal = Number(fiscals[0])
  }
  choices.periods = defaultPeriods(choices.type, choices.compare, today, choices.fiscal)

  // The chosen values of each filter. Whether they exist is checked later, in
  // lib/report-filters.ts, because that needs the data.
  function readFilters(): ReportFilters {
    const filters = { ...NO_FILTERS, status: readOption('status', STATUSES, 'all') }
    for (const key of LIST_FILTERS) {
      const values = readAll(key)
      filters[key] = values
      const different = new Set(values?.map((value) => (key === 'source' ? sourceKey(value) : value)))
      if (values !== null && different.size < values.length) {
        errors.push(`The page address has the same ${FILTER_NAMES[key].one} more than once.`)
      }
    }
    const empty = readAll('empty') ?? []
    if (new Set(empty).size < empty.length) {
      errors.push(`The page address has the same ${VALUE_NAMES.empty} more than once.`)
      return filters
    }
    for (const name of empty) {
      const key = LIST_FILTERS.find((filter): filter is ListFilter => filter === name)
      if (key === undefined) {
        errors.push(`The page address has an unknown ${VALUE_NAMES.empty}.`)
        continue
      }
      if (filters[key] !== null) errors.push(`The page address has a choice for ${FILTER_NAMES[key].one}, and also says that nothing is selected.`)
      else errors.push(`Choose at least one ${FILTER_NAMES[key].one}.`)
      filters[key] = filters[key] ?? []
    }
    return filters
  }

  // The other views show what happened during a period, so they have nothing for
  // a single date. The form goes back to periods, and keeps the dates for the
  // Inventory value view.
  if (choices.view !== 'value' && choices.mode === 'dates') {
    errors.push(`The ${VIEW_NAMES[choices.view]} view works with periods only. For balances on dates, choose the ${VIEW_NAMES.value} view.`)
    choices.mode = 'periods'
    choices.dates = readAll('date') ?? choices.dates
  }

  // Problems so far mean that the rest cannot be understood. The filters are read
  // first, so the form still shows them, but a problem in them does not stop here.
  const isUnclear = errors.length > 0
  choices.group = readOption('group', GROUPINGS, choices.group)
  choices.hideEmpty = readOption('hide', ['yes', 'no'], 'no') === 'yes'
  choices.filters = readFilters()
  choices.show = readOption('show', SHOWS, choices.show)
  if (isUnclear) return result([], [])
  // These depend on the view
  choices.columns = readColumns()
  choices.sort = readSort()

  function readColumns(): ColumnKey[] | null {
    const values = readAll('column')
    if (values === null) return null
    if (values.length === 1 && values[0] === 'none') return []
    const known = values.filter((value): value is ColumnKey => isColumn(choices.view, value))
    if (known.length < values.length) errors.push(`The page address has an unknown ${VALUE_NAMES.column}.`)
    if (new Set(known).size < known.length) errors.push(`The page address has the same ${VALUE_NAMES.column} more than once.`)
    return chosenColumns(choices.view, Array.from(new Set(known)))
  }

  function readSort(): Sort | null {
    const values = readAll('sort')
    if (values === null) return null
    const sort = parseSort(choices.view, values[0] ?? '')
    if (values.length > 1) errors.push(`The page address has more than one ${VALUE_NAMES.sort}.`)
    else if (sort === null) errors.push(`The page address has an unknown ${VALUE_NAMES.sort}.`)
    return sort
  }

  // A value that these choices do not use would otherwise be ignored silently
  const used = keysFor(choices)
  for (const key of Object.keys(VALUE_NAMES) as Key[]) {
    if (params[key] !== undefined && !used.includes(key)) {
      errors.push(`The page address has a ${VALUE_NAMES[key]}, which these choices do not use.`)
    }
  }

  // ---- Balances on dates ----
  if (choices.mode === 'dates') {
    choices.dates = readAll('date') ?? choices.dates
    if (choices.dates.length > MAX_PERIODS) errors.push(`Choose from 1 to ${MAX_PERIODS} dates.`)

    const seen = new Set<string>()
    choices.dates.forEach((text, i) => {
      const { date, error } = validateCalendarDate(text)
      if (error !== null) errors.push(`Date ${i + 1}: ${error}`)
      else if (date > today) errors.push(`Date ${i + 1}: ${formatDateOnly(date)} is in the future.`)
      else if (date < EARLIEST_DATE) errors.push(`Date ${i + 1}: ${tooEarly()}`)
      else if (seen.has(date)) errors.push(`Date ${i + 1}: ${formatDateOnly(date)} is chosen more than once.`)
      else seen.add(date)
    })
    return finish([], Array.from(seen).sort())
  }

  // ---- Periods ----
  choices.periods = readAll('period') ?? choices.periods

  let count = choices.periods.length
  if (choices.compare === 'choose') {
    if (count > MAX_PERIODS) errors.push(`Choose from 1 to ${MAX_PERIODS} periods.`)
  } else {
    if (count > 1) errors.push('The page address has more than one period. Choose one period to compare.')
    const counts = readAll('count') ?? [choices.count]
    choices.count = counts[0] ?? ''
    count = Number(choices.count)
    if (counts.length > 1) {
      errors.push('The page address has more than one number of periods.')
    } else if (!/^\d+$/.test(choices.count) || count < 1 || count > MAX_PERIODS) {
      errors.push(`The number of periods must be a whole number from 1 to ${MAX_PERIODS}.`)
    }
  }

  // A period that has not ended stops at today, so compare periods that way
  const lastDay = (period: Period) => (period.end > today ? today : period.end)

  const chosen: Period[] = []
  const seen = new Set<string>()
  choices.periods.forEach((text, i) => {
    const label = choices.compare === 'choose' ? `Period ${i + 1}` : 'Period'
    const { period, error } = readPeriod(choices.type, text, choices.fiscal)
    if (error !== null) {
      errors.push(`${label}: ${error}`)
      return
    }
    if (period.start < EARLIEST_DATE) {
      errors.push(`${label}: ${tooEarly()}`)
      return
    }
    const { name } = periodHeading(choices.type, period, choices.fiscal)
    const id = `${period.start} ${lastDay(period)}`
    if (period.start > today) errors.push(`${label}: ${name} is in the future.`)
    else if (seen.has(id)) errors.push(`${label}: ${name} is chosen more than once.`)
    seen.add(id)
    chosen.push(period)
  })
  if (errors.length > 0) return result([], [])

  const periods =
    choices.compare === 'choose'
      ? chosen
      : buildPeriods(choices.type, chosen[0], choices.compare, count)
  if (periods.some((period) => period.start < EARLIEST_DATE)) {
    errors.push(`These periods go back too far. ${tooEarly()}`)
  }

  // Oldest first. Values are those at the end of a period, so the end decides.
  const sortKey = (period: Period) => `${lastDay(period)} ${period.start}`
  return finish(periods.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1)), [])
}

function tooEarly(): string {
  return `The earliest date is ${formatDateOnly(EARLIEST_DATE)}.`
}

// Build the page address for a set of choices. Every choice is written out, also
// when it is the default, so a bookmark still means the same next month. Only
// filters, grouping, hiding, columns and sorting are left out when they are not used.
// `savedId` is the saved report that is open, if there is one.
export function buildReportsHref(choices: ReportChoices, savedId: string | null = null): string {
  const params = choicesToQuery(choices)
  if (savedId !== null) params.set('saved', savedId)
  return `/reports?${params.toString()}`
}

// The address that downloads the same report as a file
export function buildExportHref(
  choices: ReportChoices, format: 'xlsx' | 'csv', savedId: string | null = null
): string {
  const params = choicesToQuery(choices)
  if (savedId !== null) params.set('saved', savedId)
  params.set('format', format)
  return `/reports/export?${params.toString()}`
}

// The address of the same report for printing
export function buildPrintHref(choices: ReportChoices, savedId: string | null = null): string {
  return buildReportsHref(choices, savedId).replace('/reports?', '/reports/print?')
}

// The part of an address behind the question mark, in the shape that Next.js
// gives a page: a repeated value is a list
export function toRawParams(search: URLSearchParams): RawSearchParams {
  const params: RawSearchParams = {}
  for (const key of Array.from(search.keys())) {
    const values = search.getAll(key)
    params[key] = values.length > 1 ? values : values[0]
  }
  return params
}

// Does the address hold any choice of a report?
export function hasReportChoices(params: RawSearchParams): boolean {
  return Object.keys(VALUE_NAMES).some((key) => params[key] !== undefined)
}

export function choicesToQuery(choices: ReportChoices): URLSearchParams {
  const params = new URLSearchParams()
  const { filters } = choices
  const values: Record<Key, string[]> = {
    view: [choices.view],
    mode: [choices.mode],
    type: [choices.type],
    compare: [choices.compare],
    count: [choices.count],
    period: choices.periods,
    date: choices.dates,
    fiscal: choices.fiscal === 1 ? [] : [String(choices.fiscal)],
    line: filters.line ?? [],
    kit: filters.kit ?? [],
    source: filters.source ?? [],
    item: filters.item ?? [],
    status: filters.status === 'all' ? [] : [filters.status],
    empty: LIST_FILTERS.filter((key) => filters[key]?.length === 0),
    group: choices.group === 'item' ? [] : [choices.group],
    hide: choices.hideEmpty ? ['yes'] : [],
    show: choices.show === 'both' ? [] : [choices.show],
    column: choices.columns === null ? [] : choices.columns.length === 0 ? ['none'] : choices.columns,
    sort: choices.sort === null ? [] : [sortText(choices.sort)],
  }
  for (const key of keysFor(choices)) {
    for (const value of values[key]) params.append(key, value)
  }
  return params
}

// ---- Names -------------------------------------------------------------------

// "Dec 1", from "Dec 1, 2026"
function withoutYear(date: string): string {
  return formatDateOnly(date).split(',')[0]
}

// The name of a period, and its dates when the name does not already say them.
// Example: "December 2026" and "Dec 1 to Dec 24". With another first month than
// January: "Q1 of fiscal year 2027" and "Jul 1, 2026 to Sep 30, 2026".
export function periodHeading(
  type: PeriodType,
  { start, end }: Period,
  fiscal = 1
): { name: string; dates: string | null } {
  const year = start.slice(0, 4)
  const isFiscal = usesFiscal(type) && fiscal !== 1
  // The years are only needed when they differ, because the name has the year.
  // A fiscal year can have another number than the year of its dates.
  const dates =
    year === end.slice(0, 4) && !isFiscal
      ? `${withoutYear(start)} to ${withoutYear(end)}`
      : `${formatDateOnly(start)} to ${formatDateOnly(end)}`

  switch (type) {
    case 'day': return { name: formatDateOnly(start), dates: null }
    case 'week': return { name: `Week of ${formatDateOnly(start)}`, dates }
    case 'month': {
      const month = toDate(start).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long' })
      return { name: `${month} ${year}`, dates }
    }
    case 'quarter': {
      const [number, quarter] = periodText('quarter', { start, end }, fiscal).split('-')
      return { name: isFiscal ? `${quarter} of fiscal year ${number}` : `${quarter} ${number}`, dates }
    }
    case 'year': {
      const number = periodText('year', { start, end }, fiscal)
      return { name: isFiscal ? `Fiscal year ${number}` : number, dates }
    }
    case 'custom': return { name: `${formatDateOnly(start)} to ${formatDateOnly(end)}`, dates: null }
  }
}
