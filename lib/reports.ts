// -----------------------------------------------------------------------------
// Inventory Comparison Reports: Calculation
// -----------------------------------------------------------------------------
// Works out the numbers behind the Stage 3 reports in
// docs/INVENTORY_REPORTING_SPEC.md: movement per period, cost of goods sold by
// report line, and balances on chosen dates.
//
// This file does no cost math. Each item is replayed once by lib/costs.ts, and
// everything here is read from the movements that come back. Dollars are added
// as whole cents, so totals are exact.
//
// How to read a dollar value in the results:
//   a number                     a known amount. 0 really means $0.00.
//   null, isExcluded is false    "No cost": there are units without a known cost
//   null, isExcluded is true     the item is left out of inventory value
//
// There is no database code here, so it can be tested on its own. The caller
// must pass in every transaction and cost, not just those inside the periods.
// -----------------------------------------------------------------------------

import {
  calculateAllItemCosts,
  type CostChange,
  type CostMovement,
  type CostTransaction,
  type ReceiptCost,
} from './costs'
import { formatDateOnly, validateCalendarDate } from './dates'

export const MAX_PERIODS = 12

// The report line for anything without a known kit type or reason
export const UNCLASSIFIED = 'Unclassified'

// ---- Input -------------------------------------------------------------------

export type ReportTransaction = CostTransaction & {
  transaction_type: string
  kit_type_id: string | null
  reason_id: string | null
}
export type ReportItem = { id: string; exclude_from_value: boolean }
export type ReportLineSource = { id: string; report_line: string } // a reason or kit type
export type Period = { start: string; end: string } // 'YYYY-MM-DD', both inclusive

type InventoryData = {
  // The items to report on. Transactions of any other item are ignored.
  items: ReportItem[]
  transactions: ReportTransaction[]
  costChanges: CostChange[]
  receiptCosts: ReceiptCost[]
  today: string // 'YYYY-MM-DD' in Eastern time. Nothing after it is counted.
}
export type ReportInput = InventoryData & {
  reasons: ReportLineSource[] // including retired ones
  kitTypes: ReportLineSource[] // including retired ones
  periods: Period[]
}
export type BalanceInput = InventoryData & { dates: string[] }

// ---- Output: movement --------------------------------------------------------

// The columns of the movement view, in order. They must satisfy:
//   opening + received - used + adjustments + costChange = closing
const COLUMNS = ['opening', 'received', 'used', 'adjustments', 'costChange', 'closing'] as const
type Column = (typeof COLUMNS)[number]

// The difference is what the closing balance holds beyond what the other
// columns add up to
export type UnitCheck = { status: 'ok' } | { status: 'failed'; difference: number }
export type DollarCheck =
  | { status: 'ok' }
  | { status: 'failed'; differenceInCents: number }
  | {
      status: 'not_checked'
      // no_cost     the item still has no cost at the end of the period
      // first_cost  the item had units without a cost, and got its first cost
      //             during the period, so its earlier dollars are not known
      // excluded    the item is left out of inventory value
      reason: 'no_cost' | 'first_cost' | 'excluded'
    }

export type MovementRow = {
  itemId: string
  isExcluded: boolean
  // False when the item has no units at either end and nothing moved in between
  hasStockOrActivity: boolean
  units: Record<Column, number> // costChange is always 0 units
  dollars: Record<Column, number | null>
  openingUnitCost: number | null
  closingUnitCost: number | null
  unitCheck: UnitCheck
  dollarCheck: DollarCheck
}

export type MovementTotals = {
  units: Record<Column, number>
  dollars: Record<Column, number> // known dollars only
  // Items left out of the dollar totals. An excluded item counts only as excluded.
  noCostItems: number // left out of at least one column
  noCostItemsByColumn: Record<Column, number>
  excludedItems: number
}

// ---- Output: cost of goods sold ----------------------------------------------

export type LineItem = {
  itemId: string
  isExcluded: boolean
  units: number
  dollars: number | null
  averageUnitCost: number | null // for display only; null without units or dollars
}

type LineTotals = {
  units: number
  dollars: number // known dollars only
  noCostItems: number
  excludedItems: number
}
export type ReportLine = LineTotals & { reportLine: string; items: LineItem[] }

// Do the lines add up to the matching column of the movement rows? Compared
// item by item, so two differences can never cancel each other out.
export type LineCheck = {
  units: 'ok' | 'failed'
  dollars: 'ok' | 'failed'
  failedItemIds: string[]
  // Items whose dollars could not be compared, because the column has no cost.
  // Excluded items have no dollars and are not listed.
  notCheckedItemIds: string[]
}
export type ReportSection = LineTotals & { lines: ReportLine[]; check: LineCheck }

export type PeriodReport = {
  start: string
  end: string // never after today
  isToDate: boolean // the requested end is after today, so `end` is today
  movement: { rows: MovementRow[]; totals: MovementTotals }
  cogs: {
    shipments: ReportSection // adds up to "used"
    adjustments: ReportSection // adds up to "adjustments"
    costChange: ReportSection // adds up to "cost change"; has one line at most
  }
}

// ---- Output: balances on dates -----------------------------------------------

export type BalanceRow = {
  itemId: string
  isExcluded: boolean
  units: number
  unitCost: number | null
  value: number | null
}
export type DateBalances = {
  date: string
  rows: BalanceRow[]
  totals: { units: number; value: number; noCostItems: number; excludedItems: number }
}

// ---- Small helpers -----------------------------------------------------------

function toCents(dollars: number): number {
  return Math.round(dollars * 100)
}

// Add an amount to a sum. Once one amount is unknown, the whole sum is unknown.
function addCents(sum: number | null, cents: number | null): number | null {
  return sum === null || cents === null ? null : sum + cents
}

function byColumn<T>(value: (column: Column) => T): Record<Column, T> {
  return Object.fromEntries(COLUMNS.map((column) => [column, value(column)])) as Record<Column, T>
}

function sum(numbers: number[]): number {
  return numbers.reduce((total, n) => total + n, 0)
}

// Add known dollars as whole cents. Unknown ones (null) are skipped.
function sumDollars(amounts: (number | null)[]): number {
  return sum(amounts.map((amount) => (amount === null ? 0 : toCents(amount)))) / 100
}

// ---- Periods and dates -------------------------------------------------------

type CheckedPeriod = { start: string; end: string; isToDate: boolean }

// Check the periods, and end those that run past today at today.
// Dates are 'YYYY-MM-DD' text, which sorts by date, so they compare directly.
function checkPeriods(
  periods: Period[],
  today: string
): { periods: CheckedPeriod[]; error: null } | { periods: null; error: string } {
  const refuse = (error: string) => ({ periods: null, error })
  if (periods.length === 0) return refuse('Pick at least one period.')
  if (periods.length > MAX_PERIODS) return refuse(`Pick at most ${MAX_PERIODS} periods.`)

  const checked: CheckedPeriod[] = []
  for (let i = 0; i < periods.length; i++) {
    const { start, end } = periods[i]
    const startCheck = validateCalendarDate(start)
    if (startCheck.error !== null) return refuse(`Period ${i + 1}, start date: ${startCheck.error}`)
    const endCheck = validateCalendarDate(end)
    if (endCheck.error !== null) return refuse(`Period ${i + 1}, end date: ${endCheck.error}`)
    if (start > end) return refuse(`Period ${i + 1}: the start date must be on or before the end date.`)
    if (start > today) {
      return refuse(`Period ${i + 1} starts on ${formatDateOnly(start)}, which is in the future.`)
    }
    checked.push({ start, end: end > today ? today : end, isToDate: end > today })
  }
  return { periods: checked, error: null }
}

// ---- Reading the replay ------------------------------------------------------

// Replay every item once, through the end of the latest day needed
function replay(data: InventoryData, lastDays: string[]) {
  return calculateAllItemCosts({
    itemIds: data.items.map((item) => item.id),
    transactions: data.transactions,
    costChanges: data.costChanges,
    receiptCosts: data.receiptCosts,
    asOf: lastDays.reduce((latest, day) => (day > latest ? day : latest)),
  })
}

type Balance = { units: number; unitCost: number | null; cents: number | null }

// The balance after the last of these movements
function balanceAfter(movements: CostMovement[]): Balance {
  const last = movements[movements.length - 1]
  if (!last) return { units: 0, unitCost: null, cents: 0 }
  const { runningQuantity: units, unitCost, runningValue } = last
  if (runningValue !== null) return { units, unitCost, cents: toCents(runningValue) }
  // No cost: nothing in stock is worth $0, but anything else is unknown
  return { units, unitCost, cents: units === 0 ? 0 : null }
}

// One item's movements around a period. They are already sorted by date.
function splitByPeriod(movements: CostMovement[], period: CheckedPeriod) {
  const through = movements.filter((m) => m.date <= period.end)
  return {
    before: through.filter((m) => m.date < period.start),
    inside: through.filter((m) => m.date >= period.start),
    through,
  }
}

// ---- A. Movement -------------------------------------------------------------

// The column a transaction type belongs to. A type this app does not know gets
// no column, so the check of that row fails and the problem is visible.
function columnFor(transactionType: string): 'received' | 'used' | 'adjustments' | null {
  switch (transactionType) {
    case 'receive':
    case 'return':
      return 'received'
    case 'consume':
      return 'used'
    case 'adjust':
      return 'adjustments'
    default:
      return null
  }
}

function buildMovementRow(
  item: ReportItem,
  movements: CostMovement[],
  period: CheckedPeriod,
  transactionsById: Map<string, ReportTransaction>
): MovementRow {
  const { before, inside, through } = splitByPeriod(movements, period)
  const opening = balanceAfter(before)
  const closing = balanceAfter(through)

  const units = { ...byColumn(() => 0), opening: opening.units, closing: closing.units }
  const cents: Record<Column, number | null> = {
    ...byColumn(() => 0), opening: opening.cents, closing: closing.cents,
  }
  for (const m of inside) {
    // Any movement can revalue stock, also a priced receipt on negative stock
    cents.costChange = addCents(cents.costChange, toCents(m.costChange))
    if (m.kind === 'cost_change') continue

    const column = columnFor(transactionsById.get(m.sourceId)?.transaction_type ?? '')
    if (column === null) continue
    // Stock used is stored as a negative number and shown as a positive one
    const sign = column === 'used' ? -1 : 1
    units[column] += sign * m.quantity
    cents[column] = addCents(cents[column], m.value === null ? null : sign * toCents(m.value))
  }

  const isExcluded = item.exclude_from_value
  return {
    itemId: item.id,
    isExcluded,
    hasStockOrActivity:
      opening.units !== 0 || closing.units !== 0 || inside.some((m) => m.kind !== 'cost_change'),
    units,
    dollars: byColumn((column) => {
      const amount = cents[column]
      return isExcluded || amount === null ? null : amount / 100
    }),
    openingUnitCost: isExcluded ? null : opening.unitCost,
    closingUnitCost: isExcluded ? null : closing.unitCost,
    unitCheck: checkUnits(units),
    dollarCheck: isExcluded
      ? { status: 'not_checked', reason: 'excluded' }
      : checkDollars(cents, closing.unitCost !== null),
  }
}

function checkUnits(units: Record<Column, number>): UnitCheck {
  const expected =
    units.opening + units.received - units.used + units.adjustments + units.costChange
  const difference = units.closing - expected
  return difference === 0 ? { status: 'ok' } : { status: 'failed', difference }
}

function checkDollars(cents: Record<Column, number | null>, hasCostAtClosing: boolean): DollarCheck {
  const { opening, received, used, adjustments, costChange, closing } = cents
  if (
    opening === null || received === null || used === null ||
    adjustments === null || costChange === null || closing === null
  ) {
    return { status: 'not_checked', reason: hasCostAtClosing ? 'first_cost' : 'no_cost' }
  }
  const differenceInCents = closing - (opening + received - used + adjustments + costChange)
  return differenceInCents === 0 ? { status: 'ok' } : { status: 'failed', differenceInCents }
}

function buildMovementTotals(rows: MovementRow[]): MovementTotals {
  const included = rows.filter((row) => !row.isExcluded)
  return {
    units: byColumn((column) => sum(rows.map((row) => row.units[column]))),
    dollars: byColumn((column) => sumDollars(included.map((row) => row.dollars[column]))),
    noCostItems: included.filter((row) => COLUMNS.some((c) => row.dollars[c] === null)).length,
    noCostItemsByColumn: byColumn(
      (column) => included.filter((row) => row.dollars[column] === null).length
    ),
    excludedItems: rows.filter((row) => row.isExcluded && row.hasStockOrActivity).length,
  }
}

// ---- C. Cost of goods sold by report line ------------------------------------

// One amount to put on a report line
type LineEntry = { reportLine: string; itemId: string; units: number; cents: number | null }

// Group amounts into report lines, and check them against the movement rows
function buildSection(
  entries: LineEntry[],
  rows: MovementRow[],
  column: 'used' | 'adjustments' | 'costChange'
): ReportSection {
  // Add up by report line, then by item
  const byLine = new Map<string, Map<string, { units: number; cents: number | null }>>()
  for (const { reportLine, itemId, units, cents } of entries) {
    const lineItems = byLine.get(reportLine) ?? new Map()
    const soFar = lineItems.get(itemId) ?? { units: 0, cents: 0 }
    lineItems.set(itemId, { units: soFar.units + units, cents: addCents(soFar.cents, cents) })
    byLine.set(reportLine, lineItems)
  }

  // Lines are sorted by name. Items keep the order they were passed in.
  const lines = Array.from(byLine.keys()).sort().map((reportLine): ReportLine => {
    const items: LineItem[] = []
    for (const { itemId, isExcluded } of rows) {
      const amount = byLine.get(reportLine)?.get(itemId)
      if (!amount) continue
      const dollars = isExcluded || amount.cents === null ? null : amount.cents / 100
      items.push({
        itemId,
        isExcluded,
        units: amount.units,
        dollars,
        averageUnitCost: dollars === null || amount.units === 0 ? null : dollars / amount.units,
      })
    }
    return { reportLine, items, ...totalLineItems(items) }
  })

  return {
    lines,
    ...totalLineItems(lines.flatMap((line) => line.items)),
    check: checkLines(lines, rows, column),
  }
}

// Totals of one line or a whole section. An item on two lines is counted once.
function totalLineItems(items: LineItem[]): LineTotals {
  const countItems = (matches: (item: LineItem) => boolean) =>
    new Set(items.filter(matches).map((item) => item.itemId)).size
  return {
    units: sum(items.map((item) => item.units)),
    dollars: sumDollars(items.map((item) => item.dollars)),
    noCostItems: countItems((item) => !item.isExcluded && item.dollars === null),
    excludedItems: countItems((item) => item.isExcluded),
  }
}

function checkLines(
  lines: ReportLine[],
  rows: MovementRow[],
  column: 'used' | 'adjustments' | 'costChange'
): LineCheck {
  // What the finished lines hold for each item
  const onLines = new Map<string, { units: number; cents: number | null }>()
  for (const item of lines.flatMap((line) => line.items)) {
    const soFar = onLines.get(item.itemId) ?? { units: 0, cents: 0 }
    onLines.set(item.itemId, {
      units: soFar.units + item.units,
      cents: addCents(soFar.cents, item.dollars === null ? null : toCents(item.dollars)),
    })
  }

  const check: LineCheck = { units: 'ok', dollars: 'ok', failedItemIds: [], notCheckedItemIds: [] }
  for (const row of rows) {
    const { units, cents } = onLines.get(row.itemId) ?? { units: 0, cents: 0 }
    const expected = row.dollars[column]

    const unitsFail = units !== row.units[column]
    let dollarsFail = false
    if (!row.isExcluded) {
      if (expected === null) check.notCheckedItemIds.push(row.itemId)
      else dollarsFail = cents !== toCents(expected)
    }

    if (unitsFail) check.units = 'failed'
    if (dollarsFail) check.dollars = 'failed'
    if (unitsFail || dollarsFail) check.failedItemIds.push(row.itemId)
  }
  return check
}

// ---- The period report (A and C) ---------------------------------------------

// Movement and cost of goods sold for 1 to 12 periods, in the order given
export function buildPeriodReports(
  input: ReportInput
): { reports: PeriodReport[]; error: null } | { reports: null; error: string } {
  const { periods, error } = checkPeriods(input.periods, input.today)
  if (error !== null) return { reports: null, error }

  const results = replay(input, periods.map((period) => period.end))
  const transactionsById = new Map(input.transactions.map((t) => [t.id, t]))
  const reasonLines = new Map(input.reasons.map((r) => [r.id, r.report_line]))
  const kitTypeLines = new Map(input.kitTypes.map((k) => [k.id, k.report_line]))

  // The report line for the reason. No reason, or an unknown one: Unclassified.
  const reasonLine = (t: ReportTransaction) =>
    (t.reason_id !== null ? reasonLines.get(t.reason_id) : undefined) ?? UNCLASSIFIED
  // A kit type always decides the line, even if there is a reason as well
  const shipmentLine = (t: ReportTransaction) =>
    t.kit_type_id !== null ? kitTypeLines.get(t.kit_type_id) ?? UNCLASSIFIED : reasonLine(t)

  const reports = periods.map((period): PeriodReport => {
    const rows = input.items.map((item) =>
      buildMovementRow(item, results[item.id].movements, period, transactionsById)
    )

    // Put every movement of the period on its report line
    const shipments: LineEntry[] = []
    const adjustments: LineEntry[] = []
    const costChanges: LineEntry[] = []
    for (const { id: itemId } of input.items) {
      for (const m of splitByPeriod(results[itemId].movements, period).inside) {
        if (m.costChange !== 0) {
          costChanges.push({ reportLine: 'Cost change', itemId, units: 0, cents: toCents(m.costChange) })
        }
        const transaction = m.kind === 'cost_change' ? undefined : transactionsById.get(m.sourceId)
        if (!transaction) continue
        const cents = m.value === null ? null : toCents(m.value)
        if (transaction.transaction_type === 'consume') {
          // Shown as positive numbers
          shipments.push({
            reportLine: shipmentLine(transaction), itemId,
            units: -m.quantity, cents: cents === null ? null : -cents,
          })
        } else if (transaction.transaction_type === 'adjust') {
          adjustments.push({ reportLine: reasonLine(transaction), itemId, units: m.quantity, cents })
        }
      }
    }

    return {
      ...period,
      movement: { rows, totals: buildMovementTotals(rows) },
      cogs: {
        shipments: buildSection(shipments, rows, 'used'),
        adjustments: buildSection(adjustments, rows, 'adjustments'),
        costChange: buildSection(costChanges, rows, 'costChange'),
      },
    }
  })
  return { reports, error: null }
}

// ---- B. Balances on dates ----------------------------------------------------

// Units, unit cost and value of each item at the end of each chosen date
export function buildDateBalances(
  input: BalanceInput
): { balances: DateBalances[]; error: null } | { balances: null; error: string } {
  const { dates, today, items } = input
  const refuse = (error: string) => ({ balances: null, error })
  if (dates.length === 0) return refuse('Pick at least one date.')
  if (dates.length > MAX_PERIODS) return refuse(`Pick at most ${MAX_PERIODS} dates.`)
  for (let i = 0; i < dates.length; i++) {
    const { date, error } = validateCalendarDate(dates[i])
    if (error !== null) return refuse(`Date ${i + 1}: ${error}`)
    if (date > today) return refuse(`${formatDateOnly(date)} is in the future.`)
  }

  const results = replay(input, dates)
  const balances = dates.map((date): DateBalances => {
    const rows = items.map((item): BalanceRow => {
      const isExcluded = item.exclude_from_value
      const { units, unitCost, cents } = balanceAfter(
        results[item.id].movements.filter((m) => m.date <= date)
      )
      return {
        itemId: item.id,
        isExcluded,
        units,
        unitCost: isExcluded ? null : unitCost,
        value: isExcluded || cents === null ? null : cents / 100,
      }
    })
    return {
      date,
      rows,
      totals: {
        units: sum(rows.map((row) => row.units)),
        value: sumDollars(rows.map((row) => row.value)),
        noCostItems: rows.filter((row) => !row.isExcluded && row.value === null).length,
        excludedItems: rows.filter((row) => row.isExcluded && row.units !== 0).length,
      },
    }
  })
  return { balances, error: null }
}
