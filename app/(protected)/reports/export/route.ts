// -----------------------------------------------------------------------------
// Export a Report
// -----------------------------------------------------------------------------
// Downloads the report as an Excel or CSV file. The address has the same values
// as the Reports page, plus format=xlsx or format=csv. Active admins and
// accounting users only. It only reads data.
//
// With saved=<id>, the file also has the name of that saved report.
//
// If anything is wrong, the answer is a short text and no file.
// -----------------------------------------------------------------------------

import type { NextRequest } from 'next/server'
import { requireReportUser } from '@/lib/auth'
import { writeCsv } from '@/lib/report-csv'
import { buildReportExport, exportFileName } from '@/lib/report-export'
import { prepareReport } from '@/lib/report-output'
import { toRawParams } from '@/lib/report-periods'
import { writeXlsx } from '@/lib/report-xlsx'

// Always work it out again, and never keep a copy: the numbers change, and only
// admins and accounting users may see them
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
  const profile = await requireReportUser()

  const search = request.nextUrl.searchParams
  const formats = search.getAll('format')
  const format = formats[0]
  if (formats.length !== 1 || (format !== 'xlsx' && format !== 'csv')) {
    return refuse(400, ['The export address must have one format: xlsx or csv.'])
  }

  const prepared = await prepareReport(toRawParams(search), profile.id)
  if (prepared.type === 'redirect') return refuse(400, ['The export address must have the choices of the report.'])
  if (prepared.type === 'problem') return refuse(prepared.isInvalid ? 400 : 500, prepared.messages)

  // Files always have the exact amounts, whatever the settings say
  const content = buildReportExport(prepared.report, prepared.runAt, prepared.savedName)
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
      'Content-Disposition': `attachment; filename="${exportFileName(prepared.report, format)}"`,
    },
  })
}
