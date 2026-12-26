// -----------------------------------------------------------------------------
// Reports Page
// -----------------------------------------------------------------------------
// Compares inventory between periods or dates. Active admins only.
//
// Every choice lives in the page address, so reload, the Back button and a
// bookmark work. This page only reads data. If the choices are not valid or
// anything fails to load, it shows a message and no numbers.
// -----------------------------------------------------------------------------

import CogsTable from '@/components/reports/cogs-table'
import InventoryValueTable from '@/components/reports/inventory-value-table'
import MovementTable from '@/components/reports/movement-table'
import PeriodPicker from '@/components/reports/period-picker'
import { requireActiveAdmin } from '@/lib/auth'
import { buildCogsView } from '@/lib/cogs-view'
import { formatTimestamp, todayInEastern } from '@/lib/dates'
import {
  buildValueView,
  columnsFromDates,
  columnsFromPeriods,
  type ValueColumn,
} from '@/lib/inventory-value'
import { buildMovementView } from '@/lib/movement-view'
import { loadReportData } from '@/lib/report-data'
import { buildReportsHref, parseReportSearch, type RawSearchParams } from '@/lib/report-periods'
import { buildDateBalances, buildPeriodReports } from '@/lib/reports'

export const metadata = {
  title: 'Reports — DL Inventory',
}

type Search = ReturnType<typeof parseReportSearch>
type Report = { table: React.ReactNode; error: null } | { table: null; error: string }

// Load the data once, calculate the periods or dates, and build the chosen table
async function runReport({ choices, periods, dates }: Search, today: string): Promise<Report> {
  const refuse = (error: string): Report => ({ table: null, error })

  const data = await loadReportData()
  if (data === null) return refuse('The report data could not be loaded. Reload the page to try again.')
  const runAt = formatTimestamp(new Date().toISOString())

  const showValue = (columns: ValueColumn[]): Report => ({
    table: <InventoryValueTable columns={columns} view={buildValueView(data.items, columns)} runAt={runAt} />,
    error: null,
  })

  if (choices.mode === 'dates') {
    const { balances, error } = buildDateBalances({ ...data, today, dates })
    return error !== null ? refuse(error) : showValue(columnsFromDates(balances))
  }

  const { reports, error } = buildPeriodReports({ ...data, today, periods })
  if (error !== null) return refuse(error)
  if (choices.view === 'movement') {
    const view = buildMovementView(data.items, reports, choices.type)
    return { table: <MovementTable view={view} runAt={runAt} />, error: null }
  }
  if (choices.view === 'cogs') {
    const view = buildCogsView(data.items, reports, choices.type)
    // The key closes every line when the address changes
    return { table: <CogsTable key={buildReportsHref(choices)} view={view} runAt={runAt} />, error: null }
  }
  return showValue(columnsFromPeriods(reports, choices.type))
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

      {report?.table}

    </div>
  )
}
