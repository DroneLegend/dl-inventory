// -----------------------------------------------------------------------------
// Run a Report (server only)
// -----------------------------------------------------------------------------
// Reads the choices from the page address, loads the data and builds the chosen
// view. The Reports page and the export both use this, so they can never show
// different numbers. This file only reads.
// -----------------------------------------------------------------------------

import { buildCogsView } from '@/lib/cogs-view'
import { formatTimestamp, todayInEastern } from '@/lib/dates'
import { buildValueView, columnsFromDates, columnsFromPeriods } from '@/lib/inventory-value'
import { buildMovementView } from '@/lib/movement-view'
import { loadReportData } from '@/lib/report-data'
import type { FinishedReport } from '@/lib/report-export'
import { parseReportSearch, type RawSearchParams, type ReportChoices } from '@/lib/report-periods'
import { buildDateBalances, buildPeriodReports } from '@/lib/reports'

export type ReportRun = { choices: ReportChoices; today: string } & (
  | { report: FinishedReport; runAt: string; problem: null }
  // invalid   the choices in the address are not valid
  // failed    the data could not be loaded
  | { report: null; problem: { type: 'invalid' | 'failed'; messages: string[] } }
)

export async function runReport(params: RawSearchParams): Promise<ReportRun> {
  const today = todayInEastern()
  const { choices, periods, dates, errors } = parseReportSearch(params, today)
  const refuse = (type: 'invalid' | 'failed', messages: string[]): ReportRun =>
    ({ choices, today, report: null, problem: { type, messages } })

  // Invalid choices skip the report
  if (errors.length > 0) return refuse('invalid', errors)

  const data = await loadReportData()
  if (data === null) {
    return refuse('failed', ['The report data could not be loaded. Reload the page to try again.'])
  }
  const runAt = formatTimestamp(new Date().toISOString())
  const finish = (report: FinishedReport): ReportRun => ({ choices, today, report, runAt, problem: null })

  // ---- Balances on dates ----
  if (choices.mode === 'dates') {
    const { balances, error } = buildDateBalances({ ...data, today, dates })
    if (error !== null) return refuse('invalid', [error])
    const columns = columnsFromDates(balances)
    return finish({
      kind: 'value', columns, view: buildValueView(data.items, columns),
      ranges: balances.map(({ date }) => ({ start: date, end: date })),
    })
  }

  // ---- Periods ----
  const { reports, error } = buildPeriodReports({ ...data, today, periods })
  if (error !== null) return refuse('invalid', [error])
  const ranges = reports.map(({ start, end }) => ({ start, end }))
  switch (choices.view) {
    case 'movement':
      return finish({ kind: 'movement', ranges, view: buildMovementView(data.items, reports, choices.type) })
    case 'cogs':
      return finish({ kind: 'cogs', ranges, view: buildCogsView(data.items, reports, choices.type) })
    case 'value': {
      const columns = columnsFromPeriods(reports, choices.type)
      return finish({ kind: 'value', ranges, columns, view: buildValueView(data.items, columns) })
    }
  }
}
