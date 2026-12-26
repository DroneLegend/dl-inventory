// -----------------------------------------------------------------------------
// Saved Reports
// -----------------------------------------------------------------------------
// The rules for reports that are saved under a name: what is saved, how their
// periods move forward with the calendar, and which one a page address opens.
//
// A saved report holds the choices of a report as the page address has them,
// never numbers. It is checked with parseReportSearch() before it is saved, and
// again each time it is opened.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { LIST_FILTERS, checkFilters, type FilterOptions } from './report-filters'
import {
  addDays,
  buildPeriods,
  buildReportsHref,
  choicesToQuery,
  hasReportChoices,
  MONTHS_IN,
  parseReportSearch,
  periodContaining,
  periodText,
  toRawParams,
  VIEW_NAMES,
  wholeMonths,
  type PeriodType,
  type RawSearchParams,
  type ReportChoices,
} from './report-periods'
import { periodId } from './report-sort'
import type { Period } from './reports'
import { isNameTaken } from './settings'

export type SavedReport = {
  id: string
  name: string
  query: string // the choices, as in the page address, without "?"
  isRelative: boolean // true: the periods move forward with the calendar
  savedOn: string // the Eastern date on which the periods in `query` were chosen
  isShared: boolean
  isOwn: boolean // does it belong to the admin who is looking?
  ownerName: string
}

// Everything this admin can open
export type SavedReportList = {
  reports: SavedReport[]
  defaultId: string | null // may be a report that this admin can no longer open
}

// The same words for every reason, so nobody learns that a report exists
export const NOT_AVAILABLE = 'This saved report does not exist or is not shared with you.'
export const LIST_FAILED = 'The saved reports could not be loaded. Reload the page to try again.'
export const DEFAULT_FAILED = 'Your default report could not be opened, so this is the normal start page.'

// ---- Names -------------------------------------------------------------------

export const MAX_NAME_LENGTH = 100
const MAX_QUERY_LENGTH = 8000

// Counts a character such as "é" or an emoji the way the database does
const lengthOf = (text: string) => Array.from(text).length

// Returns what is wrong with a name, or null. `otherNames` are those of the same admin.
export function checkReportName(name: string, otherNames: string[]): string | null {
  if (!name.trim()) return 'Type a name for the report.'
  if (lengthOf(name.trim()) > MAX_NAME_LENGTH) return `The name can have at most ${MAX_NAME_LENGTH} characters.`
  if (isNameTaken(name, otherNames)) return 'You already have a saved report with that name.'
  return null
}

// "Copy of Month end", or "Copy of Month end 2" if that name exists
export function copyName(name: string, ownNames: string[]): string {
  for (let number = 1; ; number++) {
    const end = number === 1 ? '' : ` ${number}`
    // Shorten a long name, so the copy still fits
    const start = Array.from(`Copy of ${name.trim()}`).slice(0, MAX_NAME_LENGTH - end.length).join('').trim()
    if (!isNameTaken(start + end, ownNames)) return start + end
  }
}

// ---- What is saved -----------------------------------------------------------

type QueryResult = { query: string; errors: null } | { query: null; errors: string[] }

// Can the periods of these choices move with the calendar? Dates that someone
// picked one by one stay as they are.
export function canMove({ mode, type }: Pick<ReportChoices, 'mode' | 'type'>): boolean {
  return mode === 'periods' && type !== 'custom'
}

// Check the choices of a report and write them the same way every time.
// `date` is the day on which the report was run.
export function checkQuery(query: string, date: string): (QueryResult & { canMove: boolean }) {
  const { choices, errors } = parseReportSearch(toRawParams(new URLSearchParams(query)), date)
  if (errors.length > 0) return { query: null, errors, canMove: false }
  const clean = choicesToQuery(choices).toString()
  if (clean.length > MAX_QUERY_LENGTH) {
    return {
      query: null, canMove: false,
      errors: ['This report has too many chosen values to be saved. Choose fewer items in the filters.'],
    }
  }
  return { query: clean, errors: null, canMove: canMove(choices) }
}

// The view of a saved report, for the list
export function viewNameOf(query: string): string {
  const view = new URLSearchParams(query).get('view') ?? 'value'
  return Object.entries(VIEW_NAMES).find(([key]) => key === view)?.[1] ?? 'Unknown view'
}

// ---- Moving the periods ------------------------------------------------------

type CalendarType = Exclude<PeriodType, 'custom'>

// The number of whole periods from the one that contains `from` to the one that
// contains `to`. December to January is 1, also from December 31 to January 1.
function periodsBetween(type: CalendarType, from: string, to: string, fiscal: number): number {
  const start = periodContaining(type, from, fiscal).start
  const end = periodContaining(type, to, fiscal).start
  if (type === 'day' || type === 'week') {
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000)
    return type === 'day' ? days : days / 7
  }
  const monthsOf = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
  return (monthsOf(end) - monthsOf(start)) / MONTHS_IN[type]
}

function movePeriod(type: CalendarType, period: Period, steps: number): Period {
  if (type === 'day' || type === 'week') {
    const days = steps * (type === 'day' ? 1 : 7)
    return { start: addDays(period.start, days), end: addDays(period.end, days) }
  }
  return wholeMonths(period.start, steps * MONTHS_IN[type], MONTHS_IN[type])
}

// The choices of a saved report for today
export function queryForToday(
  { query, isRelative, savedOn }: Pick<SavedReport, 'query' | 'isRelative' | 'savedOn'>,
  today: string
): QueryResult {
  const saved = parseReportSearch(toRawParams(new URLSearchParams(query)), savedOn)
  if (saved.errors.length > 0) return { query: null, errors: saved.errors }

  const { choices, periods } = saved // the periods are sorted, oldest first
  const { mode, type, compare, fiscal } = choices
  if (isRelative && mode === 'periods' && type !== 'custom') {
    const steps = periodsBetween(type, savedOn, today, fiscal)
    // Only the chosen periods move. Those they are compared with are worked out
    // again, because an earlier year can have other weeks and a February 29.
    const chosen = (compare === 'choose' ? periods : periods.slice(-1)).map((p) => movePeriod(type, p, steps))
    const moved = compare === 'choose' ? chosen : buildPeriods(type, chosen[0], compare, periods.length).reverse()
    choices.periods = chosen.map((period) => periodText(type, period, fiscal))

    // The sorted column stays the same one: the oldest period stays the oldest
    const { sort } = choices
    if (sort !== null && sort.period !== null) {
      const index = periods.findIndex((period) => periodId(period) === sort.period)
      choices.sort = { ...sort, period: periodId(moved[index]) }
    }
  }

  const { errors, query: checked } = checkQuery(choicesToQuery(choices).toString(), today)
  return errors !== null ? { query: null, errors } : { query: checked, errors: null }
}

// The complete address that opens a saved report today
export function hrefForToday(
  report: Pick<SavedReport, 'id' | 'query' | 'isRelative' | 'savedOn'>, today: string
): { href: string; errors: null } | { href: null; errors: string[] } {
  const { query, errors } = queryForToday(report, today)
  if (errors !== null) return { href: null, errors }
  const { choices } = parseReportSearch(toRawParams(new URLSearchParams(query)), today)
  return { href: buildReportsHref(choices, report.id), errors: null }
}

// ---- Has the open report been changed? ---------------------------------------

// The choices in one fixed form. The order of columns has a meaning, but the
// order of chosen filters, periods and dates has none.
function fixedForm(query: string, options: FilterOptions, today: string): string {
  const { choices, periods, dates } = parseReportSearch(toRawParams(new URLSearchParams(query)), today)
  // This also turns "everything is selected" into "not used", as the report does
  const filters = { ...(checkFilters(choices.filters, options).filters ?? choices.filters) }
  for (const key of LIST_FILTERS) filters[key] = filters[key] && [...filters[key]!].sort()
  const { view, mode, type, compare, fiscal, group, hideEmpty, show, columns, sort } = choices
  // The number of periods is that of the list. It is in the order of the calendar.
  return JSON.stringify([view, mode, type, compare, fiscal, periods, dates, filters, group, hideEmpty, show, columns, sort])
}

// Are the choices on the screen other than those of the saved report?
export function isChanged(
  saved: SavedReport, choices: ReportChoices, options: FilterOptions, today: string
): boolean {
  const { query } = queryForToday(saved, today)
  if (query === null) return true
  return fixedForm(query, options, today) !== fixedForm(choicesToQuery(choices).toString(), options, today)
}

// "Month end", or "Month end (changed)"
export const savedTitle = (name: string, changed: boolean) => (changed ? `${name} (changed)` : name)

// ---- Opening -----------------------------------------------------------------

export type Opening =
  | { type: 'redirect'; href: string } // always a complete address, so it never leads to another one
  | {
      type: 'show'
      saved: SavedReport | null // the saved report that is open
      problems: string[] // if there are any, no numbers may be shown
      note: string | null
    }

// What a page address opens. `list` is null if the saved reports could not be
// loaded; a report with its choices in the address must then still work.
export function openAddress(params: RawSearchParams, list: SavedReportList | null, today: string): Opening {
  const show = (fields: Partial<Extract<Opening, { type: 'show' }>>): Opening =>
    ({ type: 'show', saved: null, problems: [], note: null, ...fields })

  // ---- Without a saved report ----
  if (params.saved === undefined) {
    const isEmpty = Object.values(params).every((value) => value === undefined)
    if (!isEmpty || list === null || list.defaultId === null) return show({})
    const report = list.reports.find(({ id }) => id === list.defaultId)
    const href = report ? hrefForToday(report, today).href : null
    return href === null ? show({ note: DEFAULT_FAILED }) : { type: 'redirect', href }
  }

  // ---- With a saved report ----
  const isComplete = hasReportChoices(params)
  if (list === null) return show({ problems: isComplete ? [] : [LIST_FAILED] })
  const report = list.reports.find(({ id }) => id === params.saved) // never finds a repeated value
  if (!report) return show({ problems: [NOT_AVAILABLE] })
  if (isComplete) return show({ saved: report })
  const { href, errors } = hrefForToday(report, today)
  if (errors !== null) {
    return show({ problems: [`The saved report "${report.name}" can no longer be opened.`, ...errors] })
  }
  return { type: 'redirect', href }
}
