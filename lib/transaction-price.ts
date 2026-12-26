// -----------------------------------------------------------------------------
// Price Paid on a Receipt: Correction Rules
// -----------------------------------------------------------------------------
// Decides whether the price paid on a receipt may be entered, corrected or
// removed, and how it is shown in the Transaction Log. A price is always stored
// per unit; null means there is no price.
//
// There is no database code here, so it can be tested on its own. The cost math
// itself is in lib/costs.ts and lib/receiving-sets.ts.
// -----------------------------------------------------------------------------

import { COST_INPUT_MESSAGES, formatUnitCost, parseCostInput } from './costs'
import { priceOfOne, type PriceMode } from './receiving-sets'
import { EDIT_ERRORS } from './transaction-edit'

export const PRICE_ERRORS = {
  notReceipt: 'Only a receipt can have a price paid.',
  noQuantity: 'A price needs a receipt with a quantity above zero.',
  noChanges: 'The price is the same as now. Nothing was changed.',
  noPrice: 'This receipt has no price to remove.',
} as const

// A receipt as the database holds it now, and the price the admin saw
type Receipt = {
  transactionType: string
  quantity: number
  current: number | null
  seen: number | null
}

// Anyone can call the server actions with anything, so check what arrived
export function isPriceMode(value: unknown): value is PriceMode {
  return value === 'unit' || value === 'total'
}
export function isSeenPrice(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value))
}

// Rules for every price change. Returns an error message, or null if it is fine.
function checkReceipt({ transactionType, quantity, current, seen }: Receipt): string | null {
  if (transactionType !== 'receive') return PRICE_ERRORS.notReceipt
  if (!(quantity > 0)) return PRICE_ERRORS.noQuantity
  if (current !== seen) return EDIT_ERRORS.outOfDate
  return null
}

// Check a typed price, and work out the price per unit to save
export function checkPriceEdit(
  receipt: Receipt,
  mode: PriceMode, // what the typed amount means: one unit, or the total paid
  input: unknown
): { unitCost: number; error: null } | { unitCost: null; error: string } {
  const receiptError = checkReceipt(receipt)
  if (receiptError !== null) return { unitCost: null, error: receiptError }

  const { cost, error: inputError } = parseCostInput(input)
  if (inputError !== null) return { unitCost: null, error: COST_INPUT_MESSAGES[inputError] }

  const unitCost = priceOfOne(mode, cost, receipt.quantity)
  if (unitCost === receipt.current) return { unitCost: null, error: PRICE_ERRORS.noChanges }
  return { unitCost, error: null }
}

// Check the removal of a price. Returns an error message, or null if it is fine.
export function checkPriceRemoval(receipt: Receipt): string | null {
  return checkReceipt(receipt) ?? (receipt.current === null ? PRICE_ERRORS.noPrice : null)
}

// ---- Showing the price ---------------------------------------------------------

// The price paid for one unit, as text. Null if there is none to show: only a
// receipt can have a price, and not every receipt has one.
export function pricePaidLabel(
  transactionType: string,
  receiptCost: { unit_cost: number } | null | undefined
): string | null {
  if (transactionType !== 'receive' || !receiptCost) return null
  return formatUnitCost(receiptCost.unit_cost)
}
