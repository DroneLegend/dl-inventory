'use server'

// -----------------------------------------------------------------------------
// Settings Server Actions
// -----------------------------------------------------------------------------
// Everything the Settings page can change: receiving sets, reasons, product
// lines, report line names, the locked period and the report settings. Active
// admins only: each action checks this here, and the database refuses anyone
// else as well.
// -----------------------------------------------------------------------------

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { requireActiveAdmin } from '@/lib/auth'
import { validateTransactionDate } from '@/lib/dates'
import { checkSettings, type SettingsDraft } from '@/lib/report-settings'
import {
  checkProductLineName,
  checkProductLineRetire,
  checkReasonDraft,
  checkSetDraft,
  isLastActiveReason,
  type ReasonDraft,
  type ReasonList,
  type SetDraft,
} from '@/lib/settings'

type Result = { error: string | null }
type Supabase = Awaited<ReturnType<typeof createClient>>

// Refresh every page that shows sets, reasons, product lines or report lines
function refreshPages() {
  for (const path of ['/settings', '/warehouse', '/dashboard', '/transactions', '/reports']) {
    revalidatePath(path)
  }
}

// ---- Shared by sets, reasons and product lines -------------------------------

type OrderedTable = 'receiving_sets' | 'transaction_reasons' | 'product_lines'

// Save the order of a list. The ids are in the new order.
async function saveOrder(supabase: Supabase, table: OrderedTable, orderedIds: string[]): Promise<Result> {
  for (let i = 0; i < orderedIds.length; i++) {
    const { error } = await supabase.from(table).update({ sort_order: i + 1 }).eq('id', orderedIds[i])
    if (error) return { error: error.message }
  }
  refreshPages()
  return { error: null }
}

// The position after everything already in the table
async function nextSortOrder(supabase: Supabase, table: OrderedTable): Promise<number> {
  const { data, error } = await supabase
    .from(table)
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  return (data[0]?.sort_order ?? 0) + 1
}

// Retire or restore an entry. A restored one goes to the end of its list.
async function saveActive(
  supabase: Supabase, table: OrderedTable, id: string, isActive: boolean
): Promise<Result> {
  const changes = isActive
    ? { is_active: true, sort_order: await nextSortOrder(supabase, table) }
    : { is_active: false }

  // .select() returns the changed rows, so we can tell if nothing was changed
  const { data, error } = await supabase.from(table).update(changes).eq('id', id).select('id')
  if (error) return { error: error.message }
  if (data.length === 0) return { error: 'That entry no longer exists.' }
  refreshPages()
  return { error: null }
}


// =============================================================================
// RECEIVING SETS
// =============================================================================

// Add a set (setId = null) or change one. The set and its items are saved
// together by the database function from migration 011.
export async function saveReceivingSet(setId: string | null, draft: SetDraft): Promise<Result> {
  await requireActiveAdmin()
  const supabase = await createClient()

  const { data: sets, error: loadError } = await supabase.from('receiving_sets').select('id, name')
  if (loadError) return { error: loadError.message }

  const otherNames = sets.filter((s) => s.id !== setId).map((s) => s.name)
  const { set, error: draftError } = checkSetDraft(draft, otherNames)
  if (draftError !== null) return { error: draftError }

  const { error } = await supabase.rpc('save_receiving_set', {
    p_set_id: setId,
    p_name: set.name,
    p_split_method: set.splitMethod,
    p_default_price: set.defaultPrice,
    p_note: set.note,
    p_items: set.items.map((item) => ({
      item_id: item.itemId,
      quantity_per_set: item.quantityPerSet,
      is_remainder: item.isRemainder,
      fixed_unit_cost: item.fixedUnitCost,
    })),
  })

  if (error) return { error: error.message }
  refreshPages()
  return { error: null }
}

export async function reorderReceivingSets(orderedIds: string[]): Promise<Result> {
  await requireActiveAdmin()
  return saveOrder(await createClient(), 'receiving_sets', orderedIds)
}

export async function setReceivingSetActive(setId: string, isActive: boolean): Promise<Result> {
  await requireActiveAdmin()
  return saveActive(await createClient(), 'receiving_sets', setId, isActive)
}


// =============================================================================
// REASONS
// =============================================================================

// Add a reason (reasonId = null) or change one
export async function saveReason(
  reasonId: string | null,
  appliesTo: ReasonList,
  draft: ReasonDraft
): Promise<Result> {
  await requireActiveAdmin()
  const supabase = await createClient()

  const { data: reasons, error: loadError } = await supabase
    .from('transaction_reasons')
    .select('id, name')
    .eq('applies_to', appliesTo)
  if (loadError) return { error: loadError.message }

  const otherNames = reasons.filter((r) => r.id !== reasonId).map((r) => r.name)
  const draftError = checkReasonDraft(draft, otherNames)
  if (draftError) return { error: draftError }

  const values = {
    name: draft.name.trim(),
    name_es: draft.nameEs.trim(),
    report_line: draft.reportLine.trim(),
    // Only shipments can ask for the kit type
    needs_kit_type: appliesTo === 'shipment' && draft.needsKitType === true,
  }

  if (reasonId === null) {
    const { error } = await supabase.from('transaction_reasons').insert({
      ...values,
      applies_to: appliesTo,
      sort_order: await nextSortOrder(supabase, 'transaction_reasons'),
    })
    if (error) return { error: error.message }
  } else {
    const { data: changed, error } = await supabase
      .from('transaction_reasons')
      .update(values)
      .eq('id', reasonId)
      .eq('applies_to', appliesTo)
      .select('id')
    if (error) return { error: error.message }
    if (changed.length === 0) return { error: 'That reason no longer exists.' }
  }

  refreshPages()
  return { error: null }
}

export async function reorderReasons(orderedIds: string[]): Promise<Result> {
  await requireActiveAdmin()
  return saveOrder(await createClient(), 'transaction_reasons', orderedIds)
}

export async function setReasonActive(reasonId: string, isActive: boolean): Promise<Result> {
  await requireActiveAdmin()
  const supabase = await createClient()

  // The forms require a reason, so the last one in a list cannot be retired
  if (!isActive) {
    const { data: reasons, error } = await supabase
      .from('transaction_reasons')
      .select('id, applies_to, is_active')
    if (error) return { error: error.message }
    if (isLastActiveReason(reasons, reasonId)) {
      return { error: 'This is the last active reason in the list. The forms require one, so it cannot be retired.' }
    }
  }

  return saveActive(supabase, 'transaction_reasons', reasonId, isActive)
}


// =============================================================================
// PRODUCT LINES
// =============================================================================

// Add a product line (productLineId = null) or rename one
export async function saveProductLine(productLineId: string | null, name: string): Promise<Result> {
  await requireActiveAdmin()
  const supabase = await createClient()

  const { data: lines, error: loadError } = await supabase.from('product_lines').select('id, name')
  if (loadError) return { error: loadError.message }

  const otherNames = lines.filter((line) => line.id !== productLineId).map((line) => line.name)
  const nameError = checkProductLineName(name, otherNames)
  if (nameError) return { error: nameError }

  if (productLineId === null) {
    const { error } = await supabase.from('product_lines').insert({
      name: name.trim(),
      sort_order: await nextSortOrder(supabase, 'product_lines'),
    })
    if (error) return { error: error.message }
  } else {
    const { data: changed, error } = await supabase
      .from('product_lines')
      .update({ name: name.trim() })
      .eq('id', productLineId)
      .select('id')
    if (error) return { error: error.message }
    if (changed.length === 0) return { error: 'That product line no longer exists.' }
  }

  refreshPages()
  return { error: null }
}

export async function reorderProductLines(orderedIds: string[]): Promise<Result> {
  await requireActiveAdmin()
  return saveOrder(await createClient(), 'product_lines', orderedIds)
}

export async function setProductLineActive(productLineId: string, isActive: boolean): Promise<Result> {
  await requireActiveAdmin()
  const supabase = await createClient()

  // Every active item needs an active product line, so its items must move first
  if (!isActive) {
    const { count, error } = await supabase
      .from('items')
      .select('id', { count: 'exact', head: true })
      .eq('product_line_id', productLineId)
      .eq('is_active', true)
    // Without a certain count, do not retire it
    if (error || count === null) {
      return { error: 'The items of this product line could not be counted, so it was not retired. Try again.' }
    }
    const retireError = checkProductLineRetire(count)
    if (retireError) return { error: retireError }
  }

  return saveActive(supabase, 'product_lines', productLineId, isActive)
}


// =============================================================================
// REPORT LINES
// =============================================================================

// Save the report line names that were changed, for kit types and reasons
export async function saveReportLines(
  changes: { kind: 'kit' | 'reason'; id: string; reportLine: string }[]
): Promise<Result> {
  await requireActiveAdmin()
  const supabase = await createClient()

  // Check every name before saving anything
  if (changes.some((c) => !c.reportLine.trim())) {
    return { error: 'A report line name is empty. Nothing was saved.' }
  }

  for (const change of changes) {
    const { data, error } = await supabase
      .from(change.kind === 'kit' ? 'kit_types' : 'transaction_reasons')
      .update({ report_line: change.reportLine.trim() })
      .eq('id', change.id)
      .select('id')

    if (error || data.length === 0) {
      // Earlier names in the list may be saved already, so show the real state
      refreshPages()
      return { error: `Not every name could be saved: ${error?.message ?? 'an entry no longer exists.'} Check the table and try again.` }
    }
  }

  refreshPages()
  return { error: null }
}


// =============================================================================
// LOCKED PERIOD
// =============================================================================

// Set, change or clear the lock date (null = nothing locked). shownDate is the
// date the admin saw. If it is no longer current, the question they confirmed
// was wrong, so nothing is saved. The database records who changed it and when.
export async function savePeriodLock(newDate: string | null, shownDate: string | null): Promise<Result> {
  await requireActiveAdmin()

  if (newDate !== null) {
    // Must be a real date, and not after today (Eastern)
    const { error: dateError } = validateTransactionDate(newDate)
    if (dateError) return { error: dateError }
  }

  const supabase = await createClient()
  const update = supabase.from('period_lock').update({ locked_through: newDate }).eq('id', true)
  const { data: changed, error } = await (shownDate === null
    ? update.is('locked_through', null)
    : update.eq('locked_through', shownDate)
  ).select('id')

  if (error) return { error: error.message }
  refreshPages()
  if (changed.length === 0) {
    return { error: 'The lock date was changed by someone else, so nothing was saved. Check the current date and try again.' }
  }
  return { error: null }
}


// =============================================================================
// REPORT SETTINGS
// =============================================================================

// Save all report settings together. The table always has one row, and the
// database records who changed it and when.
export async function saveReportSettings(draft: SettingsDraft): Promise<Result> {
  await requireActiveAdmin()
  if (typeof draft !== 'object' || draft === null) return { error: 'The settings were not complete. Nothing was saved.' }
  const { settings, error: draftError } = checkSettings(draft)
  if (draftError !== null) return { error: draftError }

  const { start, startDate, decimals } = settings
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('report_settings')
    .update({
      fiscal_year_start_month: start.fiscal,
      reporting_start_date: startDate,
      default_period_type: start.type,
      default_compare: start.compare,
      default_count: start.count,
      dollar_decimals: decimals,
    })
    .eq('id', true)
    .select('id')

  if (error) return { error: error.message }
  if (data.length === 0) return { error: 'The report settings were not changed. Reload the page and try again.' }
  refreshPages()
  return { error: null }
}
