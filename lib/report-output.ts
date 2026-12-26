// -----------------------------------------------------------------------------
// Prepare a Report as a File or for Printing (server only)
// -----------------------------------------------------------------------------
// The export and the print layout both start here, so they always hold the same
// report. It opens the saved report in the address, if there is one, and runs
// the report. This file only reads.
// -----------------------------------------------------------------------------

import { todayInEastern } from '@/lib/dates'
import type { FinishedReport } from '@/lib/report-export'
import type { RawSearchParams } from '@/lib/report-periods'
import { runReport } from '@/lib/report-run'
import type { ReportSettings } from '@/lib/report-settings'
import { loadReportSettings } from '@/lib/report-settings-data'
import { isChanged, openAddress, savedTitle } from '@/lib/saved-reports'
import { loadSavedReports } from '@/lib/saved-reports-data'

type Prepared =
  | {
      type: 'report'
      report: FinishedReport
      runAt: string
      savedName: string | null
      settings: ReportSettings
      settingsError: string | null
    }
  | { type: 'problem'; isInvalid: boolean; messages: string[] }
  // The address has only a saved report. Its choices are at this address.
  | { type: 'redirect'; href: string }

// `userId` is the signed-in admin, from requireActiveAdmin(). `problems` are other
// errors in the address. With any, there is no report.
export async function prepareReport(
  params: RawSearchParams, userId: string, problems: string[] = []
): Promise<Prepared> {
  const today = todayInEastern()
  const [{ settings, error: settingsError }, { list }] = await Promise.all([
    loadReportSettings(),
    params.saved === undefined ? { list: null } : loadSavedReports(userId),
  ])
  const opening = openAddress(params, list, today)
  if (opening.type === 'redirect') return opening

  const run = await runReport(params, today, settings, [...opening.problems, ...problems])
  if (run.problem !== null) {
    return { type: 'problem', isInvalid: run.problem.type === 'invalid', messages: run.problem.messages }
  }
  const { saved } = opening
  return {
    type: 'report',
    report: run.report,
    runAt: run.runAt,
    savedName: saved && savedTitle(saved.name, isChanged(saved, run.choices, run.options, today)),
    settings,
    settingsError,
  }
}
