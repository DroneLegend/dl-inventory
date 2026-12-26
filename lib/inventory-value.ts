// -----------------------------------------------------------------------------
// Inventory Value View
// -----------------------------------------------------------------------------
// Arranges the results of lib/reports.ts as the Inventory value table: one row
// for each item, one column for each period or date, and the change from the
// first column to the last. Units, costs and values come from lib/reports.ts.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { formatDateOnly } from './dates'
import { periodHeading, type PeriodType } from './report-periods'
import type { BalanceRow, DateBalances, PeriodReport } from './reports'

type Item = { id: string; sku: string; name: string; is_active: boolean }

// What stands above one period or date. Both report tables use it.
export type ColumnHeading = {
  key: string
  name: string // "December 2026"
  dates: string | null // "Dec 1 to Dec 24", or null if the name says it all
  isToDate: boolean
}

// One period or date, with every item's balance at its end
export type ValueColumn = ColumnHeading & {
  balances: BalanceRow[]
  totals: { units: number; value: number } // known dollars only
  noCostItems: number
  // Excluded items with stock, or in a period also those with any activity
  excludedItemIds: string[]
  // Items whose movements do not add up to their closing balance
  failedItemIds: string[]
}

export type Change = {
  units: number
  value: number | null // null when either value is unknown
  percent: number | null // null when it cannot be worked out ("n/a")
}

export type ValueRow = {
  itemId: string
  sku: string
  name: string
  isExcluded: boolean
  cells: BalanceRow[] // one for each column, in the same order
  change: Change | null // null when there is only one column
}

// The dollars of a total row. `dollars` is null when no item has known dollars.
// Then the row says "Excluded" if all items are excluded, otherwise "No cost".
export type TotalDollars = { dollars: number | null; isExcluded: boolean }

export type ColumnNotes = {
  noCostItems: number
  noCostSkus: string[]
  excludedSkus: string[]
  failedSkus: string[]
}

export type ValueView = {
  rows: ValueRow[]
  // The total row of each column, in the same order. The checks use the known
  // dollars in ValueColumn.totals instead.
  totals: TotalDollars[]
  totalChange: Change | null
  notes: ColumnNotes[] // one for each column, in the same order
  // Items with a known value in only one of the first and last columns. The
  // change in the total includes their whole value, which is not a real change.
  partlyKnownSkus: string[]
}

// ---- Columns -----------------------------------------------------------------

export function headingFromPeriod(
  { start, end, isToDate }: Pick<PeriodReport, 'start' | 'end' | 'isToDate'>,
  type: PeriodType,
  fiscal = 1 // the first month of the fiscal year
): ColumnHeading {
  return { key: `${start}_${end}`, ...periodHeading(type, { start, end }, fiscal), isToDate }
}

// Each period, with the balances at its end
export function columnsFromPeriods(reports: PeriodReport[], type: PeriodType, fiscal = 1): ValueColumn[] {
  return reports.map(({ movement: { rows, totals }, ...period }) => ({
    ...headingFromPeriod(period, type, fiscal),
    balances: rows.map((row) => ({
      itemId: row.itemId,
      isExcluded: row.isExcluded,
      units: row.units.closing,
      unitCost: row.closingUnitCost,
      value: row.dollars.closing,
    })),
    totals: { units: totals.units.closing, value: totals.dollars.closing },
    // Only the closing value counts here. totals.noCostItems also counts items
    // whose cost was missing only earlier in the period.
    noCostItems: totals.noCostItemsByColumn.closing,
    excludedItemIds: rows
      .filter((row) => row.isExcluded && row.hasStockOrActivity)
      .map((row) => row.itemId),
    failedItemIds: rows
      .filter((row) => row.unitCheck.status === 'failed' || row.dollarCheck.status === 'failed')
      .map((row) => row.itemId),
  }))
}

// Each date, with the balances at the end of that day
export function columnsFromDates(balances: DateBalances[]): ValueColumn[] {
  return balances.map(({ date, rows, totals }) => ({
    key: date,
    name: formatDateOnly(date),
    dates: null,
    isToDate: false,
    balances: rows,
    totals: { units: totals.units, value: totals.value },
    noCostItems: totals.noCostItems,
    excludedItemIds: rows.filter((row) => row.isExcluded && row.units !== 0).map((row) => row.itemId),
    failedItemIds: [], // there are no movements to check
  }))
}

// ---- Changes -----------------------------------------------------------------

// The change from the first to the last column. The percentage is about value.
export function calculateChange(
  first: { units: number; value: number | null },
  last: { units: number; value: number | null }
): Change {
  const units = last.units - first.units
  if (first.value === null || last.value === null) return { units, value: null, percent: null }
  // Subtract whole cents, so the result is exact
  const value = (Math.round(last.value * 100) - Math.round(first.value * 100)) / 100
  // A percentage of zero, or of a negative value, has no useful meaning
  return { units, value, percent: first.value > 0 ? (value / first.value) * 100 : null }
}

// ---- Totals ------------------------------------------------------------------

// `known` is the sum of the known dollars of these items. When nothing is known
// that sum is zero, which must not look like a real $0.00. This is the same rule
// as for the subtotals in lib/report-groups.ts.
export function totalDollars(
  known: number,
  items: { dollars: number | null; isExcluded: boolean }[]
): TotalDollars {
  const isUnknown = items.length > 0 && items.every((item) => item.dollars === null)
  return { dollars: isUnknown ? null : known, isExcluded: isUnknown && items.every((item) => item.isExcluded) }
}

// ---- The table ---------------------------------------------------------------

export function buildValueView(items: Item[], columns: ValueColumn[]): ValueView {
  const sorted = [...items].sort((a, b) => a.sku.localeCompare(b.sku))
  const balances = columns.map((column) => new Map(column.balances.map((b) => [b.itemId, b])))
  const hasChange = columns.length > 1

  const allRows = sorted.map((item) => {
    // lib/reports.ts returns every item it was given, so each one is there
    const cells = balances.map((byItem) => byItem.get(item.id)!)
    return {
      isActive: item.is_active,
      row: {
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        isExcluded: cells.some((cell) => cell.isExcluded),
        cells,
        change: hasChange ? calculateChange(cells[0], cells[cells.length - 1]) : null,
      },
    }
  })

  // The SKUs of the items that match, in the order of the table
  const skusWhere = (matches: (itemId: string) => boolean) =>
    sorted.filter((item) => matches(item.id)).map((item) => item.sku)

  // Leave out only items that are inactive and have no units in any column
  const rows = allRows
    .filter(({ isActive, row }) => isActive || row.cells.some((cell) => cell.units !== 0))
    .map(({ row }) => row)
  const totals = columns.map((column, i) =>
    totalDollars(column.totals.value, rows.map(({ cells }) => ({
      dollars: cells[i].value, isExcluded: cells[i].isExcluded,
    })))
  )
  const totalOf = (i: number) => ({ units: columns[i].totals.units, value: totals[i].dollars })

  return {
    rows,
    totals,
    totalChange: hasChange ? calculateChange(totalOf(0), totalOf(columns.length - 1)) : null,
    notes: columns.map((column, i) => ({
      noCostItems: column.noCostItems,
      noCostSkus: skusWhere((id) => {
        const { isExcluded, value } = balances[i].get(id)!
        return !isExcluded && value === null
      }),
      excludedSkus: skusWhere((id) => column.excludedItemIds.includes(id)),
      failedSkus: skusWhere((id) => column.failedItemIds.includes(id)),
    })),
    partlyKnownSkus: hasChange
      ? allRows
          .filter(({ row: { isExcluded, cells } }) =>
            !isExcluded && (cells[0].value === null) !== (cells[cells.length - 1].value === null))
          .map(({ row }) => row.sku)
      : [],
  }
}

// ---- Formatting --------------------------------------------------------------
// Adding 0 turns "minus zero" into plain zero, which would show as "-$0.00".
// With showSign, an increase gets a plus sign.

const signDisplay = (showSign: boolean) => (showSign ? 'exceptZero' : 'auto')

export function formatUnits(units: number, showSign = false): string {
  return (units + 0).toLocaleString('en-US', { signDisplay: signDisplay(showSign) })
}

// With 0 decimals, an amount that would look like zero but is not says "<$1"
export type DollarDecimals = 0 | 2
export function formatDollars(dollars: number, showSign = false, decimals: DollarDecimals = 2): string {
  // Every amount is in whole cents. Rounding to them first removes the tiny
  // leftovers of adding and subtracting, which are not a real amount.
  const amount = decimals === 0 ? Math.round(dollars * 100) / 100 : dollars
  if (decimals === 0 && amount !== 0 && Math.abs(amount) < 0.5) return amount < 0 ? '-<$1' : '<$1'
  return (amount + 0).toLocaleString('en-US', {
    style: 'currency', currency: 'USD', signDisplay: signDisplay(showSign),
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  })
}

export function formatPercent(percent: number | null): string {
  if (percent === null) return 'n/a'
  const number = percent.toLocaleString('en-US', {
    minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero',
  })
  return `${number}%`
}
