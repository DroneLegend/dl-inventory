// -----------------------------------------------------------------------------
// Report Settings
// -----------------------------------------------------------------------------
// The settings that all admins share for the Reports page, and the check of what
// an admin fills in. They are stored in the table report_settings.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { validateCalendarDate } from './dates'
import type { DollarDecimals } from './inventory-value'
import { EARLIEST_DATE, type StartChoices } from './report-periods'
import { MAX_PERIODS } from './reports'

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
]
export const START_TYPES = ['day', 'week', 'month', 'quarter', 'year'] as const
export const START_COMPARISONS = ['previous', 'earlier'] as const

export type ReportSettings = {
  // What /reports and Reset start with, and the first month of the fiscal year
  start: StartChoices & { type: (typeof START_TYPES)[number]; compare: (typeof START_COMPARISONS)[number] }
  startDate: string | null // 'YYYY-MM-DD'. Earlier periods get a note. Null: no note.
  decimals: DollarDecimals // of dollar amounts on the page and in print
}

// The first values of the table. Also used if the settings cannot be loaded.
export const FIRST_SETTINGS: ReportSettings = {
  start: { type: 'month', compare: 'previous', count: 2, fiscal: 1 },
  startDate: '2027-01-01',
  decimals: 2,
}

// The form holds text, so it can also show a value that is not right
export type SettingsDraft = Record<'fiscal' | 'startDate' | 'type' | 'compare' | 'count' | 'decimals', string>

export function draftOf({ start, startDate, decimals }: ReportSettings): SettingsDraft {
  return {
    fiscal: String(start.fiscal), startDate: startDate ?? '', type: start.type, compare: start.compare,
    count: String(start.count), decimals: String(decimals),
  }
}

// A whole number from 1 to 12, or null
function readTwelve(text: unknown): number | null {
  return typeof text === 'string' && /^([1-9]|1[0-2])$/.test(text.trim()) ? Number(text) : null
}

// Check every value. The browser and the server both use this.
export function checkSettings(
  draft: Record<keyof SettingsDraft, unknown>
): { settings: ReportSettings; error: null } | { settings: null; error: string } {
  const refuse = (error: string) => ({ settings: null, error })

  const fiscal = readTwelve(draft.fiscal)
  if (fiscal === null) return refuse('Choose the first month of the fiscal year.')

  let startDate: string | null = null // optional
  if (draft.startDate !== '') {
    const { date, error } = validateCalendarDate(draft.startDate)
    if (error !== null) return refuse(`Reporting start date: ${error}`)
    if (date < EARLIEST_DATE) return refuse('Reporting start date: the year must be 2000 or later.')
    startDate = date
  }

  const type = START_TYPES.find((option) => option === draft.type)
  if (type === undefined) return refuse('Choose a period type.')
  const compare = START_COMPARISONS.find((option) => option === draft.compare)
  if (compare === undefined) return refuse('Choose what to compare with.')
  const count = readTwelve(draft.count)
  if (count === null) return refuse(`The number of periods must be a whole number from 1 to ${MAX_PERIODS}.`)
  if (draft.decimals !== '0' && draft.decimals !== '2') return refuse('Choose the decimals of dollar amounts.')

  return {
    settings: { start: { type, compare, count, fiscal }, startDate, decimals: draft.decimals === '0' ? 0 : 2 },
    error: null,
  }
}
