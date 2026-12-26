'use server'

// -----------------------------------------------------------------------------
// Dashboard Server Actions
// -----------------------------------------------------------------------------
// Server actions are functions that run on the server but can be called from
// client components. They handle all data mutations (creates, updates, deletes)
// and refresh the page data when done via revalidatePath().
// -----------------------------------------------------------------------------

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/auth'
import { validateTransactionDate } from '@/lib/dates'
import { removeCostText } from '@/lib/item-description'
import { checkReason, MOVEMENT_ERRORS } from '@/lib/reasons'
import { checkItemProductLine } from '@/lib/settings'


// =============================================================================
// BOM MANAGER ACTIONS
// =============================================================================

// Add a new item to a kit's bill of materials
export async function addBomItem(data: {
  kitTypeId: string
  itemId: string
  quantityRequired: number
}): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  const { error } = await supabase.from('bom_items').insert({
    kit_type_id: data.kitTypeId,
    item_id: data.itemId,
    quantity_required: data.quantityRequired,
  })

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}

// Change how many of an item are required per kit
export async function updateBomItem(
  bomItemId: string,
  quantityRequired: number
): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  const { error } = await supabase
    .from('bom_items')
    .update({ quantity_required: quantityRequired })
    .eq('id', bomItemId)

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}

// Remove an item from a kit's bill of materials
export async function deleteBomItem(bomItemId: string): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  const { error } = await supabase.from('bom_items').delete().eq('id', bomItemId)

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}


// =============================================================================
// ITEM MANAGER ACTIONS
// =============================================================================

// Check the product line picked for an item. Returns what is wrong, or null.
// `item` is the item as it is saved now.
async function findProductLineError(
  supabase: Awaited<ReturnType<typeof createClient>>,
  pickedId: string | null,
  item: { is_active: boolean; product_line_id: string | null }
): Promise<string | null> {
  let found: { is_active: boolean } | null = null
  if (pickedId !== null) {
    const { data, error } = await supabase
      .from('product_lines')
      .select('is_active')
      .eq('id', pickedId)
      .maybeSingle()
    if (error) return error.message
    found = data
  }
  return checkItemProductLine({
    isItemActive: item.is_active, pickedId, found, currentId: item.product_line_id,
  })
}

// Add a brand new inventory item to the system
export async function addItem(data: {
  sku: string
  name: string
  description: string
  unit_of_measure: string
  reorder_point: number
  exclude_from_value: boolean
  product_line_id: string | null
}): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  // A new item is active, so it must have an active product line
  const productLineId = data.product_line_id || null
  const lineError = await findProductLineError(supabase, productLineId, {
    is_active: true, product_line_id: null,
  })
  if (lineError) return { error: lineError }

  // Cost is kept in its own tables, never in the description
  const { error } = await supabase
    .from('items')
    .insert({ ...data, product_line_id: productLineId, description: removeCostText(data.description) })

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}

// Update an existing inventory item's details
export async function updateItem(
  itemId: string,
  data: {
    sku: string
    name: string
    description: string
    unit_of_measure: string
    reorder_point: number
    exclude_from_value: boolean
    product_line_id: string | null
  }
): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  // Whether it needs a product line, and which one it may keep, depends on the
  // item as it is saved now, not on what the browser says
  const { data: item, error: itemError } = await supabase
    .from('items')
    .select('is_active, product_line_id')
    .eq('id', itemId)
    .maybeSingle()
  if (itemError) return { error: itemError.message }
  if (!item) return { error: 'That item no longer exists.' }

  const productLineId = data.product_line_id || null
  const lineError = await findProductLineError(supabase, productLineId, item)
  if (lineError) return { error: lineError }

  // Cost is kept in its own tables, never in the description
  const { error } = await supabase
    .from('items')
    .update({ ...data, product_line_id: productLineId, description: removeCostText(data.description) })
    .eq('id', itemId)

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}

// Soft-delete an item — marks it inactive but keeps all history
// (We never hard-delete items because their transaction history is important)
export async function deactivateItem(itemId: string): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  const { error } = await supabase
    .from('items')
    .update({ is_active: false })
    .eq('id', itemId)

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}

// Re-enable an item that was previously deactivated
export async function reactivateItem(itemId: string): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  // An active item must have a product line. An inactive one may have none.
  const { data: item, error: itemError } = await supabase
    .from('items')
    .select('product_line_id')
    .eq('id', itemId)
    .maybeSingle()
  if (itemError) return { error: itemError.message }
  if (!item) return { error: 'That item no longer exists.' }
  if (item.product_line_id === null) {
    return { error: 'This item has no product line. Edit it and choose one, then reactivate it.' }
  }

  const { error } = await supabase
    .from('items')
    .update({ is_active: true })
    .eq('id', itemId)

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}


// =============================================================================
// BOM ITEM NAME / UNIT UPDATE ACTION
// =============================================================================

// Update an item's name and unit of measure directly in the items table.
// Called from the BOM Manager when an admin edits those fields inline.
export async function updateItemNameAndUnit(
  itemId: string,
  name: string,
  unitOfMeasure: string
): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  const { error } = await supabase
    .from('items')
    .update({ name: name.trim(), unit_of_measure: unitOfMeasure.trim() })
    .eq('id', itemId)

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}


// =============================================================================
// ALERT SETTINGS ACTIONS
// =============================================================================

// Save alert settings for an item.
// Uses "upsert" which means: insert if no row exists, update if one already does.
export async function upsertAlertSettings(
  itemId: string,
  alertEnabled: boolean,
  overrideThreshold: number | null
): Promise<{ error: string | null }> {
  await requireAdmin()
  const supabase = await createClient()

  const { error } = await supabase.from('alert_settings').upsert(
    {
      item_id: itemId,
      alert_enabled: alertEnabled,
      override_threshold: overrideThreshold,
    },
    { onConflict: 'item_id' } // update existing row if item_id already exists
  )

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}


// =============================================================================
// ADJUST STOCK ACTION
// =============================================================================

// Manually adjust an item's stock level. Admin-only.
// Supports two modes:
//   - "set": Set stock to an exact count (we calculate the delta)
//   - "delta": Add or remove a specific quantity directly
// Creates an 'adjust' transaction to preserve the full audit trail.
export async function adjustStock(data: {
  itemId: string
  adjustmentType: 'set' | 'delta'
  value: number
  currentQuantity: number
  reasonId: string
  note: string
  transactionDate: string
}): Promise<{ error: string | null }> {
  const profile = await requireAdmin()
  const supabase = await createClient()

  // Re-check the date on the server. The modal blocks future dates too, but a
  // browser check can be bypassed by calling this action directly.
  const { date: transactionDate, error: dateError } = validateTransactionDate(data.transactionDate)
  if (dateError) return { error: dateError }

  // A reason is required, and must be an active adjustment reason
  if (!data.reasonId) return { error: MOVEMENT_ERRORS.reason_missing.en }
  const { data: reason, error: reasonError } = await supabase
    .from('transaction_reasons')
    .select('applies_to, is_active')
    .eq('id', data.reasonId)
    .maybeSingle()
  if (reasonError) return { error: reasonError.message }
  const reasonProblem = checkReason(reason, 'adjustment')
  if (reasonProblem) return { error: MOVEMENT_ERRORS[reasonProblem].en }

  // Calculate the transaction quantity based on adjustment type
  let quantity: number
  if (data.adjustmentType === 'set') {
    // "Set to exact count" — delta is new value minus current stock
    quantity = data.value - data.currentQuantity
  } else {
    // "Add/Remove quantity" — use the entered value directly
    quantity = data.value
  }

  // Don't create a no-op transaction
  if (quantity === 0) {
    return { error: 'No change — the adjusted quantity equals the current stock.' }
  }

  const { error } = await supabase
    .from('inventory_transactions')
    .insert({
      item_id: data.itemId,
      transaction_type: 'adjust',
      quantity,
      reason_id: data.reasonId,
      notes: data.note.trim() || null,
      created_by: profile.id,
      transaction_date: transactionDate,
    })

  if (error) return { error: error.message }

  revalidatePath('/dashboard')
  return { error: null }
}


// =============================================================================
// INVENTORY OVERVIEW ACTION
// =============================================================================

// Fetch the transaction history for a specific item.
// Called on-demand when a user clicks an item row to expand it.
export async function getItemTransactions(itemId: string): Promise<{
  data: Array<{
    id: string
    transaction_type: string
    quantity: number
    notes: string | null
    created_at: string
    profiles: { full_name: string | null; email: string } | null
  }> | null
  error: string | null
}> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('inventory_transactions')
    .select('id, transaction_type, quantity, notes, created_at, profiles(full_name, email)')
    .eq('item_id', itemId)
    .order('created_at', { ascending: false })
    .limit(50) // Show the 50 most recent transactions

  if (error) return { data: null, error: error.message }

  // Cast the joined profile data to the expected shape.
  // Supabase infers profiles as an array type, but since created_by is a single FK
  // it's always one object (or null). We cast through 'unknown' to satisfy TypeScript.
  return {
    data: data as unknown as Array<{
      id: string
      transaction_type: string
      quantity: number
      notes: string | null
      created_at: string
      profiles: { full_name: string | null; email: string } | null
    }>,
    error: null,
  }
}
