// -----------------------------------------------------------------------------
// Shared Cost Calculation
// -----------------------------------------------------------------------------
// The ONLY place in the app that calculates cost. Pages and components call
// these functions; they never do their own cost math. The rules come from
// "How cost is calculated" in docs/INVENTORY_REPORTING_SPEC.md (Stage 1).
//
// How it works: each item has a running quantity and a running dollar value.
// Events are replayed in date order, and the unit cost is value ÷ quantity.
//
// This file has no database code, so it can be tested on its own. Loading the
// data is done in lib/cost-data.ts.
// -----------------------------------------------------------------------------

// ---- Input types -------------------------------------------------------------

export type CostTransaction = {
  id: string
  item_id: string
  quantity: number          // positive = stock in, negative = stock out
  transaction_date: string  // 'YYYY-MM-DD'
  created_at: string
}

export type CostChange = {
  id: string
  item_id: string
  effective_date: string    // 'YYYY-MM-DD'
  unit_cost: number
  created_at: string
}

export type ReceiptCost = {
  transaction_id: string
  unit_cost: number
}

// ---- Output types ------------------------------------------------------------

// One step in an item's history. For every step:
//   previous running value + value + costChange = new running value
export type CostMovement = {
  date: string
  kind: 'cost_change' | 'stock_in' | 'stock_out'
  sourceId: string            // id of the cost change or the transaction
  quantity: number            // signed units moved (0 for a cost change)
  value: number | null        // signed dollars moved; null while the item has no cost
  costChange: number          // dollars from revaluing stock on hand ("Cost change")
  runningQuantity: number
  runningValue: number | null // null = "No cost"
  unitCost: number | null     // null = "No cost"
}

export type ItemCostResult = {
  quantity: number
  value: number | null        // null = "No cost". Never treat this as $0.
  unitCost: number | null     // null = "No cost". Never treat this as $0.
  isNegative: boolean         // flag: stock is below zero
  movements: CostMovement[]
}

// ---- Exact arithmetic --------------------------------------------------------
// Dollar values are held as whole cents, and a unit cost is held as a fraction
// (cents ÷ units). This avoids the small errors computers make with decimals,
// so 1.005 x 100 rounds correctly and totals always reconcile.

type Rate = { cents: number; units: number }

// The database keeps 6 decimals of a dollar, so $1 = 1,000,000 = 100 cents
// x 10,000. Storing the cost over 10,000 units keeps every decimal exact.
function rateFromDollars(unitCost: number): Rate {
  return { cents: Math.round(unitCost * 1_000_000), units: 10_000 }
}

function rateToDollars(rate: Rate): number {
  return rate.cents / rate.units / 100
}

// quantity x unit cost, rounded to the cent (half a cent rounds away from zero)
function centsFor(quantity: number, rate: Rate): number {
  const cents = Math.floor(
    (2 * Math.abs(quantity) * rate.cents + rate.units) / (2 * rate.units)
  )
  return quantity < 0 && cents !== 0 ? -cents : cents
}

// ---- Main calculation --------------------------------------------------------

// Replay one item's history and return its quantity, value and unit cost at the
// end of the day `asOf`. Anything dated after `asOf` is ignored, so a future
// cost change has no effect until its date arrives.
export function calculateItemCost(input: {
  transactions: CostTransaction[]
  costChanges: CostChange[]
  receiptCosts: ReceiptCost[]
  asOf: string
}): ItemCostResult {
  const { asOf } = input

  const prices = new Map<string, number>()
  input.receiptCosts.forEach((r) => prices.set(r.transaction_id, r.unit_cost))

  // If several cost changes share a date, only the one entered last applies.
  // Sorting oldest-first means later entries overwrite earlier ones in the map.
  const changeByDate = new Map<string, CostChange>()
  input.costChanges
    .filter((c) => c.effective_date <= asOf)
    .sort(byEntryOrder)
    .forEach((c) => changeByDate.set(c.effective_date, c))

  // Put every event in order: by date, then within a day cost changes first,
  // stock in second, stock out last. Ties keep the order they were entered.
  type Event = {
    date: string
    kind: CostMovement['kind']
    id: string
    created_at: string
    quantity: number
    price: number | null // new unit cost, or price paid on a receipt
  }
  const events: Event[] = []

  changeByDate.forEach((c) =>
    events.push({
      date: c.effective_date, kind: 'cost_change', id: c.id,
      created_at: c.created_at, quantity: 0, price: c.unit_cost,
    })
  )
  input.transactions
    .filter((t) => t.transaction_date <= asOf && t.quantity !== 0)
    .forEach((t) =>
      events.push({
        date: t.transaction_date,
        kind: t.quantity > 0 ? 'stock_in' : 'stock_out',
        id: t.id,
        created_at: t.created_at,
        quantity: t.quantity,
        price: t.quantity > 0 ? prices.get(t.id) ?? null : null,
      })
    )

  const kindOrder = { cost_change: 0, stock_in: 1, stock_out: 2 }
  events.sort(
    (a, b) =>
      compare(a.date, b.date) ||
      kindOrder[a.kind] - kindOrder[b.kind] ||
      byEntryOrder(a, b)
  )

  // The running totals. `rate` is the last known unit cost; null = "No cost".
  let quantity = 0
  let value = 0 // in cents
  let rate: Rate | null = null
  const movements: CostMovement[] = []

  for (const event of events) {
    const newQuantity = quantity + event.quantity
    const newRate = event.price === null ? null : rateFromDollars(event.price)
    let newValue = value
    let moved: number | null = null // value of the units moved, in cents
    let costChange = 0              // revaluation of stock on hand, in cents

    if (event.kind === 'cost_change' && newRate) {
      // Admin set a new cost: revalue everything on hand
      newValue = centsFor(quantity, newRate)
      costChange = newValue - value
      moved = 0
      rate = newRate
    } else if (newRate) {
      // Received with a price
      moved = centsFor(event.quantity, newRate)
      if (quantity < 0 || (quantity > 0 && rate === null)) {
        // There is no meaningful average with stock that is below zero or has
        // no cost (it could even give a negative cost). So all stock takes the
        // price just paid, and the difference is reported as a cost change.
        newValue = centsFor(newQuantity, newRate)
        costChange = newValue - value - moved
      } else {
        // Normal case: add the value paid. The average follows from it below.
        newValue = value + moved
      }
      rate = newRate
    } else if (rate) {
      // Everything else moves at the current unit cost
      if (newQuantity === 0) {
        newValue = 0 // the last movement takes all remaining value with it
      } else if (quantity === 0 || quantity > 0 !== newQuantity > 0) {
        // Starting from zero, or crossing it: the old value is used up and what
        // is left is valued at the last known cost
        newValue = centsFor(newQuantity, rate)
      } else {
        newValue = value + centsFor(event.quantity, rate)
      }
      moved = newValue - value
    }
    // (No cost known at all: only the quantity changes.)

    quantity = newQuantity
    value = newValue

    // Unit cost = value ÷ quantity. At or below zero stock there is nothing to
    // divide, so the last known cost is kept.
    if (rate && quantity > 0) rate = { cents: value, units: quantity }

    movements.push({
      date: event.date,
      kind: event.kind,
      sourceId: event.id,
      quantity: event.quantity,
      value: moved === null ? null : moved / 100,
      costChange: costChange / 100,
      runningQuantity: quantity,
      runningValue: rate ? value / 100 : null,
      unitCost: rate ? rateToDollars(rate) : null,
    })
  }

  return {
    quantity,
    value: rate ? value / 100 : null,
    unitCost: rate ? rateToDollars(rate) : null,
    isNegative: quantity < 0,
    movements,
  }
}

// Same calculation for many items at once. Returns one result per item id.
export function calculateAllItemCosts(input: {
  itemIds: string[]
  transactions: CostTransaction[]
  costChanges: CostChange[]
  receiptCosts: ReceiptCost[]
  asOf: string
}): Record<string, ItemCostResult> {
  const transactions = groupByItem(input.transactions)
  const costChanges = groupByItem(input.costChanges)

  const results: Record<string, ItemCostResult> = {}
  for (const itemId of input.itemIds) {
    results[itemId] = calculateItemCost({
      transactions: transactions.get(itemId) ?? [],
      costChanges: costChanges.get(itemId) ?? [],
      receiptCosts: input.receiptCosts,
      asOf: input.asOf,
    })
  }
  return results
}

// Add up values. Items with no cost are left out of the total and counted, so
// the caller can say how many were excluded.
export function totalValue(values: (number | null)[]): {
  total: number
  noCostCount: number
} {
  let cents = 0
  let noCostCount = 0
  for (const value of values) {
    if (value === null) noCostCount++
    else cents += Math.round(value * 100)
  }
  return { total: cents / 100, noCostCount }
}

// Cost of a number of units, rounded to the cent. Null when there is no cost.
export function costOfUnits(quantity: number, unitCost: number | null): number | null {
  if (unitCost === null) return null
  return centsFor(quantity, rateFromDollars(unitCost)) / 100
}

// ---- Reading and showing costs -----------------------------------------------

// The most the database column can hold is just under $100,000,000
const MAX_COST = 100_000_000

export type CostInputError = 'invalid' | 'negative' | 'decimals' | 'too_large'

export const COST_INPUT_MESSAGES: Record<CostInputError, string> = {
  invalid: 'Enter a valid cost, such as 12.50.',
  negative: 'A cost cannot be negative.',
  decimals: 'A cost can have at most 6 decimal places.',
  too_large: 'That cost is too large.',
}

// Turn typed text into a cost. Accepts 125, 12.5, .50, $1,234.56.
// Used in the browser for quick feedback AND on the server, where it counts.
export function parseCostInput(
  input: unknown
): { cost: number; error: null } | { cost: null; error: CostInputError } {
  if (typeof input !== 'string') return { cost: null, error: 'invalid' }

  const text = input.trim()
  if (/^(-|\$\s*-)/.test(text)) return { cost: null, error: 'negative' }

  // Commas are only accepted as proper thousands separators, so a mistyped
  // "1,25" is refused instead of being read as 125.
  const match = text.match(/^\$?\s*(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/)
  if (!match || !/\d/.test(text)) return { cost: null, error: 'invalid' }
  if ((match[2] ?? '').length > 6) return { cost: null, error: 'decimals' }

  const cost = Number(text.replace(/[$,\s]/g, ''))
  if (!Number.isFinite(cost)) return { cost: null, error: 'invalid' }
  if (cost >= MAX_COST) return { cost: null, error: 'too_large' }
  return { cost, error: null }
}

// Show a unit cost: "$125.00", "$1.607", or "No cost".
// Up to 4 decimals, because some items cost fractions of a cent.
export function formatUnitCost(unitCost: number | null): string {
  if (unitCost === null) return 'No cost'
  return unitCost.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })
}

// ---- Small helpers -----------------------------------------------------------

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// Order in which things were entered (id only breaks exact ties)
function byEntryOrder(
  a: { created_at: string; id: string },
  b: { created_at: string; id: string }
): number {
  return compare(a.created_at, b.created_at) || compare(a.id, b.id)
}

function groupByItem<T extends { item_id: string }>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  rows.forEach((row) => {
    const group = groups.get(row.item_id)
    if (group) group.push(row)
    else groups.set(row.item_id, [row])
  })
  return groups
}
