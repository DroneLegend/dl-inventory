// -----------------------------------------------------------------------------
// Report Sorting
// -----------------------------------------------------------------------------
// Puts the rows of a finished view in another order. It never changes a number.
//
// The rows arrive sorted by SKU. Sorting keeps the order of equal rows, so equal
// values stay sorted by SKU. A cell without a number ("No cost", "Excluded",
// "n/a" or empty) always comes last, in both directions.
//
// In the page address a sorting looks like this:
//   sku_asc                                  a column that is there once
//   units_desc_2026-12-01..2026-12-31        a column of one period
//   units_desc_2026-12-24                    a column of one date
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import type { CogsLine, CogsView } from './cogs-view'
import type { ValueRow } from './inventory-value'
import type { MovementViewRow } from './movement-view'
import { isChangeColumn, isColumn, type ColumnKey, type Show } from './report-columns'
import type { ReportView } from './report-periods'

export type SortDirection = 'asc' | 'desc'
export type SortKey = 'line' | 'sku' | 'name' | ColumnKey
export type Sort = {
  key: SortKey
  period: string | null // the id of a period or date; null for a column that is there once
  direction: SortDirection
}

// ---- The choice --------------------------------------------------------------

// The text columns at the start of each view
const isTextColumn = (view: ReportView, key: string): key is 'line' | 'sku' | 'name' =>
  key === 'sku' || key === 'name' || (key === 'line' && view === 'cogs')

// How a period is called in the address. It uses the last day of the whole
// period, not today, so a bookmark also works tomorrow.
export const periodId = ({ start, end }: { start: string; end: string }) => `${start}..${end}`

export function sortText({ key, period, direction }: Sort): string {
  return [key, direction, ...(period !== null ? [period] : [])].join('_')
}

// Read a sorting from the address. Returns null if it is not a valid one.
export function parseSort(view: ReportView, text: string): Sort | null {
  const match = text.match(/^([a-z]+)_(asc|desc)(?:_(\d{4}-\d{2}-\d{2}(?:\.\.\d{4}-\d{2}-\d{2})?))?$/i)
  if (!match) return null
  const [, key, direction, period = null] = match
  if (!isTextColumn(view, key) && !isColumn(view, key)) return null
  // Only the columns that are repeated for each period need to say which one
  const isRepeated = !isTextColumn(view, key) && !isChangeColumn(view, key)
  if (isRepeated !== (period !== null)) return null
  // The pattern ignores capital letters because of the keys, not for this
  if (direction !== 'asc' && direction !== 'desc') return null
  return { key, period, direction }
}

// The sorting, or null (the default order) if its column is not in the table
export function usableSort(
  view: ReportView, sort: Sort | null, columns: ColumnKey[], periodIds: string[]
): Sort | null {
  if (sort === null) return null
  const { key, period } = sort
  const isShown = isTextColumn(view, key) || columns.includes(key)
  return isShown && (period === null || periodIds.includes(period)) ? sort : null
}

// What a click on a heading does: the first click sorts, the second one turns it
// around, and the third one goes back to the default order (null)
export function nextSort(view: ReportView, sort: Sort | null, key: SortKey, period: string | null): Sort | null {
  const first: SortDirection = isTextColumn(view, key) ? 'asc' : 'desc'
  const direction = directionOf(sort, key, period)
  if (direction === null) return { key, period, direction: first }
  if (direction === first) return { key, period, direction: first === 'asc' ? 'desc' : 'asc' }
  return null
}

// The direction in which this column is sorted now, or null
export function directionOf(sort: Sort | null, key: SortKey, period: string | null): SortDirection | null {
  return sort !== null && sort.key === key && sort.period === period ? sort.direction : null
}

// ---- Sorting rows ------------------------------------------------------------

type SortValue = string | number | null

// JavaScript's sort keeps the order of equal rows
function sortRows<Row>(rows: Row[], direction: SortDirection, valueOf: (row: Row) => SortValue): Row[] {
  const sign = direction === 'asc' ? 1 : -1
  return [...rows].sort((rowA, rowB) => {
    const a = valueOf(rowA)
    const b = valueOf(rowB)
    if (a === null || b === null) return (a === null ? 1 : 0) - (b === null ? 1 : 0)
    if (typeof a === 'string' && typeof b === 'string') return sign * a.localeCompare(b)
    return sign * (Number(a) - Number(b))
  })
}

export function sortValueRows(rows: ValueRow[], sort: Sort | null, periodIds: string[]): ValueRow[] {
  if (sort === null) return rows
  const i = periodIds.indexOf(sort.period ?? '')
  return sortRows(rows, sort.direction, (row) => {
    switch (sort.key) {
      case 'sku': return row.sku
      case 'name': return row.name
      case 'units': return row.cells[i].units
      case 'unitCost': return row.cells[i].unitCost
      case 'value': return row.cells[i].value
      case 'changeUnits': return row.change?.units ?? null
      case 'changeValue': return row.change?.value ?? null
      case 'changePercent': return row.change?.percent ?? null
      default: return null
    }
  })
}

// By dollars when they are shown, otherwise by units
export function sortMovementRows(
  rows: MovementViewRow[], sort: Sort | null, periodIds: string[], show: Show
): MovementViewRow[] {
  if (sort === null) return rows
  const i = periodIds.indexOf(sort.period ?? '')
  return sortRows(rows, sort.direction, (row) => {
    switch (sort.key) {
      case 'sku': return row.sku
      case 'name': return row.name
      case 'opening':
      case 'received':
      case 'used':
      case 'adjustments':
      case 'costChange':
      case 'closing':
        return row.cells[i][show === 'units' ? 'units' : 'dollars'][sort.key]
      default: return null
    }
  })
}

// Sorts the lines within each section, and the items within each line. A line has
// no SKU, item name or unit cost, so then the lines keep their default order.
export function sortCogsView(view: CogsView, sort: Sort | null, periodIds: string[]): CogsView {
  if (sort === null) return view
  const { key, direction } = sort
  const i = periodIds.indexOf(sort.period ?? '')

  return {
    ...view,
    sections: view.sections.map((section) => {
      // A cost change moves no units, so those cells are empty
      const hasUnits = section.key !== 'costChange'
      const amountOf = ({ units, dollars }: { units: number; dollars: number | null }) => {
        if (key === 'totalCost') return dollars
        return key === 'units' && hasUnits ? units : null
      }
      const lines = section.lines.map((line): CogsLine => ({
        ...line,
        items: sortRows(line.items, direction, (item) => {
          if (key === 'sku') return item.sku
          if (key === 'name') return item.name
          if (key === 'line') return null
          if (key === 'unitCost') return hasUnits ? item.cells[i].averageUnitCost : null
          return amountOf(item.cells[i])
        }),
      }))
      const sorted = sortRows(lines, direction, (line) => {
        if (key === 'line') return line.name
        return key === 'sku' || key === 'name' ? null : amountOf(line.cells[i])
      })
      return {
        ...section,
        // Unclassified stays last, because it is work that is left to do
        lines: [...sorted.filter((line) => !line.isUnclassified), ...sorted.filter((line) => line.isUnclassified)],
      }
    }),
  }
}
