// -----------------------------------------------------------------------------
// Report as an Excel File (server only)
// -----------------------------------------------------------------------------
// Writes the rows of lib/report-export.ts as one sheet, with real numbers and
// dates that Excel can calculate with.
// -----------------------------------------------------------------------------

import writeExcelFile, { type Cell, type Feature, type FileContent } from 'write-excel-file/node'
import type { ExportCell, ExportRow, FileContent as FileRows, NumberKind } from './report-export'

// How Excel shows each kind of number. A negative one gets a minus sign.
const NUMBER_FORMATS: Record<NumberKind, string> = {
  units: '#,##0',
  dollars: '[$$-409]#,##0.00',
  unitCost: '[$$-409]#,##0.00##', // 2 to 4 decimals
  percent: '0.00%',
}
const DATE_FORMAT = 'mmm d, yyyy'

// Widths are in characters
const NUMBER_WIDTH = 16
const MIN_TEXT_WIDTH = 10
const MAX_TEXT_WIDTH = 45
const LINE_HEIGHT = 15 // in points

// The library describes frozen columns as if rows were frozen as well. This
// writes it the way Excel does, so Excel has nothing to complain about.
const FROZEN_COLUMNS_ONLY: Feature<FileContent | string> = {
  files: {
    transform: {
      'xl/worksheets/sheet{id}.xml': {
        transform: (xml) => xml.replace(/<pane ySplit="0" ([^>]*)activePane="bottomRight"/, '<pane $1activePane="topRight"'),
      },
    },
  },
}

// `isNumberColumn` puts words such as "No cost" on the right, below the numbers
function excelCell(
  cell: ExportCell, type: ExportRow['type'], isNumberColumn: boolean, headerHeight: number
): Cell {
  if (cell === null) return null
  const style = type === 'header' || type === 'total' ? { fontWeight: 'bold' as const } : {}
  switch (cell.kind) {
    case 'text':
      return {
        value: cell.value, type: String, ...style,
        ...(isNumberColumn ? { align: 'right' as const } : {}),
        // Column names are long, so they go over several lines
        ...(type === 'header' ? { wrap: true, alignVertical: 'top' as const, height: headerHeight } : {}),
      }
    case 'date':
      // The library reads the date in UTC, so no time zone can shift the day
      return { value: new Date(`${cell.value}T00:00:00Z`), type: Date, format: DATE_FORMAT, align: 'left' }
    default:
      return {
        // Excel stores 25% as 0.25
        value: cell.kind === 'percent' ? cell.value / 100 : cell.value,
        type: Number, format: NUMBER_FORMATS[cell.kind], ...style,
      }
  }
}

// Wide enough for the text in the table and for the names of the periods.
// Titles and notes are left out: they run on over the empty cells beside them.
function columnWidths(rows: ExportRow[]): number[] {
  const widths: number[] = []
  for (const { type, cells } of rows) {
    if (type === 'text') continue
    cells.forEach((cell, i) => {
      let width = MIN_TEXT_WIDTH
      if (cell !== null && cell.kind !== 'text') width = NUMBER_WIDTH
      else if (cell !== null && type !== 'header') width = Math.min(cell.value.length + 2, MAX_TEXT_WIDTH)
      widths[i] = Math.max(widths[i] ?? 0, width)
    })
  }
  return widths
}

export function writeXlsx({ title, rows, nameColumns }: FileRows): Promise<ArrayBuffer> {
  const widths = columnWidths(rows)

  // Room for the longest column name. Lines break between words, so each one
  // holds less than the full width.
  const headers = rows.find((row) => row.type === 'header')?.cells ?? []
  const headerLines = headers.map((cell, i) =>
    cell?.kind === 'text' ? Math.ceil(cell.value.length / (widths[i] * 0.7)) : 1
  )
  const headerHeight = Math.max(1, ...headerLines) * LINE_HEIGHT

  const isTable = (type: ExportRow['type']) => type === 'header' || type === 'item' || type === 'total'
  return writeExcelFile(
    rows.map(({ type, cells }) =>
      cells.map((cell, i) => excelCell(cell, type, isTable(type) && i >= nameColumns, headerHeight))
    ),
    { sheet: title, columns: widths.map((width) => ({ width })), stickyColumnsCount: nameColumns },
    { fontFamily: 'Calibri', fontSize: 11, features: [FROZEN_COLUMNS_ONLY] }
  ).toArrayBuffer()
}
