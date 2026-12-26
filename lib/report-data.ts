// -----------------------------------------------------------------------------
// Load Report Data (server only)
// -----------------------------------------------------------------------------
// Reads everything the calculation in lib/reports.ts needs. Active admins only:
// the role is checked here, and the database's own access rules refuse cost
// rows to anyone else. This file only reads.
// -----------------------------------------------------------------------------

import { requireActiveAdmin } from '@/lib/auth'
import type { CostChange, ReceiptCost } from '@/lib/costs'
import { fetchAllRows, PAGE_SIZE } from '@/lib/fetch-all'
import type { ReportItem, ReportLineSource, ReportTransaction } from '@/lib/reports'
import { createClient } from '@/lib/supabase/server'

export type ReportItemInfo = ReportItem & { sku: string; name: string; is_active: boolean }

export type ReportData = {
  items: ReportItemInfo[]
  transactions: ReportTransaction[]
  costChanges: CostChange[]
  receiptCosts: ReceiptCost[]
  reasons: ReportLineSource[]
  kitTypes: ReportLineSource[]
}

// Load every item, transaction, cost, reason and kit type, including inactive
// and retired ones, because old movements may still use them.
// Returns null if anything fails. Numbers built from part of the data would look
// right and be wrong, so the page must then show no numbers at all.
export async function loadReportData(): Promise<ReportData | null> {
  // Outside the "try", so that sending someone away is not taken for a failure
  await requireActiveAdmin()
  const supabase = await createClient()

  // Every row of a table whose rows have an id
  function loadTable<T extends { id: string }>(table: string, columns: string): Promise<T[]> {
    return fetchAllRows<T>((afterId) => {
      let query = supabase.from(table).select(columns).order('id').limit(PAGE_SIZE)
      if (afterId) query = query.gt('id', afterId)
      return query.returns<T[]>()
    }, (row) => row.id)
  }

  try {
    const [items, transactions, costChanges, receiptCosts, reasons, kitTypes] = await Promise.all([
      loadTable<ReportItemInfo>('items', 'id, sku, name, is_active, exclude_from_value'),
      loadTable<ReportTransaction>(
        'inventory_transactions',
        'id, item_id, quantity, transaction_date, created_at, transaction_type, kit_type_id, reason_id'
      ),
      loadTable<CostChange>('item_cost_changes', 'id, item_id, effective_date, unit_cost, created_at'),
      // Prices paid have no id of their own, only that of their transaction
      fetchAllRows<ReceiptCost>((afterId) => {
        let query = supabase
          .from('receipt_costs')
          .select('transaction_id, unit_cost')
          .order('transaction_id')
          .limit(PAGE_SIZE)
        if (afterId) query = query.gt('transaction_id', afterId)
        return query
      }, (row) => row.transaction_id),
      loadTable<ReportLineSource>('transaction_reasons', 'id, report_line'),
      loadTable<ReportLineSource>('kit_types', 'id, report_line'),
    ])
    return { items, transactions, costChanges, receiptCosts, reasons, kitTypes }
  } catch (error) {
    console.error('Reports: could not load the data', error)
    return null
  }
}
