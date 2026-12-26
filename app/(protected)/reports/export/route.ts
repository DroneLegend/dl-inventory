// -----------------------------------------------------------------------------
// Export a Report
// -----------------------------------------------------------------------------
// Downloads the report as an Excel or CSV file. The address has the same values
// as the Reports page, plus format=xlsx or format=csv. Active admins only. It
// only reads data.
//
// If anything is wrong, the answer is a short text and no file.
// -----------------------------------------------------------------------------

import type { NextRequest } from 'next/server'
import { requireActiveAdmin } from '@/lib/auth'
import { writeCsv } from '@/lib/report-csv'
import { buildReportExport, exportFileName } from '@/lib/report-export'
import type { RawSearchParams } from '@/lib/report-periods'
import { runReport } from '@/lib/report-run'
import { writeXlsx } from '@/lib/report-xlsx'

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
  await requireActiveAdmin()

  const search = request.nextUrl.searchParams
  const formats = search.getAll('format')
  const format = formats[0]
  if (formats.length !== 1 || (format !== 'xlsx' && format !== 'csv')) {
    return refuse(400, ['The export address must have one format: xlsx or csv.'])
  }

  // The same shape that Next.js gives the page: a repeated value is a list
  const params: RawSearchParams = {}
  for (const key of Array.from(search.keys())) {
    const values = search.getAll(key)
    params[key] = values.length > 1 ? values : values[0]
  }

  const run = await runReport(params)
  if (run.problem !== null) {
    return refuse(run.problem.type === 'invalid' ? 400 : 500, run.problem.messages)
  }

  const content = buildReportExport(run.report, run.runAt)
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
