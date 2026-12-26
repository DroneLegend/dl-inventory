// -----------------------------------------------------------------------------
// Reports Page
// -----------------------------------------------------------------------------
// Compares inventory between periods or dates. Active admins and
// accounting users only.
//
// Every choice lives in the page address, so reload, the Back button and a
// bookmark work. This page only reads data, in lib/report-run.ts. If the choices
// are not valid or anything fails to load, it shows a message and no numbers.
//
// Two addresses lead to a complete one, which then shows the report:
//   /reports              the default saved report of this user, if there is one
//   /reports?saved=<id>   that saved report, with its periods for today
// -----------------------------------------------------------------------------

import { redirect } from 'next/navigation'
import CogsTable from '@/components/reports/cogs-table'
import ExportLinks from '@/components/reports/export-links'
import InventoryValueTable from '@/components/reports/inventory-value-table'
import MovementTable from '@/components/reports/movement-table'
import PeriodPicker from '@/components/reports/period-picker'
import SaveReport from '@/components/reports/save-report'
import SavedReports from '@/components/reports/saved-reports'
import type { FormatAmount, SortLink } from '@/components/reports/table-parts'
import { requireReportUser } from '@/lib/auth'
import { todayInEastern } from '@/lib/dates'
import { formatDollars, type DollarDecimals } from '@/lib/inventory-value'
import { layoutOf } from '@/lib/report-columns'
import type { FinishedReport } from '@/lib/report-export'
import { NO_REPORT_LINKS, type ReportLinks } from '@/lib/report-links'
import { roundingNote } from '@/lib/report-notes'
import { buildExportHref, buildPrintHref, buildReportsHref, choicesToQuery, type RawSearchParams, type ReportChoices } from '@/lib/report-periods'
import { runReport } from '@/lib/report-run'
import { loadReportSettings } from '@/lib/report-settings-data'
import { directionOf, nextSort } from '@/lib/report-sort'
import { canMove, isChanged, openAddress, viewNameOf } from '@/lib/saved-reports'
import { loadSavedReports } from '@/lib/saved-reports-data'

export const metadata = {
  title: 'Reports — DL Inventory',
}

// The table of the chosen view
function ReportTable({ report, links, choices, savedId, runAt, decimals }: {
  report: FinishedReport
  links: ReportLinks
  choices: ReportChoices
  savedId: string | null // the saved report that is open
  runAt: string
  decimals: DollarDecimals // of dollar amounts
}) {
  const layout = layoutOf(report.kind, report.layout, report.ranges.length)
  // A click on a heading keeps every choice in the address except the sorting
  const sortLink: SortLink = (key, periodIndex) => {
    const period = periodIndex === null ? null : layout.periodIds[periodIndex]
    return {
      href: buildReportsHref({ ...choices, sort: nextSort(choices.view, choices.sort, key, period) }, savedId),
      direction: directionOf(choices.sort, key, period),
    }
  }
  const formatAmount: FormatAmount = (amount, showSign) => formatDollars(amount, showSign, decimals)
  const shared = { layout, links, sortLink, runAt, formatAmount }

  switch (report.kind) {
    case 'value': return (
      <InventoryValueTable columns={report.columns} view={report.view} grouped={report.grouped} decimals={decimals} {...shared} />
    )
    case 'movement': return <MovementTable view={report.view} grouped={report.grouped} decimals={decimals} {...shared} />
    // The key closes every line when the address changes, but not for sorting
    case 'cogs': return <CogsTable key={buildReportsHref({ ...choices, sort: null })} view={report.view} {...shared} />
  }
}

export default async function ReportsPage({ searchParams }: { searchParams: RawSearchParams }) {
  // Only active admins and accounting users can view this page
  const profile = await requireReportUser()
  const today = todayInEastern()

  // Does the address open a saved report?
  const [{ list, error: listError }, { settings, error: settingsError }] = await Promise.all([
    loadSavedReports(profile.id), loadReportSettings(),
  ])
  const opening = openAddress(searchParams, list, today)
  if (opening.type === 'redirect') redirect(opening.href)
  const { saved, problems, note } = opening
  const savedId = saved?.id ?? null

  // Read the choices from the page address, and run the report
  const run = await runReport(searchParams, today, settings, problems)
  const { choices, options } = run
  // The Transactions page is for admins only, so nobody else gets links to it
  const links = profile.role === 'admin' && run.report ? run.links : NO_REPORT_LINKS
  const rounded = run.report && roundingNote(run.report, settings.decimals)

  return (
    <div className="space-y-6">

      {/* Page heading */}
      <div>
        <h2 className="text-2xl font-bold text-slate-800">Reports</h2>
        <p className="text-slate-500 mt-1">Compare inventory between periods or dates.</p>
      </div>

      <SavedReports
        // Without the choices of each report: the browser does not need them
        reports={list && list.reports.map(({ id, name, query, isRelative, isShared, isOwn, ownerName }) =>
          ({ id, name, viewName: viewNameOf(query), isRelative, isShared, isOwn, ownerName }))}
        error={listError} defaultId={list && list.defaultId} openId={savedId} plainHref={buildReportsHref(choices)}
      />

      {/* For example a default report that is no longer shared */}
      {note !== null && (
        <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">{note}</p>
      )}

      {settingsError !== null && (
        <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">{settingsError}</p>
      )}

      <PeriodPicker choices={choices} savedId={savedId} today={today} start={settings.start} options={options} />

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
          <SaveReport
            query={choicesToQuery(choices).toString()} runOn={today} canMove={canMove(choices)}
            ownNames={list && list.reports.filter(({ isOwn }) => isOwn).map(({ name }) => name)}
            saved={saved && {
              id: saved.id, name: saved.name, isOwn: saved.isOwn, isRelative: saved.isRelative,
              isChanged: isChanged(saved, choices, run.options, today),
            }}
          />
          <ExportLinks
            xlsxHref={buildExportHref(choices, 'xlsx', savedId)} csvHref={buildExportHref(choices, 'csv', savedId)}
            printHref={buildPrintHref(choices, savedId)}
          />
          {/* Which items the filters chose, so nobody takes these totals for everything */}
          {run.report.notice !== undefined && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 break-words">
              {run.report.notice}
            </p>
          )}
          {/* Some periods are from before the reporting start date */}
          {run.report.startNote !== undefined && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {run.report.startNote}
            </p>
          )}
          <ReportTable
            report={run.report} links={links} choices={choices} savedId={savedId} runAt={run.runAt}
            decimals={settings.decimals}
          />
          {rounded !== null && <p className="text-sm text-slate-600">{rounded}</p>}
          {run.report.kind !== 'cogs' && run.report.hiddenNote !== undefined && (
            <p className="text-sm text-slate-600">{run.report.hiddenNote}</p>
          )}
        </>
      )}

    </div>
  )
}
