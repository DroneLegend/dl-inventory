// -----------------------------------------------------------------------------
// Settings Rules
// -----------------------------------------------------------------------------
// Checks for the receiving sets, reasons, product lines and report line names
// typed on the Settings page, and for the product line picked in Item Manager.
// The pages use them for quick feedback, and the server actions use them again,
// where it counts. There is no database code here, so it can be
// tested on its own.
//
// The set checks are repeated in the database, in migration 011.
// -----------------------------------------------------------------------------

import { COST_INPUT_MESSAGES, parseCostInput } from './costs'
import type { SplitMethod } from './receiving-sets'

// ---- Names and order ---------------------------------------------------------

// Is this name already used? Capital letters and outer spaces are ignored.
export function isNameTaken(name: string, otherNames: string[]): boolean {
  const clean = (text: string) => text.trim().toLowerCase()
  return otherNames.some((other) => clean(other) === clean(name))
}

// Move one entry up (-1) or down (+1). Returns a new list.
export function moveInList<T>(list: T[], index: number, step: -1 | 1): T[] {
  const target = index + step
  if (target < 0 || target >= list.length) return list
  const moved = [...list]
  moved[index] = list[target]
  moved[target] = list[index]
  return moved
}

// ---- Receiving sets ----------------------------------------------------------

// A set as typed in the form. Numbers are still text here.
export type SetDraft = {
  name: string
  splitMethod: SplitMethod
  defaultPrice: string // '' = none
  note: string
  items: SetDraftItem[]
}

export type SetDraftItem = {
  itemId: string // '' = not picked yet
  quantity: string
  isRemainder: boolean
  fixedUnitCost: string // '' = use the current cost
}

// The same set, checked and ready to save
export type CheckedSet = {
  name: string
  splitMethod: SplitMethod
  defaultPrice: number | null
  note: string | null
  items: CheckedSetItem[]
}

export type CheckedSetItem = {
  itemId: string
  quantityPerSet: number
  isRemainder: boolean
  fixedUnitCost: number | null
}

// Check only the items. Also used by the live preview, which needs no name.
export function checkSetItems(
  draft: Pick<SetDraft, 'splitMethod' | 'items'>
): { items: CheckedSetItem[]; error: null } | { items: null; error: string } {
  const refuse = (error: string) => ({ items: null, error })
  if (draft.items.length === 0) return refuse('Add at least one item to the set.')

  const items: CheckedSetItem[] = []
  for (const item of draft.items) {
    if (!item.itemId) return refuse('Pick an item on every line, or remove the empty line.')
    if (items.some((i) => i.itemId === item.itemId)) {
      return refuse('The same item is in the set twice.')
    }
    const quantity = item.quantity.trim()
    if (!/^\d+$/.test(quantity) || Number(quantity) < 1) {
      return refuse('Every quantity must be a whole number, 1 or more.')
    }

    // An equal set has no remainder item and no fixed costs, and the remainder
    // item never has a fixed cost
    const isRemainder = draft.splitMethod === 'remainder' && item.isRemainder
    let fixedUnitCost: number | null = null
    if (draft.splitMethod === 'remainder' && !isRemainder && item.fixedUnitCost.trim()) {
      const { cost, error } = parseCostInput(item.fixedUnitCost)
      if (error !== null) return refuse(`Fixed cost: ${COST_INPUT_MESSAGES[error]}`)
      fixedUnitCost = cost
    }
    items.push({ itemId: item.itemId, quantityPerSet: Number(quantity), isRemainder, fixedUnitCost })
  }

  if (draft.splitMethod === 'remainder' && items.filter((i) => i.isRemainder).length !== 1) {
    return refuse('Pick exactly one item to take the remainder.')
  }
  return { items, error: null }
}

// Check everything. otherNames are the names of all other sets, also retired ones.
export function checkSetDraft(
  draft: SetDraft,
  otherNames: string[]
): { set: CheckedSet; error: null } | { set: null; error: string } {
  const refuse = (error: string) => ({ set: null, error })

  const name = draft.name.trim()
  if (!name) return refuse('Type a name for the set.')
  if (isNameTaken(name, otherNames)) return refuse('Another set already has that name.')
  if (draft.splitMethod !== 'equal' && draft.splitMethod !== 'remainder') {
    return refuse('Pick how the price is split.')
  }

  let defaultPrice: number | null = null // optional
  if (draft.defaultPrice.trim()) {
    const { cost, error } = parseCostInput(draft.defaultPrice)
    if (error !== null) return refuse(`Default price: ${COST_INPUT_MESSAGES[error]}`)
    defaultPrice = cost
  }

  const { items, error } = checkSetItems(draft)
  if (error !== null) return refuse(error)
  return {
    set: { name, splitMethod: draft.splitMethod, defaultPrice, note: draft.note.trim() || null, items },
    error: null,
  }
}

// ---- Reasons -----------------------------------------------------------------

export type ReasonList = 'shipment' | 'adjustment'

// A reason as typed in the form
export type ReasonDraft = {
  name: string
  nameEs: string
  reportLine: string
  needsKitType: boolean // shipments only
}

// Returns what is wrong, or null. otherNames are the names of all other reasons
// in the same list, also retired ones.
export function checkReasonDraft(draft: ReasonDraft, otherNames: string[]): string | null {
  if (!draft.name.trim()) return 'Type the English name.'
  if (!draft.nameEs.trim()) return 'Type the Spanish name.'
  if (!draft.reportLine.trim()) return 'Type a report line name.'
  if (isNameTaken(draft.name, otherNames)) return 'Another reason in this list already has that name.'
  return null
}

// The forms require a reason, so each list must keep at least one active reason
export function isLastActiveReason(
  reasons: { id: string; applies_to: string; is_active: boolean }[],
  id: string
): boolean {
  const reason = reasons.find((r) => r.id === id)
  if (!reason || !reason.is_active) return false
  return !reasons.some((r) => r.id !== id && r.is_active && r.applies_to === reason.applies_to)
}

// ---- Product lines -----------------------------------------------------------

export type ProductLine = { id: string; name: string; is_active: boolean }

// Returns what is wrong with the name, or null. otherNames are the names of all
// other product lines, also retired ones.
export function checkProductLineName(name: string, otherNames: string[]): string | null {
  if (!name.trim()) return 'Type a name for the product line.'
  if (isNameTaken(name, otherNames)) return 'Another product line already has that name.'
  return null
}

// Why a product line cannot be retired, or null if no active item uses it
export function checkProductLineRetire(activeItems: number): string | null {
  if (activeItems === 0) return null
  return activeItems === 1
    ? '1 active item still uses this product line. Move it to another product line in Item Manager first.'
    : `${activeItems} active items still use this product line. Move them to another product line in Item Manager first.`
}

// Returns what is wrong with the product line picked for an item, or null.
//   pickedId   the picked product line, or null for none
//   found      that product line in the database, or null if it is not there
//   currentId  the one the item has now. It may stay, even if it was retired.
export function checkItemProductLine({ isItemActive, pickedId, found, currentId }: {
  isItemActive: boolean
  pickedId: string | null
  found: { is_active: boolean } | null
  currentId: string | null
}): string | null {
  if (pickedId === null) return isItemActive ? 'Choose a product line.' : null
  if (found === null) return 'That product line no longer exists. Choose another one.'
  if (!found.is_active && pickedId !== currentId) return 'That product line is retired. Choose another one.'
  return null
}
