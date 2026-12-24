'use server'

// -----------------------------------------------------------------------------
// Cost Server Actions
// -----------------------------------------------------------------------------
// Everything that reads or changes item cost entries. Admins only: each action
// checks the role here, and the database refuses anyone else as well.
//
// Corrections and removals are recorded in cost_change_log automatically by the
// database, so nothing here writes to that table.
// -----------------------------------------------------------------------------

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/auth'
import { validateCalendarDate } from '@/lib/dates'
import { COST_INPUT_MESSAGES, parseCostInput } from '@/lib/costs'

// Turn typed notes into what we store (empty = no note)
function cleanNote(note: unknown): string | null {
  return typeof note === 'string' && note.trim() ? note.trim() : null
}

// ---- Add new cost entries ----------------------------------------------------

// Save a new cost for one or more items, all with the same date and note.
// Used by Item Manager (one item) and the Costs tab (many items).
// It is a single insert, so either every cost is saved or none are.
export async function saveItemCosts(data: {
  entries: { itemId: string; unitCost: string }[]
  effectiveDate: string
  note: string
}): Promise<{ error: string | null }> {
  const profile = await requireAdmin()

  // The effective date may be in the past or the future
  const { date, error: dateError } = validateCalendarDate(data.effectiveDate)
  if (dateError) return { error: dateError }

  if (!Array.isArray(data.entries) || data.entries.length === 0) {
    return { error: 'No costs were changed.' }
  }

  const rows = []
  for (const entry of data.entries) {
    const { cost, error: costError } = parseCostInput(entry.unitCost)
    if (costError) return { error: COST_INPUT_MESSAGES[costError] }
    rows.push({
      item_id: entry.itemId,
      effective_date: date,
      unit_cost: cost,
      note: cleanNote(data.note),
      created_by: profile.id,
    })
  }

  const supabase = await createClient()
  const { error } = await supabase.from('item_cost_changes').insert(rows)

  if (error) return { error: error.message }
  revalidatePath('/dashboard')
  return { error: null }
}

// ---- Correct or remove an entry ----------------------------------------------

export async function correctCostEntry(
  entryId: string,
  data: { unitCost: string; effectiveDate: string; note: string }
): Promise<{ error: string | null }> {
  await requireAdmin()

  const { date, error: dateError } = validateCalendarDate(data.effectiveDate)
  if (dateError) return { error: dateError }
  const { cost, error: costError } = parseCostInput(data.unitCost)
  if (costError) return { error: COST_INPUT_MESSAGES[costError] }

  // .select() returns the changed rows, so we can tell if nothing was changed
  const supabase = await createClient()
  const { data: changed, error } = await supabase
    .from('item_cost_changes')
    .update({ unit_cost: cost, effective_date: date, note: cleanNote(data.note) })
    .eq('id', entryId)
    .select('id')

  if (error) return { error: error.message }
  if (changed.length === 0) return { error: 'That cost entry no longer exists.' }
  revalidatePath('/dashboard')
  return { error: null }
}

export async function removeCostEntry(entryId: string): Promise<{ error: string | null }> {
  await requireAdmin()

  const supabase = await createClient()
  const { data: removed, error } = await supabase
    .from('item_cost_changes')
    .delete()
    .eq('id', entryId)
    .select('id')

  if (error) return { error: error.message }
  if (removed.length === 0) return { error: 'That cost entry no longer exists.' }
  revalidatePath('/dashboard')
  return { error: null }
}

// ---- Cost history ------------------------------------------------------------

type Person = { full_name: string | null; email: string } | null

// The parts of a cost entry kept in the change log
export type LoggedCost = {
  effective_date: string
  unit_cost: number
  note: string | null
}

export type CostHistory = {
  entries: (LoggedCost & { id: string; created_at: string; profiles: Person })[]
  changes: {
    id: string
    action: 'corrected' | 'removed'
    old_values: LoggedCost
    new_values: LoggedCost | null // null when the entry was removed
    changed_at: string
    profiles: Person
  }[]
}

// Load one item's cost entries, plus every correction and removal
export async function getCostHistory(
  itemId: string
): Promise<{ data: CostHistory; error: null } | { data: null; error: string }> {
  await requireAdmin()
  const supabase = await createClient()

  const [entries, changes] = await Promise.all([
    supabase
      .from('item_cost_changes')
      .select('id, effective_date, unit_cost, note, created_at, profiles(full_name, email)')
      .eq('item_id', itemId)
      .order('effective_date', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('cost_change_log')
      .select('id, action, old_values, new_values, changed_at, profiles(full_name, email)')
      .eq('item_id', itemId)
      .eq('table_name', 'item_cost_changes')
      .order('changed_at', { ascending: false }),
  ])

  const error = entries.error ?? changes.error
  if (error) return { data: null, error: error.message }

  // Supabase types a joined profile as a list, but it is always one or none
  return {
    data: { entries: entries.data, changes: changes.data } as unknown as CostHistory,
    error: null,
  }
}
