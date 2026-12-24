// -----------------------------------------------------------------------------
// Load Receiving Sets (server only)
// -----------------------------------------------------------------------------
// Reads the active sets, their items and each item's cost today. Admins only:
// the role is checked here, and the database's own access rules refuse sets and
// cost rows to anyone else.
// -----------------------------------------------------------------------------

import { requireAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { loadCurrentCosts } from '@/lib/cost-data'
import type { ReceivingSet, SplitMethod } from '@/lib/receiving-sets'

// A set as it comes from the database
type SetRow = {
  id: string
  name: string
  split_method: SplitMethod
  default_price: number | null
  receiving_set_items: {
    item_id: string
    quantity_per_set: number
    is_remainder: boolean
    fixed_unit_cost: number | null
    items: { sku: string; name: string }
  }[]
}

// All active sets in order, or only the one with this id.
// Throws if anything fails to load, so a cost is never shown as missing by mistake.
export async function loadReceivingSets(setId?: string): Promise<ReceivingSet[]> {
  await requireAdmin()
  const supabase = await createClient()

  let query = supabase
    .from('receiving_sets')
    .select(`id, name, split_method, default_price,
      receiving_set_items(item_id, quantity_per_set, is_remainder, fixed_unit_cost, items(sku, name))`)
    .eq('is_active', true)
    .order('sort_order')
    .order('name')
    .order('sort_order', { referencedTable: 'receiving_set_items' })
  if (setId !== undefined) query = query.eq('id', setId)

  const { data, error } = await query
  if (error) throw new Error(error.message)

  const sets = data as unknown as SetRow[]
  if (sets.length === 0) return []

  // Each item once, even if it is in several sets
  const itemIds = Array.from(
    new Set(sets.flatMap((s) => s.receiving_set_items.map((i) => i.item_id)))
  )
  const costs = await loadCurrentCosts(itemIds)

  return sets.map((s) => ({
    id: s.id,
    name: s.name,
    splitMethod: s.split_method,
    defaultPrice: s.default_price,
    items: s.receiving_set_items.map((i) => ({
      itemId: i.item_id,
      sku: i.items.sku,
      name: i.items.name,
      quantityPerSet: i.quantity_per_set,
      isRemainder: i.is_remainder,
      fixedUnitCost: i.fixed_unit_cost,
      currentCost: costs[i.item_id].unitCost,
    })),
  }))
}
