// -----------------------------------------------------------------------------
// Reports Page
// -----------------------------------------------------------------------------
// Compares inventory between periods or dates. Active admins only.
//
// Every choice lives in the page address, so reload, the Back button and a
// bookmark work. This page only reads data, in lib/report-run.ts. If the choices
// are not valid or anything fails to load, it shows a message and no numbers.
// -----------------------------------------------------------------------------

import CogsTable from '@/components/reports/cogs-table'
import ExportLinks from '@/components/reports/export-links'
import InventoryValueTable from '@/components/reports/inventory-value-table'
import MovementTable from '@/components/reports/movement-table'
import PeriodPicker from '@/components/reports/period-picker'
import type { SortLink } from '@/components/reports/table-parts'
import { requireActiveAdmin } from '@/lib/auth'
import { layoutOf } from '@/lib/report-columns'
import type { FinishedReport } from '@/lib/report-export'
import type { ReportLinks } from '@/lib/report-links'
import { buildExportHref, buildReportsHref, type RawSearchParams, type ReportChoices } from '@/lib/report-periods'
import { runReport } from '@/lib/report-run'
import { directionOf, nextSort } from '@/lib/report-sort'

export const metadata = {
  title: 'Reports — DL Inventory',
}

// The table of the chosen view
function ReportTable({ report, links, choices, runAt }: {
  report: FinishedReport
  links: ReportLinks
  choices: ReportChoices
  runAt: string
}) {
  const layout = layoutOf(report.kind, report.layout, report.ranges.length)
  // A click on a heading keeps every choice in the address except the sorting
  const sortLink: SortLink = (key, periodIndex) => {
    const period = periodIndex === null ? null : layout.periodIds[periodIndex]
    return {
      href: buildReportsHref({ ...choices, sort: nextSort(choices.view, choices.sort, key, period) }),
      direction: directionOf(choices.sort, key, period),
    }
  }
  const shared = { layout, links, sortLink, runAt }

  switch (report.kind) {
    case 'value': return (
      <InventoryValueTable columns={report.columns} view={report.view} grouped={report.grouped} {...shared} />
    )
    case 'movement': return <MovementTable view={report.view} grouped={report.grouped} {...shared} />
    // The key closes every line when the address changes, but not for sorting
    case 'cogs': return <CogsTable key={buildReportsHref({ ...choices, sort: null })} view={report.view} {...shared} />
  }
}

export default async function ReportsPage({ searchParams }: { searchParams: RawSearchParams }) {
  // Only active admins can view this page
  await requireActiveAdmin()

  // Read the choices from the page address, and run the report
  const run = await runReport(searchParams)
  const { choices, today, options } = run

  return (
    <div className="space-y-6">

      {/* Page heading */}
      <div>
        <h2 className="text-2xl font-bold text-slate-800">Reports</h2>
        <p className="text-slate-500 mt-1">Compare inventory between periods or dates.</p>
      </div>

      <PeriodPicker choices={choices} today={today} options={options} />

      {/* Problems, such as an invalid date or a failed request */}
      {run.problem && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 space-y-1">
          {run.problem.messages.map((message, i) => (
            <p key={i} className="text-sm text-red-600">{message}</p>
          ))}
        </div>
      )}

      {run.report && (
        <>
          <ExportLinks xlsxHref={buildExportHref(choices, 'xlsx')} csvHref={buildExportHref(choices, 'csv')} />
          {/* Which items the filters chose, so nobody takes these totals for everything */}
          {run.report.notice !== undefined && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 break-words">
              {run.report.notice}
            </p>
          )}
          <ReportTable report={run.report} links={run.links} choices={choices} runAt={run.runAt} />
          {run.report.kind !== 'cogs' && run.report.hiddenNote !== undefined && (
            <p className="text-sm text-slate-600">{run.report.hiddenNote}</p>
          )}
        </>
      )}

    </div>
  )
}
