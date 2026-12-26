// -----------------------------------------------------------------------------
// Movement View
// -----------------------------------------------------------------------------
// Arranges the results of lib/reports.ts as the Movement table: one row for each
// item, and for each period what came in, what went out and what was left. All
// amounts come from lib/reports.ts. This file only puts them in order, collects
// the notes below the table, and checks that the totals row adds up:
//
//   Opening + Received - Used + Adjustments + Cost change = Closing
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { headingFromPeriod, totalDollars, type ColumnHeading, type TotalDollars } from './inventory-value'
import type { PeriodType } from './report-periods'
import type { MovementRow, MovementTotals, PeriodReport } from './reports'

type Item = { id: string; sku: string; name: string; is_active: boolean }

// The six columns of each period, in the order they are shown
export const MOVEMENT_COLUMNS = [
  { key: 'opening', label: 'Opening' },
  { key: 'received', label: 'Received' },
  { key: 'used', label: 'Used' },
  { key: 'adjustments', label: 'Adjustments' },
  { key: 'costChange', label: 'Cost change' },
  { key: 'closing', label: 'Closing' },
] as const satisfies readonly { key: keyof MovementTotals['units']; label: string }[]

// How far Closing is from what the formula gives. Null means no difference was
// found, or that it could not be checked.
export type Difference = { units: number | null; dollars: number | null }

export type MovementPeriod = ColumnHeading & {
  totals: MovementTotals
  // ---- Problems, shown in red ----
  failedItems: (Difference & { sku: string })[]
  failedTotals: Difference | null // null when there is no problem in the totals row
  // ---- Notes below the table ----
  // What the dollar totals are off by because some items have unknown dollars.
  // Null when they add up, or when it is a problem instead.
  explainedDifference: number | null
  noCostItems: number // left out of at least one dollar total
  noCostSkus: string[]
  excludedItems: number
  excludedSkus: string[]
  firstCostSkus: string[] // not checked: the first cost came during the period
}

export type MovementViewRow = {
  itemId: string
  sku: string
  name: string
  cells: MovementRow[] // one for each period, in the same order
  isFailed: boolean // does not add up in at least one period
}

export type MovementView = {
  periods: MovementPeriod[]
  rows: MovementViewRow[]
  // The dollars of the total row of each period, in the same order. The checks
  // use the known dollars in MovementPeriod.totals instead.
  totals: Record<keyof MovementTotals['dollars'], TotalDollars>[]
  hasFailures: boolean
}

// ---- Checks ------------------------------------------------------------------

// What lib/reports.ts found for one item, or null if nothing failed
function failureOf({ unitCheck, dollarCheck }: MovementRow): Difference | null {
  if (unitCheck.status !== 'failed' && dollarCheck.status !== 'failed') return null
  return {
    units: unitCheck.status === 'failed' ? unitCheck.difference : null,
    dollars: dollarCheck.status === 'failed' ? dollarCheck.differenceInCents / 100 : null,
  }
}

// Does the totals row add up? Dollars are compared as whole cents. They cannot
// add up when an item is known in some columns and unknown in others, so then
// the difference is explained instead of reported as a problem.
export function checkTotals({ units, dollars, noCostItems }: MovementTotals): {
  failed: Difference | null
  explainedDifference: number | null
} {
  const difference = (amounts: Record<keyof typeof units, number>) =>
    amounts.closing -
    (amounts.opening + amounts.received - amounts.used + amounts.adjustments + amounts.costChange)

  const cents = { ...dollars }
  for (const { key } of MOVEMENT_COLUMNS) cents[key] = Math.round(dollars[key] * 100)

  const unitsOff = difference(units)
  const dollarsOff = difference(cents) / 100
  const isExplained = noCostItems > 0
  const failed: Difference = {
    units: unitsOff !== 0 ? unitsOff : null,
    dollars: dollarsOff !== 0 && !isExplained ? dollarsOff : null,
  }
  return {
    failed: failed.units !== null || failed.dollars !== null ? failed : null,
    explainedDifference: dollarsOff !== 0 && isExplained ? dollarsOff : null,
  }
}

// ---- The table ---------------------------------------------------------------

// The periods must already be oldest first, as lib/report-periods.ts gives them
export function buildMovementView(
  items: Item[],
  reports: PeriodReport[],
  type: PeriodType,
  fiscal = 1 // the first month of the fiscal year
): MovementView {
  const sorted = [...items].sort((a, b) => a.sku.localeCompare(b.sku))
  const rowsById = reports.map(({ movement }) => new Map(movement.rows.map((row) => [row.itemId, row])))

  const periods = reports.map((report, i): MovementPeriod => {
    const { totals } = report.movement
    // Every item of the period in the order of the table, also those left out of it.
    // lib/reports.ts returns every item it was given, so each one is there.
    const all = sorted.map((item) => ({ sku: item.sku, row: rowsById[i].get(item.id)! }))
    const skusWhere = (matches: (row: MovementRow) => boolean) =>
      all.filter(({ row }) => matches(row)).map(({ sku }) => sku)

    const { failed, explainedDifference } = checkTotals(totals)
    return {
      ...headingFromPeriod(report, type, fiscal),
      totals,
      failedItems: all.flatMap(({ sku, row }) => {
        const failure = failureOf(row)
        return failure ? [{ sku, ...failure }] : []
      }),
      failedTotals: failed,
      explainedDifference,
      noCostItems: totals.noCostItems,
      noCostSkus: skusWhere(
        (row) => !row.isExcluded && MOVEMENT_COLUMNS.some(({ key }) => row.dollars[key] === null)
      ),
      excludedItems: totals.excludedItems,
      excludedSkus: skusWhere((row) => row.isExcluded && row.hasStockOrActivity),
      firstCostSkus: skusWhere(
        ({ dollarCheck }) => dollarCheck.status === 'not_checked' && dollarCheck.reason === 'first_cost'
      ),
    }
  })

  const rows = sorted.flatMap((item): MovementViewRow[] => {
    const cells = rowsById.map((byItem) => byItem.get(item.id)!)
    // Leave out only items that are inactive and did nothing in any period
    if (!item.is_active && !cells.some((cell) => cell.hasStockOrActivity)) return []
    return [{
      itemId: item.id,
      sku: item.sku,
      name: item.name,
      cells,
      isFailed: cells.some((cell) => failureOf(cell) !== null),
    }]
  })

  return {
    periods,
    rows,
    totals: periods.map(({ totals }, i) =>
      Object.fromEntries(MOVEMENT_COLUMNS.map(({ key }) => [
        key,
        totalDollars(totals.dollars[key], rows.map(({ cells }) => ({
          dollars: cells[i].dollars[key], isExcluded: cells[i].isExcluded,
        }))),
      ])) as MovementView['totals'][number]
    ),
    hasFailures: periods.some((p) => p.failedItems.length > 0 || p.failedTotals !== null),
  }
}
