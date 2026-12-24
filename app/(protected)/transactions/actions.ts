'use server'

// -----------------------------------------------------------------------------
// Transaction Log Server Actions
// -----------------------------------------------------------------------------
// Saves a correction to one existing transaction. Active admins only: checked
// here, and again by the database. The database also refuses locked dates and
// records every correction by itself (migration 010).
// -----------------------------------------------------------------------------

import { revalidatePath } from 'next/cache'
import { requireActiveAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import {
  checkTransactionEdit,
  EDIT_ERRORS,
  isEditValues,
  sameValues,
  type EditKitType,
  type EditReason,
  type EditValues,
} from '@/lib/transaction-edit'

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
