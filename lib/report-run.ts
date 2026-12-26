// -----------------------------------------------------------------------------
// Run a Report (server only)
// -----------------------------------------------------------------------------
// Reads the choices from the page address, loads the data and builds the chosen
// view. The Reports page, the export and the print layout all use this, so they can never show
// different numbers. This file only reads.
// -----------------------------------------------------------------------------

import { formatTimestamp } from '@/lib/dates'
import { buildReport } from '@/lib/report-build'
import { loadReportData } from '@/lib/report-data'
import type { FinishedReport } from '@/lib/report-export'
import { buildFilterOptions, type FilterOptions } from '@/lib/report-filters'
import type { ReportLinks } from '@/lib/report-links'
import { startDateNote } from '@/lib/report-notes'
import { parseReportSearch, type RawSearchParams, type ReportChoices } from '@/lib/report-periods'
import type { ReportSettings } from '@/lib/report-settings'

export type ReportRun = {
  choices: ReportChoices
  today: string
} & (
  // options   what the filters offer; null if it could not be loaded
  | { report: FinishedReport; options: FilterOptions; links: ReportLinks; runAt: string; problem: null }
  // invalid   the choices in the address are not valid, or no item matches
  // failed    the data could not be loaded
  | { report: null; options: FilterOptions | null; problem: { type: 'invalid' | 'failed'; messages: string[] } }
)

const LOAD_ERROR = 'The report data could not be loaded. Reload the page to try again.'

// `problems` are those found before, such as a saved report that does not exist.
// If there are any, the report has no numbers.
export async function runReport(
  params: RawSearchParams, today: string, settings: ReportSettings, problems: string[] = []
): Promise<ReportRun> {
  const { choices, periods, dates, errors: addressErrors } = parseReportSearch(params, today, settings.start)
  const errors = [...problems, ...addressErrors]

  // Also when the choices are not valid, because the form shows the lists of
  // product lines, kit types, sources and items
  const data = await loadReportData()
  const options = data && buildFilterOptions(data)

  const refuse = (type: 'invalid' | 'failed', messages: string[]): ReportRun =>
    ({ choices, today, options, report: null, problem: { type, messages } })
  if (errors.length > 0) return refuse('invalid', data === null ? [...errors, LOAD_ERROR] : errors)
  if (data === null || options === null) return refuse('failed', [LOAD_ERROR])

  const runAt = formatTimestamp(new Date().toISOString())
  const built = buildReport({ data, options, choices, periods, dates, today })
  if (built.error !== null) return { ...refuse('invalid', [built.error]), choices: built.choices }
  const startNote = startDateNote(built.report.ranges, settings.startDate)
  const report = startNote === null ? built.report : { ...built.report, startNote }
  return { choices: built.choices, today, options, report, links: built.links, runAt, problem: null }
}
