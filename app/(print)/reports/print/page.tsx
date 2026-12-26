// -----------------------------------------------------------------------------
// Print Layout of a Report
// -----------------------------------------------------------------------------
// The report on its own, without the menu and the form, for paper or a PDF. The
// address has the same values as the Reports page, and items=yes to show the items
// of the COGS view. Active admins and accounting users only.
//
// It shows the rows of the export, so it always holds the same as the Excel
// file. This page only reads data. It is outside the (protected) folder because
// everything in there gets the menu, so it checks the user itself.
// -----------------------------------------------------------------------------

import { cache } from 'react'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import PrintButton from '@/components/reports/print-button'
import PrintReport from '@/components/reports/print-report'
import { requireReportUser } from '@/lib/auth'
import { buildReportExport, exportTitle } from '@/lib/report-export'
import { roundingNote } from '@/lib/report-notes'
import { prepareReport } from '@/lib/report-output'
import { toRawParams, type RawSearchParams } from '@/lib/report-periods'
import { buildPrintLayout, readShowItems } from '@/lib/report-print'
import './print.css'

// Always work it out again, and never keep a copy: the numbers change, and only
// admins and accounting users may see them
export const dynamic = 'force-dynamic'

type Props = { searchParams: RawSearchParams }

// The title and the page need the same report. cache() runs it once for each
// request. It compares text, so the address goes in as text.
const prepare = cache(async (query: string) => {
  // Sends everyone else away before anything is read
  const profile = await requireReportUser()
  const params = toRawParams(new URLSearchParams(query))
  return prepareReport(params, profile.id, readShowItems(params).errors)
})

function queryOf(params: RawSearchParams): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    for (const text of Array.isArray(value) ? value : [value ?? '']) query.append(key, text)
  }
  return query.toString()
}

// The browser proposes the title as the name of the PDF
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const prepared = await prepare(queryOf(searchParams))
  return { title: prepared.type === 'report' ? exportTitle(prepared.report) : 'Print report — DL Inventory' }
}

export default async function PrintPage({ searchParams }: Props) {
  const query = queryOf(searchParams)
  const prepared = await prepare(query)
  if (prepared.type === 'redirect') {
    // Keep the choice for the items. It is checked at the new address.
    const items = new URLSearchParams(query).getAll('items').map((value) => `&items=${encodeURIComponent(value)}`)
    redirect(prepared.href.replace('/reports?', '/reports/print?') + items.join(''))
  }

  if (prepared.type === 'problem') {
    return (
      <main className="print-page">
        <div role="alert">
          {prepared.messages.map((message, i) => <p key={i} className="print-error">{message}</p>)}
        </div>
      </main>
    )
  }

  const { report, runAt, savedName, settings: { decimals }, settingsError } = prepared
  const { showItems } = readShowItems(searchParams)
  const layout = buildPrintLayout(buildReportExport(report, runAt, savedName, decimals), decimals, showItems)
  // The same address with the other choice for the items
  const other = new URLSearchParams(query)
  if (showItems) other.delete('items')
  else other.set('items', 'yes')
  return (
    <main className="print-page">
      <div className="print-toolbar space-y-2 rounded-lg border border-slate-300 p-3 font-sans text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <PrintButton />
          {/* A plain link, so the report is not already run before a click */}
          {layout.items !== null && (
            <a href={`/reports/print?${other.toString()}`} className="underline underline-offset-2">
              {layout.items === 'shown' ? 'Hide items' : 'Show items'}
            </a>
          )}
          <span>To save a PDF, choose Save as PDF as the destination.</span>
        </div>
        {settingsError !== null && <p role="alert">{settingsError}</p>}
      </div>
      <PrintReport layout={layout} decimals={decimals} roundingNote={roundingNote(report, decimals)} />
    </main>
  )
}
