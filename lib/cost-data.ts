// -----------------------------------------------------------------------------
// Load Current Costs (server only)
// -----------------------------------------------------------------------------
// Reads transactions and costs from the database and hands them to the shared
// calculation in lib/costs.ts. Admins only: the role is checked here, and the
// database's own access rules refuse cost rows to anyone else.
// -----------------------------------------------------------------------------

import { requireAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { todayInEastern } from '@/lib/dates'
import { fetchAllRows, PAGE_SIZE } from '@/lib/fetch-all'
import {
  calculateAllItemCosts,
  type CostChange,
  type CostTransaction,
  type ReceiptCost,
} from '@/lib/costs'

// What the dashboard needs to know about one item's cost today
export type CurrentCost = {
  unitCost: number | null // null = "No cost"
  isNegative: boolean     // stock is below zero
}

// Current cost of each item, keyed by item id.
// Throws if anything fails to load. Showing "No cost" or a wrong average
// because of a failed request would be worse than showing an error page.
export async function loadCurrentCosts(
  itemIds: string[]
): Promise<Record<string, CurrentCost>> {
  await requireAdmin()
  const supabase = await createClient()

  const [transactions, costChanges, receiptCosts] = await Promise.all([
    fetchAllRows<CostTransaction>((afterId) => {
      let query = supabase
        .from('inventory_transactions')
        .select('id, item_id, quantity, transaction_date, created_at')
        .order('id')
        .limit(PAGE_SIZE)
      if (afterId) query = query.gt('id', afterId)
      return query
    }, (row) => row.id),

    fetchAllRows<CostChange>((afterId) => {
      let query = supabase
        .from('item_cost_changes')
        .select('id, item_id, effective_date, unit_cost, created_at')
        .order('id')
        .limit(PAGE_SIZE)
      if (afterId) query = query.gt('id', afterId)
      return query
    }, (row) => row.id),

    fetchAllRows<ReceiptCost>((afterId) => {
      let query = supabase
        .from('receipt_costs')
        .select('transaction_id, unit_cost')
        .order('transaction_id')
        .limit(PAGE_SIZE)
      if (afterId) query = query.gt('transaction_id', afterId)
      return query
    }, (row) => row.transaction_id),
  ])

  const results = calculateAllItemCosts({
    itemIds, transactions, costChanges, receiptCosts,
    asOf: todayInEastern(),
  })

  const current: Record<string, CurrentCost> = {}
  for (const itemId of itemIds) {
    const { unitCost, isNegative } = results[itemId]
    current[itemId] = { unitCost, isNegative }
  }
  return current
}
