// -----------------------------------------------------------------------------
// Report Print Layout
// -----------------------------------------------------------------------------
// Arranges the rows of lib/report-export.ts for paper: US Letter, landscape. If
// the columns are too wide for one page, they are divided into parts. Each part
// has all rows, and repeats the columns up to and including Name.
//
// The COGS view prints only its lines and section totals, unless the address says
// items=yes. That only leaves out rows and columns of the export.
//
// The widths are estimated from the text, a little too wide on purpose, because
// a number that does not fit would be cut off. Nothing is calculated here, and
// no browser is needed, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { formatDateOnly } from './dates'
import { formatUnitCost } from './costs'
import { formatDollars, formatUnits, type DollarDecimals } from './inventory-value'
import { columnLabel } from './report-columns'
import { COGS_ROW_TYPES, type ExportCell, type ExportRow, type ReportExport } from './report-export'
import type { RawSearchParams } from './report-periods'

// ---- Sizes, in points (72 points are one inch) -------------------------------
// app/(print)/reports/print/print.css uses the same page, font size and padding.

export const PAGE_WIDTH = 10 * 72 // 11 inches, minus half an inch on each side
const FONT_SIZE = 8
const PADDING = 7 // left and right of a cell together, and its line

// The widest a column with text may be. Longer text goes over several lines.
const MAX_TEXT_WIDTH = 80
const MAX_NAME_WIDTH = 130

// ---- Text --------------------------------------------------------------------

// Shown below a number of units in stock that is less than zero. On paper there
// is no red to show it.
export const NEGATIVE_STOCK = 'Negative stock'

// The text of a cell. Percentages and signs are those of the Excel file.
export function printText(cell: ExportCell, decimals: DollarDecimals): string {
  if (cell === null) return ''
  switch (cell.kind) {
    case 'text': return cell.value
    case 'date': return formatDateOnly(cell.value)
    case 'units': return formatUnits(cell.value)
    case 'dollars': return formatDollars(cell.value, false, decimals)
    case 'unitCost': return formatUnitCost(cell.value)
    case 'percent':
      return `${cell.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
  }
}

// About how wide a text is in bold Arial. Each value is at least the real one.
function textWidth(text: string): number {
  let width = 0
  for (const character of Array.from(text)) {
    if (/[.,:;'|!il ]/.test(character)) width += 0.34
    else if (/[-()ftjrI]/.test(character)) width += 0.39
    else if (/[0-9$]/.test(character)) width += 0.56
    else if (/[a-z]/.test(character)) width += /[mw]/.test(character) ? 0.89 : 0.62
    else if (/[A-Z<>+=&]/.test(character)) width += /[MW]/.test(character) ? 0.95 : 0.78
    else width += 1 // everything else, such as "%", "é" or another alphabet
  }
  return width * FONT_SIZE
}

const longestWord = (text: string) => Math.max(0, ...text.split(/\s+/).map(textWidth))

// ---- The items of the COGS view ----------------------------------------------

// Does the address of the print page ask for the items? Only "items=yes" does, and
// only the COGS view has it. It is not one of the choices of a report, so it is
// never saved with one.
export function readShowItems({ items, view }: RawSearchParams): { showItems: boolean; errors: string[] } {
  const refuse = (error: string) => ({ showItems: false, errors: [error] })
  if (items === undefined) return { showItems: false, errors: [] }
  if (Array.isArray(items)) return refuse('The page address has more than one choice for showing the items.')
  if (items !== 'yes') return refuse('The page address has an unknown choice for showing the items.')
  if (view !== 'cogs') return refuse('The page address has a choice for showing the items, which this view does not use.')
  return { showItems: true, errors: [] }
}

// ---- The layout --------------------------------------------------------------

// A line above or below the table
export type PrintLine = {
  type: 'brand' | 'title' | 'text' | 'heading' | 'error'
  text: string
}

export type PrintColumn = {
  position: number // in the rows of the export
  label: string // without the name of the period, which stands above it
  width: number
  isStock: boolean
}
export type PrintPart = {
  label: string | null // "Part 1 of 3", or null if there is only one
  names: PrintColumn[] // the columns before the periods, up to and including Name
  groups: { name: string; columns: PrintColumn[] }[]
}

// A row of the export, or one of the two that only the COGS view has:
//   section   the title of a section, in the first cell
//   line      a report line with its items below it
export type PrintRow = { type: ExportRow['type'] | 'section' | 'line'; cells: ExportCell[] }

export type PrintLayout = {
  above: PrintLine[]
  // Are the items of the COGS view shown? Null if there is nothing to choose:
  // in the other views, and if there is nothing to print without the items.
  items: 'shown' | 'hidden' | null
  parts: PrintPart[]
  // The rows in blocks that must stay together on one page: a total stays with
  // the row above it, and the title of a section with the row below it
  blocks: PrintRow[][]
  below: PrintLine[]
}

const sum = (columns: PrintColumn[]) => columns.reduce((total, { width }) => total + width, 0)

// `showItems` is only for the COGS view
export function buildPrintLayout(content: ReportExport, decimals: DollarDecimals, showItems = false): PrintLayout {
  const { rows, nameColumns } = content
  const isCogs = content.kind === 'cogs'
  const headerIndex = rows.findIndex(({ type }) => type === 'header')
  const header = rows[headerIndex].cells.map((cell) => printText(cell, decimals))

  // The columns after Name, without the name of their period. Without the items,
  // the unit cost is left out, because a line mixes different items.
  let next = nameColumns
  const periods = content.columnGroups.map(({ name, columns }) => ({
    name,
    columns: Array.from({ length: columns }, () => {
      const position = next++
      const full = header[position]
      return { position, label: full.startsWith(`${name} `) ? full.slice(name.length + 1) : full }
    }),
  }))
  const isForLines = ({ label }: { label: string }) => label !== columnLabel('cogs', 'unitCost')
  const canHide = isCogs && periods.some(({ columns }) => columns.some(isForLines))
  const onlyLines = canHide && !showItems

  const exportRows = rows.filter(({ type }) => type === 'item' || type === 'total')
  const tableRows = isCogs ? cogsRows(exportRows, onlyLines) : exportRows
  // The title of a section goes over the whole width, so it is not in a column
  const columnRows = tableRows.filter(({ type }) => type !== 'section')
  const textsOf = (position: number) => columnRows.map(({ cells }) => printText(cells[position] ?? null, decimals))

  // ---- The columns ----
  const isShownName = (position: number) =>
    !isCogs || (onlyLines ? position === REPORT_LINE : position !== SECTION)
  const names = header.slice(0, nameColumns).map((label, position): PrintColumn => {
    const widest = Math.max(textWidth(label), ...textsOf(position).map(textWidth))
    const limit = position === nameColumns - 1 || onlyLines ? MAX_NAME_WIDTH : MAX_TEXT_WIDTH
    return { position, label, width: Math.min(widest, limit) + PADDING, isStock: false }
  }).filter(({ position }) => isShownName(position))

  const groups = periods.map(({ name, columns: all }) => {
    const columns = all.filter((column) => !onlyLines || isForLines(column)).map(({ position, label }): PrintColumn => {
      const isStock = content.stockColumns.includes(position)
      const isNegative = isStock && columnRows.some(({ cells }) => isBelowZero(cells[position]))
      return {
        position, label, isStock,
        width: PADDING + Math.max(
          longestWord(label),
          isNegative ? longestWord(NEGATIVE_STOCK) : 0,
          ...textsOf(position).map(textWidth) // a number never goes over two lines
        ),
      }
    })
    // The name of the period must fit above its columns
    columns[0].width += Math.max(0, longestWord(name) + PADDING - sum(columns))
    return { name, columns }
  })

  return {
    above: rows.slice(0, headerIndex).flatMap((row, i) => printLine(row, i, content)),
    items: canHide ? (showItems ? 'shown' : 'hidden') : null,
    parts: divide(names, groups),
    blocks: keepTogether(tableRows),
    below: rows.slice(headerIndex + 1)
      .filter(({ type }) => type === 'text')
      .flatMap((row) => printLine(row, null, content)),
  }
}

// The positions of the first columns of the COGS view
const SECTION = 0
const ROW_TYPE = 1
const REPORT_LINE = 2

// The rows of the COGS view, with the title of each section once above its rows
function cogsRows(rows: ExportRow[], onlyLines: boolean): PrintRow[] {
  const result: PrintRow[] = []
  let current: string | null = null
  for (const { type, cells } of rows) {
    const section = printText(cells[SECTION], 2)
    const rowType = printText(cells[ROW_TYPE], 2)
    if (section !== current) result.push({ type: 'section', cells: [cells[SECTION]] })
    current = section

    if (!onlyLines) result.push({ type: rowType === COGS_ROW_TYPES.line ? 'line' : type, cells })
    // Without the column "Row type", a total says what it is in the first column
    else if (type === 'total') {
      result.push({ type, cells: cells.map((cell, i) => (i === REPORT_LINE ? cells[ROW_TYPE] : cell)) })
    } else if (rowType !== COGS_ROW_TYPES.item) result.push({ type, cells })
  }
  return result
}

export const isBelowZero = (cell: ExportCell | undefined) => cell?.kind === 'units' && cell.value < 0

// Put as many whole periods on a page as fit. A period that is too wide for one
// page gets parts of its own, and only then its columns are divided.
function divide(names: PrintColumn[], groups: PrintPart['groups']): PrintPart[] {
  const room = PAGE_WIDTH - sum(names)
  const parts: PrintPart['groups'][] = []
  let used = Infinity // the first period always starts a part

  for (const { name, columns } of groups) {
    if (sum(columns) <= room) {
      if (used + sum(columns) > room) {
        parts.push([])
        used = 0
      }
      parts[parts.length - 1].push({ name, columns })
      used += sum(columns)
      continue
    }
    let piece: PrintColumn[] = []
    for (const column of columns) {
      if (piece.length > 0 && sum(piece) + column.width > room) {
        parts.push([{ name, columns: piece }])
        piece = []
      }
      piece.push(column)
    }
    parts.push([{ name, columns: piece }])
    used = Infinity // the next period starts a new part
  }

  return parts.map((part, i) => ({
    label: parts.length > 1 ? `Part ${i + 1} of ${parts.length}` : null,
    names, groups: part,
  }))
}

function keepTogether(rows: PrintRow[]): PrintRow[][] {
  const blocks: PrintRow[][] = []
  rows.forEach((row, i) => {
    const isBelowTitle = rows[i - 1]?.type === 'section'
    if (blocks.length > 0 && (row.type === 'total' || isBelowTitle)) blocks[blocks.length - 1].push(row)
    else blocks.push([row])
  })
  return blocks
}

// One line of text. `index` is the position above the table, or null below it.
function printLine({ type, cells }: ExportRow, index: number | null, { headings }: ReportExport): PrintLine[] {
  if (type === 'empty') return []
  const [first, ...rest] = cells.map((cell) => printText(cell, 2)) // there are no amounts in these
  if (type === 'period') {
    const [start, end, ...toDate] = rest
    const dates = start === end ? start : `${start} to ${end}`
    // A single day is called by its date, so do not say it twice
    return [{ type: 'text', text: [first === dates ? first : `${first}: ${dates}`, ...toDate].join(', ') }]
  }
  const text = [first, ...rest].join(': ')
  if (index === 0) return [{ type: 'brand', text }]
  if (index === 1) return [{ type: 'title', text }]
  if (text.startsWith('ERROR: ')) return [{ type: 'error', text }]
  return [{ type: index === null && headings.includes(text) ? 'heading' : 'text', text }]
}
