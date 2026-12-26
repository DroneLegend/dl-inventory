// -----------------------------------------------------------------------------
// Load Report Data (server only)
// -----------------------------------------------------------------------------
// Reads everything the calculation in lib/reports.ts needs. Active admins and
// accounting users only: the role is checked here, and the database's own access
// rules refuse cost rows to anyone else. This file only reads.
// -----------------------------------------------------------------------------

import { requireReportUser } from '@/lib/auth'
import type { CostChange, ReceiptCost } from '@/lib/costs'
import { fetchAllRows, PAGE_SIZE } from '@/lib/fetch-all'
import { parseDescription } from '@/lib/item-description'
import type { FilterItem } from '@/lib/report-filters'
import type { ReportItem, ReportLineSource, ReportTransaction } from '@/lib/reports'
import { createClient } from '@/lib/supabase/server'

// `source` comes from the description. The rest of the description, such as notes,
// is dropped here, so it can never reach the browser.
export type ReportItemInfo = ReportItem & FilterItem
type ItemRow = Omit<ReportItemInfo, 'source'> & { description: string | null }

type Named = { id: string; name: string; is_active: boolean; sort_order: number }

export type ReportData = {
  items: ReportItemInfo[]
  transactions: ReportTransaction[]
  costChanges: CostChange[]
  receiptCosts: ReceiptCost[]
  reasons: ReportLineSource[]
  // Both in the order of their own pages
  kitTypes: (ReportLineSource & Named)[]
  productLines: Named[]
  // Which items are in the parts list of which kit type
  bomItems: { id: string; item_id: string; kit_type_id: string }[]
}

// By position, then by name
const inOrder = <T extends Named>(rows: T[]) =>
  rows.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))

// Load every item, transaction, cost, reason, kit type, parts list and product
// line, including inactive and retired ones, because old movements and items may
// still use them.
// Returns null if anything fails. Numbers built from part of the data would look
// right and be wrong, so the page must then show no numbers at all.
export async function loadReportData(): Promise<ReportData | null> {
  // Outside the "try", so that sending someone away is not taken for a failure
  await requireReportUser()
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
    const [items, transactions, costChanges, receiptCosts, reasons, kitTypes, productLines, bomItems] = await Promise.all([
      loadTable<ItemRow>('items', 'id, sku, name, is_active, exclude_from_value, product_line_id, description'),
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
      loadTable<ReportData['kitTypes'][number]>('kit_types', 'id, report_line, name, is_active, sort_order'),
      loadTable<Named>('product_lines', 'id, name, is_active, sort_order'),
      loadTable<ReportData['bomItems'][number]>('bom_items', 'id, item_id, kit_type_id'),
    ])
    return {
      items: items.map(({ description, ...item }) => ({ ...item, source: parseDescription(description).source })),
      transactions, costChanges, receiptCosts, reasons,
      kitTypes: inOrder(kitTypes),
      productLines: inOrder(productLines),
      bomItems,
    }
  } catch (error) {
    console.error('Reports: could not load the data', error)
    return null
  }
}
