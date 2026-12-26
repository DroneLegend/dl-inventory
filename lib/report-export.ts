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
import type { Change, ColumnHeading, ValueColumn, ValueRow, ValueView } from './inventory-value'
import { MOVEMENT_COLUMNS, type MovementView, type MovementViewRow } from './movement-view'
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
import type { MovementRow, Period } from './reports'

// ---- Types -------------------------------------------------------------------

// A report that is ready to be shown or exported. `ranges` holds the first and
// last date of each period, in the same order. For a date they are the same.
//   notice       which items the filters chose. Only with filters.
//   grouped      the same rows in groups. Only with grouping.
//   hiddenNote   how many empty items are hidden. Only when hiding them.
export type FinishedReport = { ranges: Period[]; notice?: string } & (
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
  title: string // the name of the view
  rows: ExportRow[]
  nameColumns: number // how many columns there are up to and including Name
}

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
}

// `runAt` is, for example, "Dec 24, 2026, 3:15 PM"
export function buildReportExport(report: FinishedReport, runAt: string): ReportExport {
  const title = VIEW_NAMES[report.kind]
  const table = buildTable(report)
  return {
    title,
    nameColumns: table.nameColumns,
    rows: [
      textRow('Drone Legends'),
      textRow(title),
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
      ...table.failures.map((failure) => textRow(`ERROR: ${failure}`)),
      EMPTY_ROW,
      { type: 'header', cells: table.header.map(text) },
      ...table.rows,
      EMPTY_ROW,
      ...table.notes.map((note) => textRow(note)),
    ],
  }
}

function buildTable(report: FinishedReport): Table {
  switch (report.kind) {
    case 'value': return finishItemTable(valueTable(report.columns, report.view, report.grouped), report)
    case 'movement': return finishItemTable(movementTable(report.view, report.grouped), report)
    case 'cogs': return cogsTable(report.view)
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
  { grouped, hiddenNote }: { grouped?: Grouped<unknown>; hiddenNote?: string }
): Table {
  const notes = [...table.notes, ...(hiddenNote !== undefined ? [hiddenNote] : [])]
  if (!groups || !grouped) return { ...table, notes, rows: [...items, total], nameColumns: 2 }

  return {
    ...table,
    notes,
    failures: [...table.failures, ...groupFailures(grouped.problems)],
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
  }
}

// Each column name for each period: "November 2026 Units", ...
const periodHeaders = (periods: ColumnHeading[], names: string[]) =>
  periods.flatMap((period) => names.map((name) => `${period.name} ${name}`))

// ---- Inventory value ---------------------------------------------------------

function valueTable(columns: ValueColumn[], view: ValueView, grouped?: Grouped<ValueGroup>): ItemTable {
  const { rows, totalChange, notes } = view

  // The three cells at the end of a row. There are none with only one period.
  function changeCells(change: Change | null, isExcluded: boolean): ExportCell[] {
    if (change === null) return []
    return [
      number('units', change.units),
      amount('dollars', change.value, isExcluded),
      change.percent === null ? text('n/a') : number('percent', change.percent),
    ]
  }

  const itemRow = (row: ValueRow): ExportRow => ({
    type: 'item',
    cells: [
      text(row.sku), text(row.name),
      ...row.cells.flatMap((cell) => [
        number('units', cell.units),
        amount('unitCost', cell.unitCost, cell.isExcluded),
        amount('dollars', cell.value, cell.isExcluded),
      ]),
      ...changeCells(row.change, row.isExcluded),
    ],
  })
  // A total has no unit cost, because it mixes different items
  const totalCells = ({ units, dollars }: Pick<Subtotal, 'units' | 'dollars'>, isExcluded: boolean) =>
    [number('units', units), null, amount('dollars', dollars, isExcluded)]

  const partlyKnown = partlyKnownNote(columns, view)
  return {
    periods: columns,
    failures: valueFailures(columns, view),
    header: [
      'SKU', 'Name',
      ...periodHeaders(columns, ['Units', 'Unit cost', 'Value']),
      ...(totalChange ? ['Change Units', 'Change Value', 'Change %'] : []),
    ],
    items: rows.map(itemRow),
    total: {
      type: 'total',
      cells: [
        text('Total'), null,
        ...columns.flatMap(({ totals }) => totalCells({ units: totals.units, dollars: totals.value }, false)),
        ...changeCells(totalChange, false),
      ],
    },
    groups: grouped?.groups.map((group) => ({
      name: group.name,
      items: group.rows.map(itemRow),
      subtotal: [
        ...group.cells.flatMap((cell) => totalCells(cell, group.isExcluded)),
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

function movementTable(view: MovementView, grouped?: Grouped<MovementGroup>): ItemTable {
  const { periods, rows } = view

  // Units and value of each column. A cost change moves no units, so it has
  // only a value.
  const columnNames = MOVEMENT_COLUMNS.flatMap(({ key, label }) =>
    key === 'costChange' ? [`${label} value`] : [`${label} units`, `${label} value`]
  )
  const periodCells = (subtotalOf: (key: MovementColumn) => Pick<Subtotal, 'units' | 'dollars'>, isExcluded: boolean) =>
    MOVEMENT_COLUMNS.flatMap(({ key }) => {
      const { units, dollars } = subtotalOf(key)
      const value = amount('dollars', dollars, isExcluded)
      return key === 'costChange' ? [value] : [number('units', units), value]
    })
  // One column of an item or of the totals row
  const columnOf = ({ units, dollars }: Pick<MovementRow, 'units' | 'dollars'>) =>
    (key: MovementColumn) => ({ units: units[key], dollars: dollars[key] })
  const itemRow = (row: MovementViewRow): ExportRow => ({
    type: 'item',
    cells: [
      text(row.sku), text(row.name),
      ...row.cells.flatMap((cell) => periodCells(columnOf(cell), cell.isExcluded)),
    ],
  })

  return {
    periods,
    failures: movementFailures(view),
    header: ['SKU', 'Name', ...periodHeaders(periods, columnNames)],
    items: rows.map(itemRow),
    total: {
      type: 'total',
      cells: [text('Total'), null, ...periods.flatMap(({ totals }) => periodCells(columnOf(totals), false))],
    },
    groups: grouped?.groups.map((group) => ({
      name: group.name,
      items: group.rows.map(itemRow),
      subtotal: group.cells.flatMap((cells) => periodCells((key) => cells[key], group.isExcluded)),
    })),
    notes: periods.flatMap((period) => {
      const { lines, warning } = movementNotes(period)
      return [period.name, ...lines, ...(warning !== null ? [warning] : [])]
    }),
  }
}

// ---- COGS by report line -----------------------------------------------------

// "Row type" lets a reader keep only one kind of row, so nothing is added twice
function cogsTable(view: CogsView): Table {
  const { periods, sections } = view
  const unclassified = unclassifiedNote(view)

  const rows = sections.flatMap((section): ExportRow[] => {
    // A cost change moves no units
    const isCostChange = section.key === 'costChange'
    const units = (count: number) => (isCostChange ? null : number('units', count))

    // A line or total. It has no unit cost, because it mixes different items.
    const lineCells = (cell: LineCell) => [
      units(cell.units),
      null,
      amount('dollars', cell.dollars, cell.isExcluded),
      number('units', cell.noCostItems),
    ]
    // One item. The count of items with no cost belongs to its line.
    const itemCells = (cell: ItemCell) => [
      units(cell.units),
      unitCost(cell, isCostChange),
      amount('dollars', cell.dollars, cell.isExcluded),
      null,
    ]

    return [
      ...section.lines.flatMap((line): ExportRow[] => [
        {
          type: 'item',
          cells: [text(section.title), text('Line'), text(line.name), null, null, ...line.cells.flatMap(lineCells)],
        },
        ...line.items.map((item): ExportRow => ({
          type: 'item',
          cells: [
            text(section.title), text('Item'), text(line.name), text(item.sku), text(item.name),
            ...item.cells.flatMap(itemCells),
          ],
        })),
      ]),
      {
        type: 'total',
        cells: [text(section.title), text('Section total'), null, null, null, ...section.totals.flatMap(lineCells)],
      },
    ]
  })

  return {
    periods,
    failures: cogsFailures(view),
    header: [
      'Section', 'Row type', 'Report line', 'SKU', 'Name',
      ...periodHeaders(periods, ['Units', 'Unit cost', 'Total cost', 'Items with no cost']),
    ],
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
export function exportFileName({ kind, ranges }: FinishedReport, extension: 'xlsx' | 'csv'): string {
  // 'YYYY-MM-DD' text sorts by date
  const first = ranges.map((range) => range.start).sort()[0]
  const last = ranges.map((range) => range.end).sort()[ranges.length - 1]
  const dates = first === last ? first : `${first} to ${last}`
  return `DL ${VIEW_NAMES[kind]} ${dates}.${extension}`
}
