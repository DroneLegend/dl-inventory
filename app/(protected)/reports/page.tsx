// -----------------------------------------------------------------------------
// Reports Page
// -----------------------------------------------------------------------------
// Compares inventory between periods or dates. Active admins only.
//
// Every choice lives in the page address, so reload, the Back button and a
// bookmark work. This page only reads data. If the choices are not valid or
// anything fails to load, it shows a message and no numbers.
// -----------------------------------------------------------------------------

import InventoryValueTable from '@/components/reports/inventory-value-table'
import PeriodPicker from '@/components/reports/period-picker'
import { requireActiveAdmin } from '@/lib/auth'
import { formatTimestamp, todayInEastern } from '@/lib/dates'
import {
  buildValueView,
  columnsFromDates,
  columnsFromPeriods,
  type ValueColumn,
} from '@/lib/inventory-value'
import { loadReportData, type ReportItemInfo } from '@/lib/report-data'
import { parseReportSearch, type RawSearchParams } from '@/lib/report-periods'
import { buildDateBalances, buildPeriodReports } from '@/lib/reports'

export const metadata = {
  title: 'Reports — DL Inventory',
}

type Search = ReturnType<typeof parseReportSearch>
type Report =
  | { items: ReportItemInfo[]; columns: ValueColumn[]; error: null }
  | { items: null; columns: null; error: string }

// Load the data and calculate one column for each period or date
async function runReport({ choices, periods, dates }: Search, today: string): Promise<Report> {
  const refuse = (error: string): Report => ({ items: null, columns: null, error })

  const data = await loadReportData()
  if (data === null) return refuse('The report data could not be loaded. Reload the page to try again.')

  if (choices.mode === 'dates') {
    const { balances, error } = buildDateBalances({ ...data, today, dates })
    if (error !== null) return refuse(error)
    return { items: data.items, columns: columnsFromDates(balances), error: null }
  }
  const { reports, error } = buildPeriodReports({ ...data, today, periods })
  if (error !== null) return refuse(error)
  return { items: data.items, columns: columnsFromPeriods(reports, choices.type), error: null }
}

export default async function ReportsPage({ searchParams }: { searchParams: RawSearchParams }) {
  // Only active admins can view this page
  await requireActiveAdmin()

  // Read the choices from the page address. Invalid ones skip the report.
  const today = todayInEastern()
  const search = parseReportSearch(searchParams, today)
  const report = search.errors.length === 0 ? await runReport(search, today) : null
  const messages = report?.error ? [report.error] : search.errors

  return (
    <div className="space-y-6">

      {/* Page heading */}
      <div>
        <h2 className="text-2xl font-bold text-slate-800">Reports</h2>
        <p className="text-slate-500 mt-1">Compare inventory between periods or dates.</p>
      </div>

      <PeriodPicker choices={search.choices} today={today} />

      {/* Problems, such as an invalid date or a failed request */}
      {messages.length > 0 && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 space-y-1">
          {messages.map((message, i) => (
            <p key={i} className="text-sm text-red-600">{message}</p>
          ))}
        </div>
      )}

      {report?.columns && (
        <InventoryValueTable
          columns={report.columns}
          view={buildValueView(report.items, report.columns)}
          runAt={formatTimestamp(new Date().toISOString())}
        />
      )}

    </div>
  )
}
