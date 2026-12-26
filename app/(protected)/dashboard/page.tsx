// -----------------------------------------------------------------------------
// Admin Dashboard Page
// -----------------------------------------------------------------------------
// This is a SERVER component — it runs on the server, fetches all the data
// from the database, and passes it down to the client-side tab components.
//
// The admin dashboard has these sections:
//   1. Kit Fulfillment Calculator (default view)
//   2. BOM Manager
//   3. Item Manager
//   4. Costs
//   5. Inventory Overview
//   6. Alert Settings
// -----------------------------------------------------------------------------

import { requireAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { loadCurrentCosts } from '@/lib/cost-data'
import { removeCostText } from '@/lib/item-description'
import DashboardTabs from '@/components/dashboard/dashboard-tabs'

export const metadata = {
  title: 'Dashboard — DL Inventory',
}

export default async function DashboardPage() {
  // Verify the user is an admin (redirects to /warehouse if not)
  await requireAdmin()

  // Create a Supabase client for server-side data fetching
  const supabase = await createClient()

  // -------------------------------------------------------------------------
  // Fetch all data needed by every dashboard tab in parallel.
  // Using Promise.all runs all queries simultaneously for faster page loads.
  // -------------------------------------------------------------------------
  const [
    kitTypesResult,
    bomItemsResult,
    inventoryResult,
    allItemsResult,
    alertSettingsResult,
    adjustmentReasonsResult,
    productLinesResult,
  ] = await Promise.all([

    // 1. All kit types (active and inactive — BOM Manager needs inactive ones too)
    //    Ordered by sort_order first (for drag-and-drop positioning), then name as tiebreaker
    supabase
      .from('kit_types')
      .select('id, name, description, is_active, sort_order')
      .order('sort_order')
      .order('name'),

    // 2. All BOM items, joined with their item details
    //    This tells us: for each kit, which items are needed and how many
    supabase
      .from('bom_items')
      .select('id, kit_type_id, item_id, quantity_required, items(sku, name, description, unit_of_measure)'),

    // 3. Current inventory from the view (calculates live stock levels)
    //    This is a database VIEW that sums all transactions per item
    supabase
      .from('current_inventory')
      .select('item_id, sku, name, description, unit_of_measure, reorder_point, is_active, quantity_on_hand, is_low_stock'),

    // 4. All items (for Item Manager — includes inactive items)
    supabase
      .from('items')
      .select('id, sku, name, description, unit_of_measure, reorder_point, is_active, exclude_from_value, product_line_id')
      .order('sku'),

    // 5. Alert settings for all items
    supabase
      .from('alert_settings')
      .select('id, item_id, alert_enabled, override_threshold'),

    // 6. Active adjustment reasons — for the adjust window in Inventory Overview
    supabase
      .from('transaction_reasons')
      .select('id, name, name_es, needs_kit_type')
      .eq('applies_to', 'adjustment')
      .eq('is_active', true)
      .order('sort_order'),

    // 7. Product lines for Item Manager, also retired ones
    supabase
      .from('product_lines')
      .select('id, name, is_active')
      .order('sort_order')
      .order('name'),
  ])

  // An empty list by mistake would make every item look like it has no product
  // line, so show the error page instead
  if (productLinesResult.error) throw new Error(productLinesResult.error.message)

  // Use empty arrays as fallback if any query fails (prevents crashes)
  const kitTypes     = kitTypesResult.data     ?? []
  // Descriptions may still hold old "Unit cost" text. Take it out here so it is
  // never sent to the browser.
  const bomItems     = ((bomItemsResult.data ?? []) as unknown as Parameters<typeof DashboardTabs>[0]['bomItems'])
    .map((bom) => ({
      ...bom,
      items: bom.items && { ...bom.items, description: removeCostText(bom.items.description) },
    }))
  const inventory    = (inventoryResult.data ?? [])
    .map((row) => ({ ...row, description: removeCostText(row.description) }))
  const allItems     = (allItemsResult.data ?? [])
    .map((item) => ({ ...item, description: removeCostText(item.description) }))
  const alertSettings = alertSettingsResult.data ?? []
  const adjustmentReasons = adjustmentReasonsResult.data ?? []
  const productLines = productLinesResult.data ?? []

  // Today's unit cost for every item, from the shared cost calculation
  const currentCosts = await loadCurrentCosts(allItems.map((item) => item.id))

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <div className="space-y-6">

      {/* Page heading */}
      <div>
        <h2 className="text-2xl font-bold text-slate-800">Admin Dashboard</h2>
        <p className="text-slate-500 mt-1">
          Manage inventory, kits, and alerts.
        </p>
      </div>

      {/* Tab layout — client component handles tab switching and all interactivity.
          We cast through 'unknown' because TypeScript can't fully infer the shape
          of Supabase joined queries — the database schema guarantees correctness. */}
      <DashboardTabs
        kitTypes={kitTypes as unknown as Parameters<typeof DashboardTabs>[0]['kitTypes']}
        bomItems={bomItems}
        inventory={inventory as unknown as Parameters<typeof DashboardTabs>[0]['inventory']}
        allItems={allItems as unknown as Parameters<typeof DashboardTabs>[0]['allItems']}
        alertSettings={alertSettings as unknown as Parameters<typeof DashboardTabs>[0]['alertSettings']}
        currentCosts={currentCosts}
        adjustmentReasons={adjustmentReasons}
        productLines={productLines}
      />

    </div>
  )
}
