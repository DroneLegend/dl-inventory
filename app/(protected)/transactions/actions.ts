'use server'

// -----------------------------------------------------------------------------
// Transaction Log Server Actions
// -----------------------------------------------------------------------------
// Saves a correction to one existing transaction, or to all lines of one kit
// shipment. Also corrects the price paid on a receipt, and loads the history of
// a transaction. Active admins only: checked here, and again by the database.
// The database also refuses locked dates and records every correction by itself
// (migrations 007 and 010).
// -----------------------------------------------------------------------------

import { revalidatePath } from 'next/cache'
import { requireActiveAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import {
  allLinesMatch,
  checkSavedCount,
  checkShipmentLines,
  checkTransactionEdit,
  EDIT_ERRORS,
  getTransactionKind,
  isEditValues,
  sameValues,
  type EditKitType,
  type EditReason,
  type EditValues,
} from '@/lib/transaction-edit'
import {
  buildTransactionHistory,
  peopleInHistory,
  type HistoryEntry,
  type PriceLogRow,
  type PriceRow,
  type TransactionLogRow,
} from '@/lib/transaction-history'
import {
  checkPriceEdit,
  checkPriceRemoval,
  isPriceMode,
  isSeenPrice,
} from '@/lib/transaction-price'
import type { PriceMode } from '@/lib/receiving-sets'

// `original` is what the admin saw when the form was opened, and `draft` is
// what they entered. Nothing else from the browser is used.
export async function saveTransactionEdit(
  transactionId: string,
  original: EditValues,
  draft: EditValues
): Promise<{ error: string | null }> {
  await requireActiveAdmin()

  if (typeof transactionId !== 'string' || !isEditValues(original) || !isEditValues(draft)) {
    return { error: EDIT_ERRORS.notReadable }
  }

  // The signed-in user's own client, so the database knows who made the change
  const supabase = await createClient()

  // Load the transaction, and the picked reason and kit type (if any)
  const [transactionResult, reasonResult, kitTypeResult] = await Promise.all([
    supabase
      .from('inventory_transactions')
      .select('transaction_type, transaction_date, notes, reason_id, kit_type_id')
      .eq('id', transactionId)
      .maybeSingle(),
    draft.reasonId === null
      ? { data: null, error: null }
      : supabase
          .from('transaction_reasons')
          .select('id, name, applies_to, needs_kit_type, is_active')
          .eq('id', draft.reasonId)
          .maybeSingle(),
    draft.kitTypeId === null
      ? { data: null, error: null }
      : supabase
          .from('kit_types')
          .select('id, name, is_active')
          .eq('id', draft.kitTypeId)
          .maybeSingle(),
  ])
  const loadError = transactionResult.error ?? reasonResult.error ?? kitTypeResult.error
  if (loadError) return { error: loadError.message }

  // Stop if it is gone, or no longer holds what the admin saw
  const transaction = transactionResult.data
  if (!transaction) return { error: EDIT_ERRORS.outOfDate }
  const saved: EditValues = {
    date: transaction.transaction_date,
    note: transaction.notes,
    reasonId: transaction.reason_id,
    kitTypeId: transaction.kit_type_id,
  }
  if (!sameValues(saved, original)) return { error: EDIT_ERRORS.outOfDate }

  // Apply every rule again, using only what the database says
  const { values, error: ruleError } = checkTransactionEdit({
    transactionType: transaction.transaction_type,
    saved,
    draft,
    reason: reasonResult.data as EditReason | null,
    kitType: kitTypeResult.data as EditKitType | null,
  })
  if (ruleError !== null) return { error: ruleError }

  // Save only if all four values are still what the admin saw. Checking this in
  // the update itself leaves no gap for someone else's change to slip into.
  let update = supabase
    .from('inventory_transactions')
    .update({
      transaction_date: values.date,
      notes: values.note,
      reason_id: values.reasonId,
      kit_type_id: values.kitTypeId,
    })
    .eq('id', transactionId)
    .eq('transaction_date', original.date)
  // An empty value needs "is null", because nothing ever equals null in SQL
  update = original.note === null ? update.is('notes', null) : update.eq('notes', original.note)
  update = original.reasonId === null
    ? update.is('reason_id', null)
    : update.eq('reason_id', original.reasonId)
  update = original.kitTypeId === null
    ? update.is('kit_type_id', null)
    : update.eq('kit_type_id', original.kitTypeId)

  // .select() returns the changed rows, so we can tell if nothing was changed.
  // The database's own message is shown as it is, such as for a locked period.
  const { data: updated, error } = await update.select('id')
  if (error) return { error: error.message }
  if (updated.length === 0) return { error: EDIT_ERRORS.outOfDate }

  // Refresh every page that shows transactions
  for (const path of ['/transactions', '/dashboard', '/warehouse']) {
    revalidatePath(path)
  }
  return { error: null }
}


// =============================================================================
// WHOLE KIT SHIPMENTS
// =============================================================================
// A kit shipment is saved as one transaction ("line") per item, all in a single
// insert. So its lines share exactly the same created_at and created_by.

type Supabase = Awaited<ReturnType<typeof createClient>>

// Load the shipment that a transaction belongs to: who saved it and when, what
// the opened transaction holds, and what every line holds (including that one).
async function loadShipment(supabase: Supabase, transactionId: string): Promise<
  | { shipment: { createdAt: string; createdBy: string; opened: EditValues; lines: EditValues[] }; error: null }
  | { shipment: null; error: string }
> {
  const { data: transaction, error: loadError } = await supabase
    .from('inventory_transactions')
    .select('transaction_type, transaction_date, notes, reason_id, kit_type_id, created_at, created_by')
    .eq('id', transactionId)
    .maybeSingle()
  if (loadError) return { shipment: null, error: loadError.message }
  if (!transaction) return { shipment: null, error: EDIT_ERRORS.outOfDate }

  const opened: EditValues = {
    date: transaction.transaction_date,
    note: transaction.notes,
    reasonId: transaction.reason_id,
    kitTypeId: transaction.kit_type_id,
  }
  if (getTransactionKind(transaction.transaction_type, opened) !== 'kit_shipment') {
    return { shipment: null, error: EDIT_ERRORS.notKitShipment }
  }

  // created_at is passed on exactly as the text we received. Turning it into a
  // Date would cut off the microseconds, and then no line would be found.
  const { data: rows, error: linesError } = await supabase
    .from('inventory_transactions')
    .select('transaction_date, notes, reason_id, kit_type_id')
    .eq('created_at', transaction.created_at)
    .eq('created_by', transaction.created_by)
    .eq('transaction_type', 'consume')
    .is('reason_id', null)
    .not('kit_type_id', 'is', null)
  if (linesError) return { shipment: null, error: linesError.message }

  return {
    shipment: {
      createdAt: transaction.created_at,
      createdBy: transaction.created_by,
      opened,
      lines: rows.map((row) => ({
        date: row.transaction_date,
        note: row.notes,
        reasonId: row.reason_id,
        kitTypeId: row.kit_type_id,
      })),
    },
    error: null,
  }
}

// For the edit form: how many lines the shipment has, and whether they all have
// the same date, note and kit type. Only reads.
export async function getShipmentSummary(
  transactionId: string
): Promise<{ lineCount: number; allMatch: boolean; error: null } | { error: string }> {
  await requireActiveAdmin()
  if (typeof transactionId !== 'string') return { error: EDIT_ERRORS.notReadable }

  const { shipment, error } = await loadShipment(await createClient(), transactionId)
  if (error !== null) return { error }
  return { lineCount: shipment.lines.length, allMatch: allLinesMatch(shipment.lines), error: null }
}

// Save the same correction to every line of a kit shipment. `original` and
// `lineCount` are what the admin saw, and `draft` is what they entered.
export async function saveShipmentEdit(
  transactionId: string,
  original: EditValues,
  draft: EditValues,
  lineCount: number
): Promise<{ error: string | null }> {
  await requireActiveAdmin()

  if (
    typeof transactionId !== 'string' || !isEditValues(original) || !isEditValues(draft) ||
    !Number.isInteger(lineCount) || lineCount < 2
  ) {
    return { error: EDIT_ERRORS.notReadable }
  }

  // The signed-in user's own client, so the database knows who made the change
  const supabase = await createClient()

  // Load the shipment again, and the picked kit type (if any)
  const [{ shipment, error: loadError }, kitTypeResult] = await Promise.all([
    loadShipment(supabase, transactionId),
    draft.kitTypeId === null
      ? { data: null, error: null }
      : supabase
          .from('kit_types')
          .select('id, name, is_active')
          .eq('id', draft.kitTypeId)
          .maybeSingle(),
  ])
  if (loadError !== null) return { error: loadError }
  if (kitTypeResult.error) return { error: kitTypeResult.error.message }

  // Stop if anything is no longer what the admin saw
  if (!sameValues(shipment.opened, original)) return { error: EDIT_ERRORS.outOfDate }
  const linesError = checkShipmentLines(shipment.lines, original, lineCount)
  if (linesError !== null) return { error: linesError }

  // The same rules as for one line. All lines are equal, so one check covers them.
  const { values, error: ruleError } = checkTransactionEdit({
    transactionType: 'consume', // loadShipment only accepts kit shipments
    saved: shipment.opened,
    draft,
    reason: null, // kit shipments have no reason, and the check refuses one
    kitType: kitTypeResult.data as EditKitType | null,
  })
  if (ruleError !== null) return { error: ruleError }

  // One single update for all lines. If the database refuses any line, such as
  // for a locked period, it saves none of them. Lines that no longer hold the
  // original values are not touched.
  const update = supabase
    .from('inventory_transactions')
    .update({
      transaction_date: values.date,
      notes: values.note,
      kit_type_id: values.kitTypeId,
    })
    .eq('created_at', shipment.createdAt)
    .eq('created_by', shipment.createdBy)
    .eq('transaction_type', 'consume')
    .eq('transaction_date', original.date)
    .eq('kit_type_id', original.kitTypeId)
    .is('reason_id', null)

  // .select() returns the changed rows, so we can count them
  const { data: updated, error } = await (
    original.note === null ? update.is('notes', null) : update.eq('notes', original.note)
  ).select('id')
  if (error) return { error: error.message }

  // Not every line was saved. The pages are not refreshed here, because that
  // could close the form and hide this message. It asks the admin to reload.
  const countError = checkSavedCount(updated.length, lineCount)
  if (countError !== null) return { error: countError }

  // Refresh every page that shows transactions
  for (const path of ['/transactions', '/dashboard', '/warehouse']) {
    revalidatePath(path)
  }
  return { error: null }
}


// =============================================================================
// PRICE PAID AND HISTORY
// =============================================================================

export type TransactionDetails = {
  quantity: number
  price: number | null // price per unit; null = no price, or not a receipt
  history: HistoryEntry[] // newest first
}

// For the edit form: the current price (receipts only) and the history. Only reads.
export async function getTransactionDetails(
  transactionId: string
): Promise<{ details: TransactionDetails; error: null } | { details: null; error: string }> {
  await requireActiveAdmin()
  if (typeof transactionId !== 'string') return { details: null, error: EDIT_ERRORS.notReadable }
  const supabase = await createClient()

  // Prices are asked for on every kind of transaction, but only receipts have them
  const [transactionResult, logResult, priceResult, priceLogResult, reasonsResult, kitTypesResult] =
    await Promise.all([
      supabase
        .from('inventory_transactions')
        .select('transaction_type, quantity, created_by, created_at')
        .eq('id', transactionId)
        .maybeSingle(),
      supabase
        .from('transaction_change_log')
        .select('id, action, old_values, new_values, changed_by, changed_at')
        .eq('transaction_id', transactionId),
      supabase
        .from('receipt_costs')
        .select('unit_cost, created_by, created_at')
        .eq('transaction_id', transactionId)
        .maybeSingle(),
      supabase
        .from('cost_change_log')
        .select('id, action, old_values, new_values, changed_by, changed_at')
        .eq('table_name', 'receipt_costs')
        .eq('record_id', transactionId),
      // All names, also of retired ones
      supabase.from('transaction_reasons').select('id, name'),
      supabase.from('kit_types').select('id, name'),
    ])
  const loadError = transactionResult.error ?? logResult.error ?? priceResult.error
    ?? priceLogResult.error ?? reasonsResult.error ?? kitTypesResult.error
  if (loadError) return { details: null, error: loadError.message }
  if (!transactionResult.data) return { details: null, error: EDIT_ERRORS.outOfDate }

  const recorded = {
    transaction: transactionResult.data,
    transactionLog: (logResult.data ?? []) as TransactionLogRow[],
    price: priceResult.data as PriceRow | null,
    priceLog: (priceLogResult.data ?? []) as PriceLogRow[],
  }

  // The names of everyone who entered or changed something
  const peopleResult = await supabase
    .from('profiles')
    .select('id, full_name, email')
    .in('id', peopleInHistory(recorded))
  if (peopleResult.error) return { details: null, error: peopleResult.error.message }

  return {
    details: {
      quantity: recorded.transaction.quantity,
      price: recorded.price?.unit_cost ?? null,
      history: buildTransactionHistory({
        ...recorded,
        reasons: reasonsResult.data ?? [],
        kitTypes: kitTypesResult.data ?? [],
        people: peopleResult.data,
      }),
    },
    error: null,
  }
}

// Load what the price rules need: the type, quantity and price as they are now
async function loadReceipt(supabase: Supabase, transactionId: string): Promise<
  | { receipt: { transactionType: string; quantity: number; current: number | null }; error: null }
  | { receipt: null; error: string }
> {
  const [transaction, price] = await Promise.all([
    supabase
      .from('inventory_transactions')
      .select('transaction_type, quantity')
      .eq('id', transactionId)
      .maybeSingle(),
    supabase
      .from('receipt_costs')
      .select('unit_cost')
      .eq('transaction_id', transactionId)
      .maybeSingle(),
  ])
  const error = transaction.error ?? price.error
  if (error) return { receipt: null, error: error.message }
  if (!transaction.data) return { receipt: null, error: EDIT_ERRORS.outOfDate }
  return {
    receipt: {
      transactionType: transaction.data.transaction_type,
      quantity: transaction.data.quantity,
      current: price.data?.unit_cost ?? null,
    },
    error: null,
  }
}

// Refresh every page that shows transactions or costs
function refreshAfterPriceChange() {
  for (const path of ['/transactions', '/dashboard', '/warehouse']) {
    revalidatePath(path)
  }
}

// Enter or correct the price paid on a receipt. `seenPrice` is the price per
// unit the admin saw (null = no price).
export async function saveReceiptPrice(
  transactionId: string,
  seenPrice: number | null,
  mode: PriceMode,
  input: string
): Promise<{ error: string | null }> {
  const profile = await requireActiveAdmin()
  if (
    typeof transactionId !== 'string' || !isSeenPrice(seenPrice) ||
    !isPriceMode(mode) || typeof input !== 'string'
  ) {
    return { error: EDIT_ERRORS.notReadable }
  }

  const supabase = await createClient()
  const { receipt, error: loadError } = await loadReceipt(supabase, transactionId)
  if (loadError !== null) return { error: loadError }

  // The division for "Total paid" uses the quantity from the database
  const { unitCost, error: ruleError } = checkPriceEdit({ ...receipt, seen: seenPrice }, mode, input)
  if (ruleError !== null) return { error: ruleError }

  if (seenPrice === null) {
    // No price yet: add one
    const { error } = await supabase
      .from('receipt_costs')
      .insert({ transaction_id: transactionId, unit_cost: unitCost, created_by: profile.id })
    // 23505 = duplicate key: someone else added a price a moment ago
    if (error) return { error: error.code === '23505' ? EDIT_ERRORS.outOfDate : error.message }
  } else {
    // Only corrects the price if it is still the one the admin saw
    const { data: updated, error } = await supabase
      .from('receipt_costs')
      .update({ unit_cost: unitCost })
      .eq('transaction_id', transactionId)
      .eq('unit_cost', seenPrice)
      .select('transaction_id')
    if (error) return { error: error.message }
    if (updated.length !== 1) return { error: EDIT_ERRORS.outOfDate }
  }

  refreshAfterPriceChange()
  return { error: null }
}

// Remove the price paid from a receipt. The receipt itself stays.
export async function removeReceiptPrice(
  transactionId: string,
  seenPrice: number | null
): Promise<{ error: string | null }> {
  await requireActiveAdmin()
  if (typeof transactionId !== 'string' || !isSeenPrice(seenPrice)) {
    return { error: EDIT_ERRORS.notReadable }
  }

  const supabase = await createClient()
  const { receipt, error: loadError } = await loadReceipt(supabase, transactionId)
  if (loadError !== null) return { error: loadError }
  const ruleError = checkPriceRemoval({ ...receipt, seen: seenPrice })
  if (ruleError !== null) return { error: ruleError }

  // Only removes the price if it is still the one the admin saw
  const { data: removed, error } = await supabase
    .from('receipt_costs')
    .delete()
    .eq('transaction_id', transactionId)
    .eq('unit_cost', seenPrice)
    .select('transaction_id')
  if (error) return { error: error.message }
  if (removed.length !== 1) return { error: EDIT_ERRORS.outOfDate }

  refreshAfterPriceChange()
  return { error: null }
}
