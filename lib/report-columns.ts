// -----------------------------------------------------------------------------
// Report Columns
// -----------------------------------------------------------------------------
// Which columns each report view has, and which of them are shown, in which
// order. SKU, Name and Report line are always first and are not in these lists.
//
// Nothing is calculated here. The checks of a report always use every column,
// also those that are not shown.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import type { ReportView } from './report-periods'

export const SHOWS = ['both', 'units', 'dollars'] as const
export type Show = (typeof SHOWS)[number]
export const SHOW_LABELS: Record<Show, string> = {
  both: 'Units and dollars', units: 'Units only', dollars: 'Dollars only',
}

type Column = {
  key: string
  label: string
  shows: readonly Show[] // the choices of "Show" that have this column
  // Compares the first and last period. It stands once, at the end of the table.
  isChange?: true
}

const ALWAYS = ['both', 'units', 'dollars'] as const
const WITH_UNITS = ['both', 'units'] as const
const WITH_DOLLARS = ['both', 'dollars'] as const
const ONLY_BOTH = ['both'] as const

// The columns of each view in their default order
export const VIEW_COLUMNS = {
  value: [
    { key: 'units', label: 'Units', shows: WITH_UNITS },
    { key: 'unitCost', label: 'Unit cost', shows: ONLY_BOTH },
    { key: 'value', label: 'Value', shows: WITH_DOLLARS },
    { key: 'changeUnits', label: 'Change in units', shows: WITH_UNITS, isChange: true },
    { key: 'changeValue', label: 'Change in value', shows: WITH_DOLLARS, isChange: true },
    { key: 'changePercent', label: 'Change %', shows: WITH_DOLLARS, isChange: true },
  ],
  // The keys are those of MOVEMENT_COLUMNS in lib/movement-view.ts
  movement: [
    { key: 'opening', label: 'Opening', shows: ALWAYS },
    { key: 'received', label: 'Received', shows: ALWAYS },
    { key: 'used', label: 'Used', shows: ALWAYS },
    { key: 'adjustments', label: 'Adjustments', shows: ALWAYS },
    { key: 'costChange', label: 'Cost change', shows: WITH_DOLLARS }, // moves no units
    { key: 'closing', label: 'Closing', shows: ALWAYS },
  ],
  cogs: [
    { key: 'units', label: 'Units', shows: WITH_UNITS },
    { key: 'unitCost', label: 'Unit cost', shows: ONLY_BOTH },
    { key: 'totalCost', label: 'Total cost', shows: WITH_DOLLARS },
  ],
} as const satisfies Record<ReportView, readonly Column[]>

export type ColumnKey<View extends ReportView = ReportView> = (typeof VIEW_COLUMNS)[View][number]['key']

const columnsOf = (view: ReportView): readonly Column[] => VIEW_COLUMNS[view]
const findColumn = (view: ReportView, key: string) => columnsOf(view).find((column) => column.key === key)

export const isColumn = (view: ReportView, key: string): key is ColumnKey => findColumn(view, key) !== undefined
export const isChangeColumn = (view: ReportView, key: string) => findColumn(view, key)?.isChange === true
export const columnLabel = (view: ReportView, key: string) => findColumn(view, key)?.label ?? key
export const defaultColumns = (view: ReportView) => columnsOf(view).map(({ key }) => key as ColumnKey)

// The change columns always come last. Otherwise the order stays as it is.
export function arrangeColumns(view: ReportView, keys: ColumnKey[]): ColumnKey[] {
  return [
    ...keys.filter((key) => !isChangeColumn(view, key)),
    ...keys.filter((key) => isChangeColumn(view, key)),
  ]
}

// The chosen columns the way the choices hold them: null for the default ones
export function chosenColumns(view: ReportView, keys: ColumnKey[]): ColumnKey[] | null {
  const arranged = arrangeColumns(view, keys)
  return arranged.join() === defaultColumns(view).join() ? null : arranged
}

// Every column in the order of the form. One that is not chosen stands behind the
// column that it follows by default.
export function orderForForm(view: ReportView, chosen: ColumnKey[] | null): ColumnKey[] {
  const all = defaultColumns(view)
  const order = [...(chosen ?? all)]
  all.forEach((key, i) => {
    if (!order.includes(key)) order.splice(i === 0 ? 0 : order.indexOf(all[i - 1]) + 1, 0, key)
  })
  return arrangeColumns(view, order)
}

// Move a column one place up or down. Change columns stay together, so nothing
// moves in or out of them.
export function moveColumn(view: ReportView, order: ColumnKey[], key: ColumnKey, step: -1 | 1): ColumnKey[] {
  const from = order.indexOf(key)
  const other = order[from + step]
  if (other === undefined || isChangeColumn(view, other) !== isChangeColumn(view, key)) return order
  const moved = [...order]
  moved[from] = other
  moved[from + step] = key
  return moved
}

// Can this column be shown at all? A change needs two periods or dates.
export function isAvailable(view: ReportView, key: string, show: Show, periodCount: number): boolean {
  const column = findColumn(view, key)
  return column !== undefined && column.shows.includes(show) && (!column.isChange || periodCount > 1)
}

// The columns of the table, in order
export function shownColumns(
  view: ReportView, chosen: ColumnKey[] | null, show: Show, periodCount: number
): ColumnKey[] {
  return arrangeColumns(view, chosen ?? defaultColumns(view))
    .filter((key) => isAvailable(view, key, show, periodCount))
}

// ---- The layout of a finished report -----------------------------------------

export type Layout = {
  show: Show
  columns: ColumnKey[]
  // The names of the periods or dates in the page address, in the order of the
  // table (see lib/report-sort.ts)
  periodIds: string[]
}

// Without a layout, a report has all its columns
export function layoutOf(view: ReportView, layout: Layout | undefined, periodCount: number): Layout {
  return layout ?? { show: 'both', columns: shownColumns(view, null, 'both', periodCount), periodIds: [] }
}
