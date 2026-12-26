// -----------------------------------------------------------------------------
// Export a Report
// -----------------------------------------------------------------------------
// Downloads the report as an Excel or CSV file. The address has the same values
// as the Reports page, plus format=xlsx or format=csv. Active admins only. It
// only reads data.
//
// With saved=<id>, the file also has the name of that saved report.
//
// If anything is wrong, the answer is a short text and no file.
// -----------------------------------------------------------------------------

import type { NextRequest } from 'next/server'
import { requireActiveAdmin } from '@/lib/auth'
import { todayInEastern } from '@/lib/dates'
import { writeCsv } from '@/lib/report-csv'
import { buildReportExport, exportFileName } from '@/lib/report-export'
import { toRawParams } from '@/lib/report-periods'
import { runReport } from '@/lib/report-run'
import { writeXlsx } from '@/lib/report-xlsx'
import { isChanged, openAddress, savedTitle } from '@/lib/saved-reports'
import { loadSavedReports } from '@/lib/saved-reports-data'

// Always work it out again, and never keep a copy: the numbers change, and only
// admins may see them
export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }

const CONTENT_TYPES = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
}

function refuse(status: 400 | 500, messages: string[]): Response {
  return new Response(messages.join('\n'), {
    status,
    headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

export async function GET(request: NextRequest) {
  // Sends everyone else away before anything is read
  const profile = await requireActiveAdmin()

  const search = request.nextUrl.searchParams
  const formats = search.getAll('format')
  const format = formats[0]
  if (formats.length !== 1 || (format !== 'xlsx' && format !== 'csv')) {
    return refuse(400, ['The export address must have one format: xlsx or csv.'])
  }

  const params = toRawParams(search)
  const today = todayInEastern()

  // The name of the saved report, if the address has one
  const { list } = params.saved === undefined ? { list: null } : await loadSavedReports(profile.id)
  const opening = openAddress(params, list, today)
  if (opening.type === 'redirect') return refuse(400, ['The export address must have the choices of the report.'])

  const run = await runReport(params, today, opening.problems)
  if (run.problem !== null) {
    return refuse(run.problem.type === 'invalid' ? 400 : 500, run.problem.messages)
  }

  const { saved } = opening
  const savedName = saved && savedTitle(saved.name, isChanged(saved, run.choices, run.options, today))
  const content = buildReportExport(run.report, run.runAt, savedName)
  let file: string | ArrayBuffer
  try {
    file = format === 'xlsx' ? await writeXlsx(content) : writeCsv(content)
  } catch (error) {
    console.error('Reports: could not write the export file', error)
    return refuse(500, ['The file could not be made. Try again.'])
  }

  return new Response(file, {
    headers: {
      ...NO_STORE,
      'Content-Type': CONTENT_TYPES[format],
      // "attachment" makes the browser download it instead of showing it
      'Content-Disposition': `attachment; filename="${exportFileName(run.report, format)}"`,
    },
  })
}
