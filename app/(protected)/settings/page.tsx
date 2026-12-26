// -----------------------------------------------------------------------------
// Settings Page
// -----------------------------------------------------------------------------
// Lets admins manage receiving sets, shipment and adjustment reasons, product
// lines, report line names, the locked period and the report settings. Text on this page is in English only.
// -----------------------------------------------------------------------------

import { requireActiveAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { loadCurrentCosts } from '@/lib/cost-data'
import ReceivingSetsSection, { type SettingsSet } from '@/components/settings/receiving-sets-section'
import ReasonsSection from '@/components/settings/reasons-section'
import ProductLinesSection from '@/components/settings/product-lines-section'
import ReportLinesSection, { type ReportLineRow } from '@/components/settings/report-lines-section'
import PeriodLockSection, { type LockChange } from '@/components/settings/period-lock-section'
import ReportSettingsSection from '@/components/settings/report-settings-section'
import { loadReportSettings } from '@/lib/report-settings-data'
import { REPORT_LINE_LIST_ID } from '@/components/settings/settings-ui'

export const metadata = {
  title: 'Settings — DL Inventory',
}

export default async function SettingsPage() {
  // Only active admins can view this page
  await requireActiveAdmin()

  const supabase = await createClient()

  // Fetch everything the sections need, all at once
  const [
    setsResult, itemsResult, reasonsResult, productLinesResult, kitTypesResult, lockResult, lockLogResult, reportSettings,
  ] = await Promise.all([

    // Receiving sets with their items, also retired ones
    supabase
      .from('receiving_sets')
      .select(`id, name, split_method, default_price, note, is_active,
        receiving_set_items(item_id, quantity_per_set, is_remainder, fixed_unit_cost)`)
      .order('sort_order')
      .order('name')
      .order('sort_order', { referencedTable: 'receiving_set_items' }),

    // All items — inactive ones may still be in a set
    supabase.from('items').select('id, sku, name, is_active, product_line_id').order('sku'),

    // Shipment and adjustment reasons, also retired ones
    supabase
      .from('transaction_reasons')
      .select('id, applies_to, name, name_es, report_line, needs_kit_type, is_active')
      .order('sort_order')
      .order('name'),

    // Product lines, also retired ones
    supabase
      .from('product_lines')
      .select('id, name, is_active')
      .order('sort_order')
      .order('name'),

    supabase
      .from('kit_types')
      .select('id, name, report_line, is_active')
      .order('sort_order')
      .order('name'),

    // The lock date (always one row) and its history
    supabase.from('period_lock').select('locked_through').single(),
    supabase
      .from('period_lock_log')
      .select('id, old_date, new_date, changed_at, profiles(full_name, email)')
      .order('changed_at', { ascending: false }),

    // If this fails, only its own section says so
    loadReportSettings(),
  ])

  // Stop if anything failed to load. Showing "Nothing is locked" or an empty
  // list by mistake would be worse than showing the error page.
  const loadError = setsResult.error ?? itemsResult.error ?? reasonsResult.error
    ?? productLinesResult.error ?? kitTypesResult.error ?? lockResult.error ?? lockLogResult.error
  if (loadError) throw new Error(loadError.message)

  const items = itemsResult.data ?? []
  const reasons = reasonsResult.data ?? []

  // Today's unit cost for every item, from the shared cost calculation
  const costs = await loadCurrentCosts(items.map((i) => i.id))
  const setItems = items.map((i) => ({ ...i, currentCost: costs[i.id].unitCost }))

  // Each product line with the number of active items that use it
  const productLines = (productLinesResult.data ?? []).map((line) => ({
    ...line,
    activeItems: items.filter((i) => i.is_active && i.product_line_id === line.id).length,
  }))

  // One list of everything that has a report line
  const reportLineRows: ReportLineRow[] = [
    ...(kitTypesResult.data ?? []).map((k) => ({ ...k, kind: 'kit' as const, type: 'Kit type' })),
    ...reasons.map((r) => ({
      id: r.id, name: r.name, report_line: r.report_line, is_active: r.is_active,
      kind: 'reason' as const,
      type: r.applies_to === 'shipment' ? 'Shipment reason' : 'Adjustment reason',
    })),
  ]
  const reportLineNames = Array.from(new Set(reportLineRows.map((r) => r.report_line))).sort()

  return (
    <div className="space-y-6">

      {/* Page heading */}
      <div>
        <h2 className="text-2xl font-bold text-slate-800">Settings</h2>
        <p className="text-slate-500 mt-1">
          Manage receiving sets, reasons, product lines, report line names, the locked period and the report settings.
        </p>
      </div>

      {/* Report line names already in use, suggested in every report line box */}
      <datalist id={REPORT_LINE_LIST_ID}>
        {reportLineNames.map((name) => <option key={name} value={name} />)}
      </datalist>

      <ReceivingSetsSection
        sets={(setsResult.data ?? []) as unknown as SettingsSet[]}
        items={setItems}
      />
      <ReasonsSection reasons={reasons} />
      <ProductLinesSection productLines={productLines} />
      <ReportLinesSection rows={reportLineRows} />
      <PeriodLockSection
        lockedThrough={lockResult.data?.locked_through ?? null}
        history={(lockLogResult.data ?? []) as unknown as LockChange[]}
      />
      <ReportSettingsSection settings={reportSettings.settings} loadError={reportSettings.error} />

    </div>
  )
}
