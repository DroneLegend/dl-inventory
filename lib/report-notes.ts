// -----------------------------------------------------------------------------
// Report Notes
// -----------------------------------------------------------------------------
// The sentences around the report tables: the message in the red box when
// numbers do not add up, and the notes below the table. The page and the
// exported files both take them from here, so they always say the same.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import type { CogsView } from './cogs-view'
import { formatDollars, formatUnits, type ColumnNotes, type DollarDecimals, type ValueColumn, type ValueView } from './inventory-value'
import type { Difference, MovementPeriod, MovementView } from './movement-view'
import type { FinishedReport } from './report-export'
import type { GroupProblem } from './report-groups'

// "1 item", "2 items"
const countItems = (count: number) => `${count} ${count === 1 ? 'item' : 'items'}`
// " (ABC-001, ABC-002)", or nothing without SKUs
const listSkus = (skus: string[]) => (skus.length > 0 ? ` (${skus.join(', ')})` : '')

// `decimals` is how the page and the print layout show dollar amounts. The files
// always have 2.

// ---- Settings ----------------------------------------------------------------

// Said once if a period or date starts before the reporting start date
export function startDateNote(ranges: { start: string }[], startDate: string | null): string | null {
  // 'YYYY-MM-DD' text sorts by date
  if (startDate === null || !ranges.some(({ start }) => start < startDate)) return null
  const [year, month, day] = startDate.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric',
  })
  return `Reporting starts on ${date}. Earlier periods can have missing costs.`
}

// Only if the report shows dollar amounts
export function roundingNote(report: FinishedReport, decimals: DollarDecimals): string | null {
  if (decimals !== 0) return null
  const { layout } = report
  const hasDollars = layout === undefined || (report.kind === 'movement'
    ? layout.show !== 'units'
    : layout.columns.some((key) => key === 'value' || key === 'changeValue' || key === 'totalCost'))
  return hasDollars
    ? 'Amounts are rounded to whole dollars, so totals can differ slightly from the sum of the rows.'
    : null
}

// Every "Failures" function returns the lines of the red box: first the message,
// then where the problem is. The list is empty when nothing failed.

// ---- Inventory value ---------------------------------------------------------

export function valueFailures(columns: ValueColumn[], { notes }: ValueView): string[] {
  const details = columns.flatMap((column, i) =>
    notes[i].failedSkus.length > 0 ? [`${column.name}: ${notes[i].failedSkus.join(', ')}`] : []
  )
  if (details.length === 0) return []
  return [
    'This report does not balance. The movements of these items do not add up to their closing balance, so do not rely on their numbers.',
    ...details,
  ]
}

// What the dollar totals of one period or date leave out. Example: "1 item has
// no cost (ABC-001). 1 item with stock or activity is excluded (MKT-002). They
// are not in the dollar totals."
export function describeLeftOut({ noCostItems, noCostSkus, excludedSkus }: ColumnNotes): string {
  const noCost =
    noCostItems === 0
      ? '0 items have no cost.'
      : `${noCostItems} ${noCostItems === 1 ? 'item has' : 'items have'} no cost (${noCostSkus.join(', ')}).`
  const excluded =
    excludedSkus.length === 0
      ? '0 items with stock or activity are excluded.'
      : `${excludedSkus.length} ${excludedSkus.length === 1 ? 'item' : 'items'} with stock or activity ${excludedSkus.length === 1 ? 'is' : 'are'} excluded (${excludedSkus.join(', ')}).`
  const count = noCostItems + excludedSkus.length
  if (count === 0) return `${noCost} ${excluded}`
  return `${noCost} ${excluded} ${count === 1 ? 'It is' : 'They are'} not in the dollar totals.`
}

// Why the change in the total is not only a change in stock, or null
export function partlyKnownNote(columns: ValueColumn[], { partlyKnownSkus }: ValueView): string | null {
  if (partlyKnownSkus.length === 0) return null
  const first = columns[0]
  const last = columns[columns.length - 1]
  return `The change in total value is not only a change in stock. These items have a known value in only one of ${first.name} and ${last.name}: ${partlyKnownSkus.join(', ')}.`
}

// ---- Movement ----------------------------------------------------------------

// Example: "units +5, dollars -$12.00"
function describeDifference({ units, dollars }: Difference, decimals: DollarDecimals): string {
  return [
    ...(units !== null ? [`units ${formatUnits(units, true)}`] : []),
    ...(dollars !== null ? [`dollars ${formatDollars(dollars, true, decimals)}`] : []),
  ].join(', ')
}

export function movementFailures({ periods, hasFailures }: MovementView, decimals: DollarDecimals = 2): string[] {
  if (!hasFailures) return []
  return [
    'This report does not balance, so do not rely on the numbers in red. Each difference is Closing minus what the formula gives.',
    ...periods.flatMap(({ name, failedItems, failedTotals }) => {
      const problems = [
        ...failedItems.map((item) => `${item.sku} (${describeDifference(item, decimals)})`),
        ...(failedTotals ? [`totals row (${describeDifference(failedTotals, decimals)})`] : []),
      ]
      return problems.length > 0 ? [`${name}: ${problems.join(', ')}`] : []
    }),
  ]
}

// The notes of one period. `warning` is null when the dollar totals add up.
export function movementNotes({
  noCostItems, noCostSkus, excludedItems, excludedSkus, firstCostSkus, explainedDifference,
}: MovementPeriod, decimals: DollarDecimals = 2): { lines: string[]; warning: string | null } {
  const firstCost = `${countItems(firstCostSkus.length)} with dollars not checked, because the first cost came during the period${listSkus(firstCostSkus)}.`
  return {
    lines: [
      `${countItems(noCostItems)} left out of at least one dollar total, because of no cost${listSkus(noCostSkus)}.`,
      `${countItems(excludedItems)} with stock or activity excluded from all dollar totals${listSkus(excludedSkus)}.`,
      firstCostSkus.length > 0 ? `${firstCost} The dollars from before that cost are not known.` : firstCost,
    ],
    warning:
      explainedDifference === null
        ? null
        : `The dollar totals do not add up, because the items with no cost are missing from some of them. Closing differs from the formula by ${formatDollars(explainedDifference, true, decimals)}.`,
  }
}

// ---- Groups ------------------------------------------------------------------

export function groupFailures(problems: GroupProblem[], decimals: DollarDecimals = 2): string[] {
  if (problems.length === 0) return []
  return [
    'The subtotals do not add up to the grand total, so do not rely on them. Each difference is the grand total minus the subtotals.',
    ...problems.map((problem) => `${problem.place}: ${describeDifference(problem, decimals)}`),
  ]
}

// ---- COGS by report line -----------------------------------------------------

export function cogsFailures({ periods, hasFailures }: CogsView): string[] {
  if (!hasFailures) return []
  return [
    'This report does not match the Movement view. Do not rely on the numbers of these items.',
    ...periods.flatMap((period) =>
      period.failures.map(({ name, skus }) => `${period.name}, ${name}: ${skus.join(', ')}`)
    ),
  ]
}

export const SEPARATE_SECTIONS_NOTE = 'The three sections are separate. No combined total is shown.'

// Only shown when there are unclassified entries, otherwise null
export function unclassifiedNote({ hasUnclassified }: CogsView): string | null {
  return hasUnclassified
    ? 'Unclassified entries have no kit type or reason, and can be corrected on the Transactions page.'
    : null
}

// The items that the dollar totals leave out. Periods that leave out nothing are
// not in the list.
export function cogsLeftOutNotes({ periods }: CogsView): { key: string; heading: string; lines: string[] }[] {
  return periods.flatMap((period) => {
    if (period.leftOut.length === 0) return []
    return [{
      key: period.key,
      heading: `${period.name}: these items are not in the dollar totals`,
      lines: period.leftOut.map(({ name, noCostSkus, excludedSkus }) =>
        `${name}: ${[
          ...(noCostSkus.length > 0 ? [`No cost: ${noCostSkus.join(', ')}.`] : []),
          ...(excludedSkus.length > 0 ? [`Excluded: ${excludedSkus.join(', ')}.`] : []),
        ].join(' ')}`
      ),
    }]
  })
}
