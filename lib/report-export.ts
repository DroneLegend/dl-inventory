// -----------------------------------------------------------------------------
// Report Export
// -----------------------------------------------------------------------------
// Turns a finished report into one list of rows. lib/report-xlsx.ts and
// lib/report-csv.ts both write their file from that list, so the Excel and the
// CSV file always hold the same.
//
// Nothing is calculated here. Every number comes from the view that the page
// shows. There is no database code and no Excel code here, so it can be tested
// on its own.
// -----------------------------------------------------------------------------

import type { CogsView, ItemCell, LineCell } from './cogs-view'
import type { Change, ColumnHeading, DollarDecimals, ValueColumn, ValueRow, ValueView } from './inventory-value'
import { MOVEMENT_COLUMNS, type MovementView, type MovementViewRow } from './movement-view'
import { columnLabel, isChangeColumn, layoutOf, type Layout } from './report-columns'
import {
  cogsFailures,
  cogsLeftOutNotes,
  describeLeftOut,
  groupFailures,
  movementFailures,
  movementNotes,
  partlyKnownNote,
  SEPARATE_SECTIONS_NOTE,
  unclassifiedNote,
  valueFailures,
} from './report-notes'
import type { Grouped, MovementGroup, Subtotal, ValueGroup } from './report-groups'
import { VIEW_NAMES } from './report-periods'
import type { Period } from './reports'

// ---- Types -------------------------------------------------------------------

// A report that is ready to be shown or exported. `ranges` holds the first and
// last date of each period, in the same order. For a date they are the same.
//   layout       the columns to show, in order. Without it, all of them.
//   notice       which items the filters chose. Only with filters.
//   startNote    some periods are from before the reporting start date
//   grouped      the same rows in groups. Only with grouping.
//   hiddenNote   how many empty items are hidden. Only when hiding them.
export type FinishedReport = { ranges: Period[]; layout?: Layout; notice?: string; startNote?: string } & (
  | { kind: 'value'; columns: ValueColumn[]; view: ValueView; grouped?: Grouped<ValueGroup>; hiddenNote?: string }
  | { kind: 'movement'; view: MovementView; grouped?: Grouped<MovementGroup>; hiddenNote?: string }
  | { kind: 'cogs'; view: CogsView }
)

export type NumberKind = 'units' | 'dollars' | 'unitCost' | 'percent'
export type ExportCell =
  | { kind: 'text'; value: string }
  | { kind: 'date'; value: string } // 'YYYY-MM-DD'
  | { kind: NumberKind; value: number } // a percent of 25 means 25%
  | null // empty

export type ExportRow = {
  // text     a title, message or note
  // period   the name and dates of one period
  // header   the column names of the table
  // item     a row of the table
  // total    a total or subtotal row of the table
  // empty    nothing
  type: 'text' | 'period' | 'header' | 'item' | 'total' | 'empty'
  cells: ExportCell[]
}

export type ReportExport = {
  kind: FinishedReport['kind']
  title: string // the name of the view
  rows: ExportRow[]
  nameColumns: number // how many columns there are up to and including Name
  // For the print layout. The columns after Name belong to a period, or to the
  // change between periods. Their names in the header start with `name`.
  columnGroups: ColumnGroup[]
  stockColumns: number[] // positions of the columns with units in stock
  headings: string[] // the notes that are a heading of the notes below them
}
// What a file needs of it
export type FileContent = Pick<ReportExport, 'title' | 'rows' | 'nameColumns'>
export type ColumnGroup = { name: string; columns: number }

// ---- Cells -------------------------------------------------------------------

const text = (value: string): ExportCell => ({ kind: 'text', value })
const date = (value: string): ExportCell => ({ kind: 'date', value })
// Adding 0 turns "minus zero" into plain zero
const number = (kind: NumberKind, value: number): ExportCell => ({ kind, value: value + 0 })

// A dollar amount, or the word the page shows instead
function amount(kind: 'dollars' | 'unitCost', value: number | null, isExcluded: boolean): ExportCell {
  if (isExcluded) return text('Excluded')
  if (value === null) return text('No cost')
  return number(kind, value)
}

const textRow = (...values: string[]): ExportRow => ({ type: 'text', cells: values.map(text) })
const EMPTY_ROW: ExportRow = { type: 'empty', cells: [] }

// ---- The whole file ----------------------------------------------------------

// The parts that differ between the three views
type Table = {
  periods: ColumnHeading[]
  failures: string[]
  header: string[]
  rows: ExportRow[] // including the total rows
  notes: string[]
  nameColumns: number
  columnGroups: ColumnGroup[]
  stockColumns: number[]
  headings: string[]
}

// `runAt` is, for example, "Dec 24, 2026, 3:15 PM". `savedName` is the name of the
// saved report that is open, if there is one. `decimals` is only for amounts inside
// a sentence. The cells always hold the exact amount.
export function buildReportExport(
  report: FinishedReport, runAt: string, savedName: string | null = null, decimals: DollarDecimals = 2
): ReportExport {
  const title = VIEW_NAMES[report.kind]
  const table = buildTable(report, decimals)
  return {
    kind: report.kind,
    title,
    nameColumns: table.nameColumns,
    columnGroups: table.columnGroups,
    stockColumns: table.stockColumns,
    headings: table.headings,
    rows: [
      textRow('Drone Legends'),
      textRow(title),
      ...(savedName !== null ? [textRow('Saved report', savedName)] : []),
      textRow('Report run', `${runAt}, Eastern time`),
      ...table.periods.map((period, i): ExportRow => ({
        type: 'period',
        cells: [
          text(period.name),
          date(report.ranges[i].start),
          date(report.ranges[i].end),
          ...(period.isToDate ? [text('to date')] : []),
        ],
      })),
      ...(report.notice !== undefined ? [textRow(report.notice)] : []),
      ...(report.startNote !== undefined ? [textRow(report.startNote)] : []),
      ...table.failures.map((failure) => textRow(`ERROR: ${failure}`)),
      EMPTY_ROW,
      { type: 'header', cells: table.header.map(text) },
      ...table.rows,
      EMPTY_ROW,
      ...table.notes.map((note) => textRow(note)),
    ],
  }
}

function buildTable(report: FinishedReport, decimals: DollarDecimals): Table {
  const layout = layoutOf(report.kind, report.layout, report.ranges.length)
  switch (report.kind) {
    case 'value': return finishItemTable(valueTable(report.columns, report.view, layout, report.grouped), report, decimals)
    case 'movement': return finishItemTable(movementTable(report.view, layout, decimals, report.grouped), report, decimals)
    case 'cogs': return cogsTable(report.view, layout)
  }
}

// ---- Rows of items, with or without groups -----------------------------------

type ItemTable = Omit<Table, 'rows' | 'nameColumns'> & {
  items: ExportRow[]
  total: ExportRow
  // The groups, if there are any. The rows start with SKU and Name, like `items`.
  groups?: { name: string; items: ExportRow[]; subtotal: ExportCell[] }[]
}

// Put the rows in order. With groups, two columns come first: "Group" and "Row
// type", which lets a reader keep one kind of row, so nothing is added twice.
function finishItemTable(
  { items, total, groups, ...table }: ItemTable,
  { grouped, hiddenNote }: { grouped?: Grouped<unknown>; hiddenNote?: string },
  decimals: DollarDecimals
): Table {
  const notes = [...table.notes, ...(hiddenNote !== undefined ? [hiddenNote] : [])]
  if (!groups || !grouped) return { ...table, notes, rows: [...items, total], nameColumns: 2 }

  return {
    ...table,
    notes,
    failures: [...table.failures, ...groupFailures(grouped.problems, decimals)],
    header: ['Group', 'Row type', ...table.header],
    rows: [
      ...groups.flatMap((group): ExportRow[] => [
        ...group.items.map(({ type, cells }): ExportRow => ({
          type, cells: [text(group.name), text('Item'), ...cells],
        })),
        { type: 'total', cells: [text(group.name), text('Subtotal'), null, null, ...group.subtotal] },
      ]),
      // "Row type" already says that this is the total
      { type: 'total', cells: [null, text('Total'), null, ...total.cells.slice(1)] },
    ],
    nameColumns: 4,
    stockColumns: table.stockColumns.map((position) => position + 2), // after the two new columns
  }
}

// The positions of the columns with units in stock, given which of the columns
// of a period they are and how many columns stand before the first period
const stockPositions = (names: string[], stockNames: string[], periodCount: number, before: number) =>
  Array.from({ length: periodCount }, (_, i) => i).flatMap((i) =>
    names.flatMap((name, j) => (stockNames.includes(name) ? [before + i * names.length + j] : [])))

const periodGroups = (periods: ColumnHeading[], columns: number): ColumnGroup[] =>
  columns === 0 ? [] : periods.map(({ name }) => ({ name, columns }))

// Each column name for each period: "November 2026 Units", ...
const periodHeaders = (periods: ColumnHeading[], names: string[]) =>
  periods.flatMap((period) => names.map((name) => `${period.name} ${name}`))

// ---- Inventory value ---------------------------------------------------------

// The names of the columns. Those of a period get its name in front.
const VALUE_NAMES: Record<string, string> = {
  units: 'Units', unitCost: 'Unit cost', value: 'Value',
  changeUnits: 'Change Units', changeValue: 'Change Value', changePercent: 'Change %',
}

function valueTable(
  columns: ValueColumn[], view: ValueView, layout: Layout, grouped?: Grouped<ValueGroup>
): ItemTable {
  const { rows, totals, totalChange, notes } = view
  const periodKeys = layout.columns.filter((key) => !isChangeColumn('value', key))
  const changeKeys = layout.columns.filter((key) => isChangeColumn('value', key))

  // The cells of one period. A total has no unit cost (null), because it mixes
  // different items.
  const periodCells = (units: number, cost: ExportCell, value: number | null, isExcluded: boolean) =>
    periodKeys.map((key): ExportCell => {
      if (key === 'units') return number('units', units)
      return key === 'unitCost' ? cost : amount('dollars', value, isExcluded)
    })
  // The cells at the end of a row. There are none with only one period.
  const changeCells = (change: Change | null, isExcluded: boolean) =>
    change === null ? [] : changeKeys.map((key): ExportCell => {
      if (key === 'changeUnits') return number('units', change.units)
      if (key === 'changeValue') return amount('dollars', change.value, isExcluded)
      return change.percent === null ? text('n/a') : number('percent', change.percent)
    })

  const itemRow = (row: ValueRow): ExportRow => ({
    type: 'item',
    cells: [
      text(row.sku), text(row.name),
      ...row.cells.flatMap((cell) =>
        periodCells(cell.units, amount('unitCost', cell.unitCost, cell.isExcluded), cell.value, cell.isExcluded)),
      ...changeCells(row.change, row.isExcluded),
    ],
  })

  const partlyKnown = partlyKnownNote(columns, view)
  return {
    periods: columns,
    failures: valueFailures(columns, view),
    header: [
      'SKU', 'Name',
      ...periodHeaders(columns, periodKeys.map((key) => VALUE_NAMES[key])),
      ...(totalChange ? changeKeys.map((key) => VALUE_NAMES[key]) : []),
    ],
    columnGroups: [
      ...periodGroups(columns, periodKeys.length),
      ...(totalChange && changeKeys.length > 0 ? [{ name: 'Change', columns: changeKeys.length }] : []),
    ],
    stockColumns: stockPositions(periodKeys, ['units'], columns.length, 2),
    headings: [],
    items: rows.map(itemRow),
    total: {
      type: 'total',
      cells: [
        text('Total'), null,
        ...columns.flatMap((column, i) =>
          periodCells(column.totals.units, null, totals[i].dollars, totals[i].isExcluded)),
        ...changeCells(totalChange, totals.every((total) => total.isExcluded)),
      ],
    },
    groups: grouped?.groups.map((group) => ({
      name: group.name,
      items: group.rows.map(itemRow),
      subtotal: [
        ...group.cells.flatMap((cell) => periodCells(cell.units, null, cell.dollars, group.isExcluded)),
        ...changeCells(group.change && group.change.change, group.isExcluded),
      ],
    })),
    notes: [
      ...columns.map((column, i) => `${column.name}: ${describeLeftOut(notes[i])}`),
      ...(partlyKnown !== null ? [partlyKnown] : []),
    ],
  }
}

// ---- Movement ----------------------------------------------------------------

type MovementColumn = (typeof MOVEMENT_COLUMNS)[number]['key']

function movementTable(view: MovementView, layout: Layout, decimals: DollarDecimals, grouped?: Grouped<MovementGroup>): ItemTable {
  const { periods, rows, totals } = view
  const showUnits = layout.show !== 'dollars'
  const showDollars = layout.show !== 'units'
  const columns = layout.columns.flatMap((key) => MOVEMENT_COLUMNS.filter((column) => column.key === key))

  // Units and value of each column. A cost change moves no units, so it has
  // only a value.
  const hasUnits = (key: MovementColumn) => showUnits && key !== 'costChange'
  const columnNames = columns.flatMap(({ key, label }) => [
    ...(hasUnits(key) ? [`${label} units`] : []),
    ...(showDollars ? [`${label} value`] : []),
  ])
  const periodCells = (
    subtotalOf: (key: MovementColumn) => Pick<Subtotal, 'units' | 'dollars'>,
    isExcluded: (key: MovementColumn) => boolean
  ) =>
    columns.flatMap(({ key }) => {
      const { units, dollars } = subtotalOf(key)
      return [
        ...(hasUnits(key) ? [number('units', units)] : []),
        ...(showDollars ? [amount('dollars', dollars, isExcluded(key))] : []),
      ]
    })
  const itemRow = (row: MovementViewRow): ExportRow => ({
    type: 'item',
    cells: [
      text(row.sku), text(row.name),
      ...row.cells.flatMap((cell) =>
        periodCells((key) => ({ units: cell.units[key], dollars: cell.dollars[key] }), () => cell.isExcluded)),
    ],
  })

  return {
    periods,
    failures: movementFailures(view, decimals),
    header: ['SKU', 'Name', ...periodHeaders(periods, columnNames)],
    columnGroups: periodGroups(periods, columnNames.length),
    stockColumns: stockPositions(columnNames, ['Opening units', 'Closing units'], periods.length, 2),
    headings: periods.map((period) => period.name),
    items: rows.map(itemRow),
    total: {
      type: 'total',
      cells: [
        text('Total'), null,
        ...periods.flatMap((period, i) => periodCells(
          (key) => ({ units: period.totals.units[key], dollars: totals[i][key].dollars }),
          (key) => totals[i][key].isExcluded
        )),
      ],
    },
    groups: grouped?.groups.map((group) => ({
      name: group.name,
      items: group.rows.map(itemRow),
      subtotal: group.cells.flatMap((cells) => periodCells((key) => cells[key], () => group.isExcluded)),
    })),
    notes: periods.flatMap((period) => {
      const { lines, warning } = movementNotes(period, decimals)
      return [period.name, ...lines, ...(warning !== null ? [warning] : [])]
    }),
  }
}

// ---- COGS by report line -----------------------------------------------------

// "Row type" lets a reader keep only one kind of row, so nothing is added twice.
// The print layout uses these words to tell the rows apart.
export const COGS_ROW_TYPES = { line: 'Line', item: 'Item', total: 'Section total' } as const

function cogsTable(view: CogsView, layout: Layout): Table {
  const { periods, sections } = view
  // The count of items with no cost belongs to the dollars, so it comes and goes
  // with them. It is always the last column of a period.
  const hasDollars = layout.columns.some((key) => key === 'totalCost')
  const arrange = (units: ExportCell, cost: ExportCell, dollars: ExportCell, noCostItems: ExportCell) => [
    ...layout.columns.map((key) => (key === 'units' ? units : key === 'unitCost' ? cost : dollars)),
    ...(hasDollars ? [noCostItems] : []),
  ]
  const arrangeNames = [
    ...layout.columns.map((key) => columnLabel('cogs', key)),
    ...(hasDollars ? ['Items with no cost'] : []),
  ]
  const unclassified = unclassifiedNote(view)

  const rows = sections.flatMap((section): ExportRow[] => {
    // A cost change moves no units
    const isCostChange = section.key === 'costChange'
    const units = (count: number) => (isCostChange ? null : number('units', count))

    // A line or total. It has no unit cost, because it mixes different items.
    const lineCells = (cell: LineCell) => arrange(
      units(cell.units),
      null,
      amount('dollars', cell.dollars, cell.isExcluded),
      number('units', cell.noCostItems)
    )
    // One item. The count of items with no cost belongs to its line.
    const itemCells = (cell: ItemCell) => arrange(
      units(cell.units),
      unitCost(cell, isCostChange),
      amount('dollars', cell.dollars, cell.isExcluded),
      null
    )

    return [
      ...section.lines.flatMap((line): ExportRow[] => [
        {
          type: 'item',
          cells: [text(section.title), text(COGS_ROW_TYPES.line), text(line.name), null, null, ...line.cells.flatMap(lineCells)],
        },
        ...line.items.map((item): ExportRow => ({
          type: 'item',
          cells: [
            text(section.title), text(COGS_ROW_TYPES.item), text(line.name), text(item.sku), text(item.name),
            ...item.cells.flatMap(itemCells),
          ],
        })),
      ]),
      {
        type: 'total',
        cells: [text(section.title), text(COGS_ROW_TYPES.total), null, null, null, ...section.totals.flatMap(lineCells)],
      },
    ]
  })

  return {
    periods,
    failures: cogsFailures(view),
    header: [
      'Section', 'Row type', 'Report line', 'SKU', 'Name',
      ...periodHeaders(periods, arrangeNames),
    ],
    columnGroups: periodGroups(periods, arrangeNames.length),
    stockColumns: [], // only movements
    headings: cogsLeftOutNotes(view).map(({ heading }) => heading),
    rows,
    notes: [
      SEPARATE_SECTIONS_NOTE,
      ...(unclassified !== null ? [unclassified] : []),
      ...cogsLeftOutNotes(view).flatMap(({ heading, lines }) => [heading, ...lines]),
    ],
    nameColumns: 5,
  }
}

// The average unit cost of an item. Like on the page, it is empty for a cost
// change, and when the dollars are known but there are no units to divide by.
function unitCost({ dollars, averageUnitCost, isExcluded }: ItemCell, isCostChange: boolean): ExportCell {
  if (isCostChange || (dollars !== null && averageUnitCost === null)) return null
  return amount('unitCost', averageUnitCost, isExcluded)
}

// ---- File name ---------------------------------------------------------------

// Example: "DL Inventory value 2026-11-01 to 2026-12-26.xlsx". It holds only
// letters, digits, spaces and dashes, so every computer accepts it.
export function exportFileName(report: FinishedReport, extension: 'xlsx' | 'csv'): string {
  return `${exportTitle(report)}.${extension}`
}

// The same without its ending
export function exportTitle({ kind, ranges }: FinishedReport): string {
  // 'YYYY-MM-DD' text sorts by date
  const first = ranges.map((range) => range.start).sort()[0]
  const last = ranges.map((range) => range.end).sort()[ranges.length - 1]
  const dates = first === last ? first : `${first} to ${last}`
  return `DL ${VIEW_NAMES[kind]} ${dates}`
}
