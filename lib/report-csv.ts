// -----------------------------------------------------------------------------
// Report as a CSV File
// -----------------------------------------------------------------------------
// Writes the rows of lib/report-export.ts as text with commas between the cells.
// -----------------------------------------------------------------------------

import type { ExportCell, NumberKind, ReportExport } from './report-export'

// The number of decimals of each kind of number: at least, and at most
const DECIMALS: Record<NumberKind, [number, number]> = {
  units: [0, 0],
  dollars: [2, 2],
  unitCost: [2, 4], // the same as on the page
  percent: [2, 2],
}

function cellText(cell: ExportCell): string {
  if (cell === null) return ''
  switch (cell.kind) {
    case 'date': return cell.value
    case 'text': {
      // A spreadsheet would run text that starts like this as a formula. The
      // quote in front makes it plain text.
      const safe = /^[=+\-@\t\r\n]/.test(cell.value) ? `'${cell.value}` : cell.value
      // Quotes keep a comma or line break inside the cell. A quote is doubled.
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
    }
    default: {
      const [minimumFractionDigits, maximumFractionDigits] = DECIMALS[cell.kind]
      return cell.value.toLocaleString('en-US', {
        useGrouping: false, minimumFractionDigits, maximumFractionDigits,
      })
    }
  }
}

export function writeCsv({ rows }: ReportExport): string {
  // The invisible mark at the start tells Excel that the text is UTF-8
  return `\uFEFF${rows.map(({ cells }) => `${cells.map(cellText).join(',')}\r\n`).join('')}`
}
