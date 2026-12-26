'use server'

// -----------------------------------------------------------------------------
// Warehouse Server Actions
// -----------------------------------------------------------------------------
// These functions run on the server and handle all inventory movements.
// They're called directly from the warehouse form components.
//
// After any consume transaction, we run a "threshold crossing" check:
// if an item's stock just dropped below its alert threshold for the first time
// (and hasn't been alerted in the past 24 hours), we send an alert email.
// -----------------------------------------------------------------------------

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { revalidatePath } from 'next/cache'
import { requireWarehouseUser } from '@/lib/auth'
import { getItemsToAlert, markAlertsSent, sendAlertEmail } from '@/lib/alerts'
import { validateTransactionDate } from '@/lib/dates'
import { parseCostInput } from '@/lib/costs'
import { loadReceivingSets } from '@/lib/receiving-set-data'
import {
  priceOfOne,
  sameUnitCosts,
  splitSetPrice,
  type ItemUnitCost,
  type PriceMode,
  type ReceiveErrorCode,
  type ReceivingSet,
} from '@/lib/receiving-sets'
import { checkReason, MOVEMENT_ERRORS, type MovementErrorCode } from '@/lib/reasons'


// =============================================================================
// RECEIVE INVENTORY
// =============================================================================
// Records stock arriving — a purchase delivery, a return from the field, etc.
// Creates a 'receive' transaction with a positive quantity.
// No alert check needed here — receiving stock can't push anything below threshold.

export async function receiveInventory(data: {
  itemId: string
  quantity: number
  reference: string
  notes: string
  transactionDate: string
}): Promise<{ transactionId: string | null; error: string | null }> {
  const profile = await requireWarehouseUser()
  const supabase = await createClient()

  // Re-check the date on the server. The form blocks future dates too, but a
  // browser check can be bypassed by calling this action directly.
  const { date: transactionDate, error: dateError } = validateTransactionDate(data.transactionDate)
  if (dateError) return { transactionId: null, error: dateError }

  const fullNotes = [
    data.reference.trim() ? `Ref: ${data.reference.trim()}` : null,
    data.notes.trim() || null,
  ]
    .filter(Boolean)
    .join(' | ') || null

  const { data: result, error } = await supabase
    .from('inventory_transactions')
    .insert({
      item_id: data.itemId,
      transaction_type: 'receive',
      quantity: data.quantity,
      notes: fullNotes,
      created_by: profile.id,
      transaction_date: transactionDate,
    })
    .select('id')
    .single()

  if (error) return { transactionId: null, error: error.message }

  revalidatePath('/warehouse')
  return { transactionId: result.id, error: null }
}


// =============================================================================
// SAVE RECEIPTS WITH PRICES (internal helper)
// =============================================================================
// Creates one 'receive' transaction per line, plus the price paid for each line
// that has one. Used by the batch receive form and by "Receive a set".
//
// Prices go in receipt_costs, a separate table that warehouse users cannot
// read. If the prices fail to save, the transactions are removed again.

// The code lets the forms show the problem in the user's language
type ReceiveResult = { error: string | null; errorCode?: ReceiveErrorCode; sku?: string }

async function saveReceipts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  data: {
    lines: { itemId: string; quantity: number; unitCost: number | null }[]
    notes: string | null
    transactionDate: string
    createdBy: string
  }
): Promise<ReceiveResult> {
  // Give each receipt its id now, so its price can be matched to it below
  const lines = data.lines.map((l) => ({ ...l, transactionId: crypto.randomUUID() }))

  const transactions = lines.map((l) => ({
    id: l.transactionId,
    item_id: l.itemId,
    transaction_type: 'receive' as const,
    quantity: l.quantity,
    notes: data.notes,
    created_by: data.createdBy,
    transaction_date: data.transactionDate,
  }))
  const receiptCosts = lines
    .filter((l) => l.unitCost !== null)
    .map((l) => ({
      transaction_id: l.transactionId,
      unit_cost: l.unitCost,
      created_by: data.createdBy,
    }))

  const { error } = await supabase
    .from('inventory_transactions')
    .insert(transactions)

  if (error) return { error: error.message }

  if (receiptCosts.length > 0) {
    const { error: priceError } = await supabase.from('receipt_costs').insert(receiptCosts)

    if (priceError) {
      // Don't leave receipts behind without their prices: remove the ones we
      // just created. .select() returns the removed rows so we can confirm it.
      const ids = transactions.map((t) => t.id)
      const { data: removed, error: removeError } = await supabase
        .from('inventory_transactions')
        .delete()
        .in('id', ids)
        .select('id')

      revalidatePath('/warehouse')
      if (removeError || removed.length !== ids.length) {
        return {
          error: 'The prices could not be saved, and the receipts could not be removed.',
          errorCode: 'price_not_undone',
        }
      }
      return { error: 'The prices could not be saved. Nothing was recorded.', errorCode: 'price_not_saved' }
    }
  }

  revalidatePath('/warehouse')
  return { error: null }
}


// =============================================================================
// BATCH RECEIVE INVENTORY
// =============================================================================
// Records multiple physical items arriving at once — one transaction per item.
// Used by the "Digital Worksheet" batch receive mode where staff enter
// quantities for many items at once and hit one big save button.
//
// Admins can also enter a price for each item: the price per unit or the total
// paid. With a total, the division is done here, never in the browser.

export async function batchReceiveInventory(data: {
  entries: { itemId: string; quantity: number; price?: string }[]
  priceMode: PriceMode // what every price in this receipt means
  notes: string
  transactionDate: string
}): Promise<ReceiveResult> {
  const profile = await requireWarehouseUser()
  const supabase = await createClient()

  // Re-check the date on the server (see receiveInventory above).
  const { date: transactionDate, error: dateError } = validateTransactionDate(data.transactionDate)
  if (dateError !== null) return { error: dateError }

  // Check every price before saving anything
  const lines: { itemId: string; quantity: number; unitCost: number | null }[] = []
  for (const e of data.entries.filter((e) => e.quantity > 0)) {
    let unitCost: number | null = null // price is optional
    if (e.price !== undefined && e.price !== '') {
      if (profile.role !== 'admin') {
        return { error: 'Only admins can enter prices.', errorCode: 'price_not_allowed' }
      }
      const { cost, error: costError } = parseCostInput(e.price)
      if (costError !== null || !isPriceMode(data.priceMode)) {
        return { error: 'A price is not valid.', errorCode: 'price_invalid' }
      }
      unitCost = priceOfOne(data.priceMode, cost, e.quantity)
    }
    lines.push({ itemId: e.itemId, quantity: e.quantity, unitCost })
  }

  if (lines.length === 0) {
    return { error: 'No items have a quantity entered.' }
  }

  return saveReceipts(supabase, {
    lines,
    notes: data.notes.trim() || null,
    transactionDate,
    createdBy: profile.id,
  })
}

// The browser can send anything, so confirm it is one of the two choices
function isPriceMode(value: unknown): value is PriceMode {
  return value === 'unit' || value === 'total'
}


// =============================================================================
// RECEIVE A SET
// =============================================================================
// A set is a box bought at one price that holds several items. Active admins
// only, because sets show costs.

// Load the active sets for the form, with the current cost of every item
export async function getReceivingSets(): Promise<
  { sets: ReceivingSet[]; errorCode: null } | { sets: null; errorCode: ReceiveErrorCode }
> {
  const profile = await requireWarehouseUser()
  if (profile.role !== 'admin' || !profile.is_active) {
    return { sets: null, errorCode: 'price_not_allowed' }
  }

  try {
    return { sets: await loadReceivingSets(), errorCode: null }
  } catch (err) {
    console.error('[Sets] Could not load the receiving sets:', err)
    return { sets: null, errorCode: 'sets_not_loaded' }
  }
}

// Record a number of sets arriving: one 'receive' transaction per item, each
// with its price paid. Everything is loaded and calculated again here. The
// costs from the browser are only used to check that the admin saw the same.
export async function receiveSet(data: {
  setId: string
  numSets: number
  priceMode: PriceMode // 'unit' = the price of one set
  price: string
  shownCosts: ItemUnitCost[]
  note: string
  transactionDate: string
}): Promise<ReceiveResult> {
  const profile = await requireWarehouseUser()
  if (profile.role !== 'admin' || !profile.is_active) {
    return { error: 'Only admins can receive a set.', errorCode: 'price_not_allowed' }
  }

  // Re-check the date on the server (see receiveInventory above).
  const { date: transactionDate, error: dateError } = validateTransactionDate(data.transactionDate)
  if (dateError !== null) return { error: dateError }

  if (!Number.isSafeInteger(data.numSets) || data.numSets < 1) {
    return { error: 'The number of sets is not valid.', errorCode: 'set_count_invalid' }
  }
  const { cost: price, error: priceError } = parseCostInput(data.price)
  if (priceError !== null || !isPriceMode(data.priceMode)) {
    return { error: 'The price is not valid.', errorCode: 'price_invalid' }
  }
  if (!data.setId) return { error: 'No set was picked.', errorCode: 'set_missing' }

  let set: ReceivingSet | undefined
  try {
    set = (await loadReceivingSets(data.setId))[0]
  } catch (err) {
    console.error('[Sets] Could not load the receiving set:', err)
    return { error: 'The set could not be loaded.', errorCode: 'sets_not_loaded' }
  }
  if (!set) return { error: 'That set can no longer be used.', errorCode: 'set_invalid' }

  const { unitCosts, error: splitError } = splitSetPrice({
    splitMethod: set.splitMethod,
    setPrice: priceOfOne(data.priceMode, price, data.numSets),
    items: set.items,
  })
  if (splitError !== null) {
    return { error: 'The set price could not be split.', errorCode: splitError.code, sku: splitError.sku }
  }

  const lines = set.items.map((item, i) => ({
    itemId: item.itemId,
    quantity: item.quantityPerSet * data.numSets,
    unitCost: unitCosts[i],
  }))
  if (!sameUnitCosts(data.shownCosts, lines)) {
    return { error: 'The costs changed. Nothing was recorded.', errorCode: 'set_costs_changed' }
  }

  const notes = [
    `Set received: ${data.numSets}× ${set.name}`,
    data.note.trim() || null,
  ]
    .filter(Boolean)
    .join(' | ')

  const supabase = await createClient()
  return saveReceipts(supabase, { lines, notes, transactionDate, createdBy: profile.id })
}


// =============================================================================
// UNDO A TRANSACTION
// =============================================================================
// Deletes a specific transaction — used by the 30-second undo button.
// Only allows deleting transactions that belong to the current user and
// were created within the last 5 minutes (safety check beyond the UI timer).

export async function undoTransaction(transactionId: string): Promise<{ error: string | null }> {
  const profile = await requireWarehouseUser()
  const supabase = await createClient()

  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString()

  const { error } = await supabase
    .from('inventory_transactions')
    .delete()
    .eq('id', transactionId)
    .eq('created_by', profile.id)
    .gte('created_at', fiveMinutesAgo)

  if (error) return { error: error.message }

  revalidatePath('/warehouse')
  return { error: null }
}


// =============================================================================
// KIT TYPE CHECK (internal helper)
// =============================================================================
// Loads a kit type and confirms it can be used. The name comes from the
// database, so a note can never carry a name made up by the browser.

type MovementError = { error: string; errorCode?: MovementErrorCode }

// Build an error the forms can show in the user's language
function movementError(code: MovementErrorCode): MovementError {
  return { error: MOVEMENT_ERRORS[code].en, errorCode: code }
}

async function getActiveKitType(
  supabase: Awaited<ReturnType<typeof createClient>>,
  kitTypeId: string
): Promise<{ kitType: { id: string; name: string }; problem: null } | { kitType: null; problem: MovementError }> {
  const { data, error } = await supabase
    .from('kit_types')
    .select('id, name')
    .eq('id', kitTypeId)
    .eq('is_active', true)
    .maybeSingle()

  if (error) return { kitType: null, problem: { error: error.message } }
  if (!data) return { kitType: null, problem: movementError('kit_type_invalid') }
  return { kitType: data, problem: null }
}


// =============================================================================
// SHIP KITS
// =============================================================================
// Records the shipment of a number of complete kits.
// Creates one 'consume' transaction for EACH component item in the BOM.
// After inserting, checks whether any item just crossed below its threshold.

export async function shipKits(data: {
  kitTypeId: string
  numKits: number
  notes: string
  transactionDate: string
}): Promise<{ error: string | null; errorCode?: MovementErrorCode }> {
  const profile = await requireWarehouseUser()
  const supabase = await createClient()

  // Re-check the date on the server (see receiveInventory above).
  const { date: transactionDate, error: dateError } = validateTransactionDate(data.transactionDate)
  if (dateError) return { error: dateError }

  // The kit type must exist and be active
  const { kitType, problem } = await getActiveKitType(supabase, data.kitTypeId)
  if (problem) return problem

  // 1. Fetch BOM for this kit type
  const { data: bomItems, error: bomError } = await supabase
    .from('bom_items')
    .select('item_id, quantity_required')
    .eq('kit_type_id', data.kitTypeId)

  if (bomError) return { error: bomError.message }
  if (!bomItems || bomItems.length === 0) {
    return { error: 'This kit has no items in its bill of materials.' }
  }

  // 2. Snapshot current stock BEFORE the transaction
  //    (needed to detect which items just crossed below threshold)
  const itemIds = bomItems.map((b) => b.item_id)
  const { data: preInventory } = await supabase
    .from('current_inventory')
    .select('item_id, quantity_on_hand')
    .in('item_id', itemIds)

  // Map of itemId → quantity BEFORE this transaction
  const prevQtyMap = new Map<string, number>(
    (preInventory ?? []).map((r) => [r.item_id, r.quantity_on_hand])
  )

  // 3. Build and insert all transactions
  const fullNotes = [
    `Kit shipment: ${data.numKits}× ${kitType.name}`,
    data.notes.trim() || null,
  ]
    .filter(Boolean)
    .join(' | ')

  const transactions = bomItems.map((bom) => ({
    item_id: bom.item_id,
    transaction_type: 'consume' as const,
    quantity: -(bom.quantity_required * data.numKits),
    notes: fullNotes,
    kit_type_id: kitType.id,
    created_by: profile.id,
    transaction_date: transactionDate,
  }))

  const { error: insertError } = await supabase
    .from('inventory_transactions')
    .insert(transactions)

  if (insertError) return { error: insertError.message }

  revalidatePath('/warehouse')

  // 4. Check for threshold crossings (fire-and-forget — don't fail the action if alerts fail)
  fireThresholdCheck(itemIds, prevQtyMap).catch((err) => {
    console.error('[Alerts] Threshold check failed after shipKits:', err)
  })

  return { error: null }
}


// =============================================================================
// SHIP KIT (PARTIAL) — accepts custom quantities per item
// =============================================================================
// Like shipKits, but each BOM item can have a different quantity (for partial
// shipments when staff don't have enough of every item).

export async function shipKitPartial(data: {
  kitTypeId: string
  numKits: number
  items: { itemId: string; quantity: number }[]
  notes: string
  transactionDate: string
}): Promise<{ error: string | null; errorCode?: MovementErrorCode }> {
  const profile = await requireWarehouseUser()
  const supabase = await createClient()

  // Re-check the date on the server (see receiveInventory above).
  const { date: transactionDate, error: dateError } = validateTransactionDate(data.transactionDate)
  if (dateError) return { error: dateError }

  // The kit type must exist and be active
  const { kitType, problem } = await getActiveKitType(supabase, data.kitTypeId)
  if (problem) return problem

  // Filter to only items with quantity > 0
  const entries = data.items.filter((e) => e.quantity > 0)
  if (entries.length === 0) {
    return { error: 'No items have a quantity to ship.' }
  }

  // Snapshot current stock BEFORE the transaction
  const itemIds = entries.map((e) => e.itemId)
  const { data: preInventory } = await supabase
    .from('current_inventory')
    .select('item_id, quantity_on_hand')
    .in('item_id', itemIds)

  const prevQtyMap = new Map<string, number>(
    (preInventory ?? []).map((r) => [r.item_id, r.quantity_on_hand])
  )

  const fullNotes = [
    `Kit shipment: ${data.numKits}× ${kitType.name}`,
    data.notes.trim() || null,
  ]
    .filter(Boolean)
    .join(' | ')

  // Build transactions with the custom quantities from the pick-list
  const transactions = entries.map((e) => ({
    item_id: e.itemId,
    transaction_type: 'consume' as const,
    quantity: -e.quantity,
    notes: fullNotes,
    kit_type_id: kitType.id,
    created_by: profile.id,
    transaction_date: transactionDate,
  }))

  const { error: insertError } = await supabase
    .from('inventory_transactions')
    .insert(transactions)

  if (insertError) return { error: insertError.message }

  revalidatePath('/warehouse')

  fireThresholdCheck(itemIds, prevQtyMap).catch((err) => {
    console.error('[Alerts] Threshold check failed after shipKitPartial:', err)
  })

  return { error: null }
}


// =============================================================================
// SHIP INDIVIDUAL ITEM
// =============================================================================
// Records the shipment of a single item (not a full kit).
// After inserting, checks whether this item just crossed below its threshold.

export async function shipIndividualItem(data: {
  itemId: string
  quantity: number
  reasonId: string
  kitTypeId: string // only used when the reason needs a kit type
  reference: string
  notes: string
  transactionDate: string
}): Promise<{ transactionId: string | null; error: string | null; errorCode?: MovementErrorCode }> {
  const profile = await requireWarehouseUser()
  const supabase = await createClient()

  // Re-check the date on the server (see receiveInventory above).
  const { date: transactionDate, error: dateError } = validateTransactionDate(data.transactionDate)
  if (dateError) return { transactionId: null, error: dateError }

  // A reason is required, and must be an active shipment reason
  if (!data.reasonId) return { transactionId: null, ...movementError('reason_missing') }
  const { data: reason, error: reasonError } = await supabase
    .from('transaction_reasons')
    .select('applies_to, is_active, needs_kit_type')
    .eq('id', data.reasonId)
    .maybeSingle()
  if (reasonError) return { transactionId: null, error: reasonError.message }
  const reasonProblem = checkReason(reason, 'shipment')
  if (reasonProblem) return { transactionId: null, ...movementError(reasonProblem) }

  // Some reasons also need a kit type. For the others it is left empty.
  let kitTypeId: string | null = null
  if (reason?.needs_kit_type) {
    if (!data.kitTypeId) return { transactionId: null, ...movementError('kit_type_missing') }
    const { kitType, problem } = await getActiveKitType(supabase, data.kitTypeId)
    if (problem) return { transactionId: null, ...problem }
    kitTypeId = kitType.id
  }

  // Snapshot current stock BEFORE the transaction
  const { data: preInventory } = await supabase
    .from('current_inventory')
    .select('quantity_on_hand')
    .eq('item_id', data.itemId)
    .single()

  const prevQtyMap = new Map([[data.itemId, preInventory?.quantity_on_hand ?? 0]])

  // Build notes string
  const fullNotes = [
    data.reference.trim() ? `Ref: ${data.reference.trim()}` : null,
    data.notes.trim() || null,
  ]
    .filter(Boolean)
    .join(' | ') || null

  const { data: result, error } = await supabase
    .from('inventory_transactions')
    .insert({
      item_id: data.itemId,
      transaction_type: 'consume',
      quantity: -data.quantity,
      notes: fullNotes,
      reason_id: data.reasonId,
      kit_type_id: kitTypeId,
      created_by: profile.id,
      transaction_date: transactionDate,
    })
    .select('id')
    .single()

  if (error) return { transactionId: null, error: error.message }

  revalidatePath('/warehouse')

  // Check for threshold crossing (fire-and-forget)
  fireThresholdCheck([data.itemId], prevQtyMap).catch((err) => {
    console.error('[Alerts] Threshold check failed after shipIndividualItem:', err)
  })

  return { transactionId: result.id, error: null }
}


// =============================================================================
// THRESHOLD CROSSING CHECK (internal helper)
// =============================================================================
// Called after consume transactions. Sends an alert if any affected item just
// dropped below its reorder threshold for the first time (since last alert).
//
// Uses the admin client so it can update last_alert_sent regardless of RLS.

async function fireThresholdCheck(
  itemIds: string[],
  prevQtyMap: Map<string, number>
): Promise<void> {
  const supabase = createAdminClient()

  // Find items that need alerts, passing the "previous quantities" so the
  // logic can detect which ones just crossed below their threshold
  const itemsToAlert = await getItemsToAlert(supabase, {
    onlyItemIds: itemIds,
    crossingItems: prevQtyMap,
  })

  if (itemsToAlert.length === 0) return

  console.log(
    `[Alerts] ${itemsToAlert.length} item(s) just crossed below threshold:`,
    itemsToAlert.map((i) => i.sku).join(', ')
  )

  // Send the alert email
  const emailId = await sendAlertEmail(itemsToAlert)
  console.log(`[Alerts] Threshold-crossing alert sent. Resend ID: ${emailId}`)

  // Mark as alerted so we don't re-alert within 24 hours
  await markAlertsSent(supabase, itemsToAlert.map((i) => i.alertSettingsId))
}
