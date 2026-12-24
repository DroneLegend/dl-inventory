// -----------------------------------------------------------------------------
// Receiving Prices and Sets
// -----------------------------------------------------------------------------
// Shared rules for turning what was paid into a cost per unit. The forms use
// them to show the costs before saving, and the server actions calculate again
// with the same functions, where it counts. The rules come from "Receive a set"
// and "Total paid" in docs/INVENTORY_REPORTING_SPEC.md (Stage 2).
//
// This file has no database code, so it can be tested on its own. Loading the
// sets is done in lib/receiving-set-data.ts.
// -----------------------------------------------------------------------------

// ---- Types -------------------------------------------------------------------

// What a typed price means: the price of one (unit or set), or of everything
export type PriceMode = 'unit' | 'total'

// How a set's price is divided over its items
export type SplitMethod = 'equal' | 'remainder'

// What the split needs to know about one item in a set
export type SplitItem = {
  sku: string
  quantityPerSet: number
  isRemainder: boolean         // takes what is left of the set price
  fixedUnitCost: number | null // null = use the current cost
  currentCost: number | null   // null = "No cost". Never treat this as $0.
}

// A saved set. Contains costs, so it is only ever sent to admins.
export type ReceivingSet = {
  id: string
  name: string
  splitMethod: SplitMethod
  defaultPrice: number | null
  items: (SplitItem & { itemId: string; name: string })[]
}

// ---- Errors ------------------------------------------------------------------

export type SplitErrorCode =
  | 'set_no_items'
  | 'set_no_cost'            // an item has no fixed cost and no current cost
  | 'set_no_remainder_item'
  | 'set_remainder_negative'

export type ReceiveErrorCode =
  | SplitErrorCode
  | 'price_not_allowed'  // someone other than an active admin sent a price
  | 'price_invalid'      // negative or not a number
  | 'price_not_saved'    // prices failed, so the receipts were removed again
  | 'price_not_undone'   // prices failed AND the receipts could not be removed
  | 'sets_not_loaded'
  | 'set_missing'
  | 'set_invalid'        // retired or removed since the page was opened
  | 'set_count_invalid'
  | 'set_costs_changed'  // the server's costs differ from the ones shown

// Error text in both form languages. {sku} is replaced by the item's SKU.
const RECEIVE_ERRORS: Record<ReceiveErrorCode, { en: string; es: string }> = {
  price_not_allowed: {
    en: 'Only admins can enter prices.',
    es: 'Solo los administradores pueden poner precios.',
  },
  price_invalid: {
    en: 'A price is not valid. Type a number like 12.50. It cannot be negative.',
    es: 'Un precio no es valido. Escriba un numero como 12.50. No puede ser negativo.',
  },
  price_not_saved: {
    en: 'The prices could not be saved, so nothing was recorded. Please try again.',
    es: 'No se pudieron guardar los precios, asi que no se guardo nada. Intente otra vez.',
  },
  price_not_undone: {
    en: 'The prices could not be saved, but the items were recorded without them. Do not enter them again.',
    es: 'No se pudieron guardar los precios, pero los objetos se guardaron sin ellos. No los escriba otra vez.',
  },
  sets_not_loaded: {
    en: 'The sets could not be loaded. Reload the page and try again.',
    es: 'No se pudieron cargar los juegos. Recargue la pagina e intente otra vez.',
  },
  set_missing: {
    en: 'Pick a set.',
    es: 'Elija un juego.',
  },
  set_invalid: {
    en: 'That set can no longer be used. Pick another.',
    es: 'Ese juego ya no se puede usar. Elija otro.',
  },
  set_count_invalid: {
    en: 'Type how many sets arrived. Use a whole number, 1 or more.',
    es: 'Escriba cuantos juegos llegaron. Use un numero entero, 1 o mas.',
  },
  set_costs_changed: {
    en: 'The costs changed, so nothing was saved. Check the new costs below, then save again.',
    es: 'Los costos cambiaron, asi que no se guardo nada. Revise los costos nuevos abajo y guarde otra vez.',
  },
  set_no_items: {
    en: 'This set has no items.',
    es: 'Este juego no tiene objetos.',
  },
  set_no_cost: {
    en: '{sku} has no cost. Add a cost for it first, then receive this set.',
    es: '{sku} no tiene costo. Primero agregue su costo y luego reciba este juego.',
  },
  set_no_remainder_item: {
    en: 'This set has no item to take the rest of the price, so the price cannot be split.',
    es: 'Este juego no tiene un objeto que tome el resto del precio, asi que no se puede dividir el precio.',
  },
  set_remainder_negative: {
    en: 'The other items in this set cost more than the price of the set. Nothing is left for {sku}. Check the price.',
    es: 'Los otros objetos de este juego cuestan mas que el precio del juego. No queda nada para {sku}. Revise el precio.',
  },
}

export function receiveErrorText(code: ReceiveErrorCode, lang: 'en' | 'es', sku = ''): string {
  return RECEIVE_ERRORS[code][lang].replace('{sku}', sku)
}

// ---- Exact arithmetic --------------------------------------------------------
// As in lib/costs.ts, money is held as whole numbers to avoid the small errors
// computers make with decimals. The database keeps 6 decimals of a dollar, so
// here $1 = 1,000,000.

const PER_DOLLAR = 1_000_000

function toWhole(dollars: number): number {
  return Math.round(dollars * PER_DOLLAR)
}

// Divide, round to 6 decimals (half rounds up) and return dollars.
// Only used for amounts of zero or more.
function divideToDollars(whole: number, divisor: number): number {
  return Math.floor((2 * whole + divisor) / (2 * divisor)) / PER_DOLLAR
}

// ---- Total paid --------------------------------------------------------------

// Total ÷ quantity, rounded to 6 decimals. The quantity must be above zero.
export function unitCostFromTotal(total: number, quantity: number): number {
  return divideToDollars(toWhole(total), quantity)
}

// The price of one, whichever way the price was entered
export function priceOfOne(mode: PriceMode, price: number, quantity: number): number {
  return mode === 'total' ? unitCostFromTotal(price, quantity) : price
}

// ---- Set split ---------------------------------------------------------------

// Divide the price of one set into a unit cost for each item, rounded to 6
// decimals. The costs are in the same order as the items.
export function splitSetPrice(input: {
  splitMethod: SplitMethod
  setPrice: number
  items: SplitItem[]
}):
  | { unitCosts: number[]; error: null }
  | { unitCosts: null; error: { code: SplitErrorCode; sku?: string } } {
  const { splitMethod, items } = input
  const setPrice = toWhole(input.setPrice)

  if (items.length === 0) return { unitCosts: null, error: { code: 'set_no_items' } }

  // Equal: every different item gets the same share of the price
  if (splitMethod === 'equal') {
    return {
      unitCosts: items.map((i) => divideToDollars(setPrice, items.length * i.quantityPerSet)),
      error: null,
    }
  }

  // Remainder: one item takes what the others leave
  const remainderItem = items.find((i) => i.isRemainder)
  if (!remainderItem) return { unitCosts: null, error: { code: 'set_no_remainder_item' } }

  let left = setPrice
  const unitCosts: number[] = []
  for (const item of items) {
    if (item === remainderItem) {
      unitCosts.push(0) // filled in below, once the other items are known
      continue
    }
    const cost = item.fixedUnitCost ?? item.currentCost
    if (cost === null) return { unitCosts: null, error: { code: 'set_no_cost', sku: item.sku } }
    // Round first, so what is subtracted is exactly what will be saved
    left -= toWhole(cost) * item.quantityPerSet
    unitCosts.push(toWhole(cost) / PER_DOLLAR)
  }
  if (left < 0) {
    return { unitCosts: null, error: { code: 'set_remainder_negative', sku: remainderItem.sku } }
  }

  unitCosts[items.indexOf(remainderItem)] = divideToDollars(left, remainderItem.quantityPerSet)
  return { unitCosts, error: null }
}

// A cost per item, as sent between the form and the server
export type ItemUnitCost = { itemId: string; unitCost: number }

// Are the costs the admin saw the same as the ones just calculated?
export function sameUnitCosts(shown: ItemUnitCost[], calculated: ItemUnitCost[]): boolean {
  return (
    shown.length === calculated.length &&
    calculated.every((c) =>
      shown.some((s) => s.itemId === c.itemId && toWhole(s.unitCost) === toWhole(c.unitCost)))
  )
}
