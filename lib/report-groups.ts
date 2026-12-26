// -----------------------------------------------------------------------------
// Report Groups
// -----------------------------------------------------------------------------
// Puts the rows of the Inventory value and Movement tables in groups, with a
// subtotal for each group. Units and dollars come from the rows. This file only
// adds them up, as whole cents, like the totals in lib/reports.ts. Then it checks
// that the subtotals add up to the grand total.
//
// How to read the dollars of a subtotal:
//   a number                     the known dollars. 0 really means $0.00.
//   null, isExcluded is false    "No cost": nothing in the group has known dollars
//   null, isExcluded is true     every item in the group is left out of the value
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { calculateChange, type Change, type ValueColumn, type ValueRow, type ValueView } from './inventory-value'
import { MOVEMENT_COLUMNS, type MovementView, type MovementViewRow } from './movement-view'

export const GROUPINGS = ['item', 'line', 'source'] as const
export type Grouping = (typeof GROUPINGS)[number]
export const GROUPING_LABELS: Record<Grouping, string> = {
  item: 'Item', line: 'Product line', source: 'Source',
}

// The possible groups in order, and the one that each item belongs to
export type GroupPlan = {
  options: { value: string; label: string }[]
  groupOf: (itemId: string) => string
}

export type Subtotal = {
  units: number
  dollars: number | null
  noCostItems: number // items missing from the dollars, because they have no cost
}
type Group<Row> = {
  key: string
  name: string
  isExcluded: boolean // every item in it is excluded
  rows: Row[]
}
export type ValueGroup = Group<ValueRow> & {
  cells: Subtotal[] // one for each column, in the same order
  change: { change: Change; noCostItems: number } | null // null with only one column
}
type MovementColumn = (typeof MOVEMENT_COLUMNS)[number]['key']
export type MovementGroup = Group<MovementViewRow> & {
  cells: Record<MovementColumn, Subtotal>[] // one for each period, in the same order
}

// Where the subtotals do not add up, and what the grand total has beyond them
export type GroupProblem = { place: string; units: number | null; dollars: number | null }

export type Grouped<G> = { groups: G[]; problems: GroupProblem[] }

// ---- Adding up ---------------------------------------------------------------

const toCents = (dollars: number) => Math.round(dollars * 100)
const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0)
// Unknown dollars (null) are skipped
const sumCents = (amounts: (number | null)[]) =>
  sum(amounts.map((amount) => (amount === null ? 0 : toCents(amount))))

function addUp(entries: { units: number; dollars: number | null; isExcluded: boolean }[]): Subtotal {
  const isUnknown = entries.every((entry) => entry.dollars === null)
  return {
    units: sum(entries.map((entry) => entry.units)),
    dollars: isUnknown ? null : sumCents(entries.map((entry) => entry.dollars)) / 100,
    noCostItems: entries.filter((entry) => !entry.isExcluded && entry.dollars === null).length,
  }
}

function compare(
  place: string,
  subtotals: { units: number; dollars: number | null }[],
  total: { units: number; dollars: number }
): GroupProblem[] {
  const units = total.units - sum(subtotals.map((subtotal) => subtotal.units))
  const cents = toCents(total.dollars) - sumCents(subtotals.map((subtotal) => subtotal.dollars))
  if (units === 0 && cents === 0) return []
  return [{ place, units: units === 0 ? null : units, dollars: cents === 0 ? null : cents / 100 }]
}

// ---- Groups ------------------------------------------------------------------

// Only groups that have rows. The rows keep their order, which is by SKU.
function splitRows<Row extends { itemId: string }>(
  rows: Row[], { options, groupOf }: GroupPlan, isExcluded: (row: Row) => boolean
): Group<Row>[] {
  return options.flatMap(({ value, label }) => {
    const members = rows.filter((row) => groupOf(row.itemId) === value)
    if (members.length === 0) return []
    return [{ key: value, name: label, rows: members, isExcluded: members.every(isExcluded) }]
  })
}

export function groupValueRows(columns: ValueColumn[], view: ValueView, plan: GroupPlan): Grouped<ValueGroup> {
  const groups = splitRows(view.rows, plan, (row) => row.isExcluded).map((group): ValueGroup => {
    const cells = columns.map((_, i) =>
      addUp(group.rows.map(({ cells }) => ({ ...cells[i], dollars: cells[i].value })))
    )
    const asValue = ({ units, dollars }: Subtotal) => ({ units, value: dollars })
    return {
      ...group,
      cells,
      change: view.totalChange && {
        change: calculateChange(asValue(cells[0]), asValue(cells[cells.length - 1])),
        noCostItems: group.rows.filter((row) => !row.isExcluded && row.change?.value === null).length,
      },
    }
  })

  const problems = columns.flatMap(({ name, totals }, i) =>
    compare(name, groups.map((group) => group.cells[i]), { units: totals.units, dollars: totals.value })
  )
  if (view.totalChange) {
    // The change of the grand total is about known dollars, so compare it with
    // the known dollars of each group, also where the group itself says "No cost"
    const changes = groups.map(({ cells, change }) => ({
      units: change!.change.units,
      dollars: (sumCents([cells[cells.length - 1].dollars]) - sumCents([cells[0].dollars])) / 100,
    }))
    // The total row may say "No cost", so take the known dollars here as well
    const known = calculateChange(columns[0].totals, columns[columns.length - 1].totals)
    problems.push(...compare('Change', changes, { units: known.units, dollars: known.value ?? 0 }))
  }
  return { groups, problems }
}

export function groupMovementRows(view: MovementView, plan: GroupPlan): Grouped<MovementGroup> {
  const groups = splitRows(view.rows, plan, (row) => row.cells.every((cell) => cell.isExcluded))
    .map((group): MovementGroup => ({
      ...group,
      cells: view.periods.map((_, i) =>
        Object.fromEntries(MOVEMENT_COLUMNS.map(({ key }) => [
          key,
          addUp(group.rows.map(({ cells }) => ({
            units: cells[i].units[key], dollars: cells[i].dollars[key], isExcluded: cells[i].isExcluded,
          }))),
        ])) as Record<MovementColumn, Subtotal>
      ),
    }))

  const problems = view.periods.flatMap(({ name, totals }, i) =>
    MOVEMENT_COLUMNS.flatMap(({ key, label }) =>
      compare(`${name}, ${label}`, groups.map((group) => group.cells[i][key]), {
        units: totals.units[key], dollars: totals.dollars[key],
      })
    )
  )
  return { groups, problems }
}
