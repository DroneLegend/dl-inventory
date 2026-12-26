// -----------------------------------------------------------------------------
// Load Report Settings (server only)
// -----------------------------------------------------------------------------
// Reads the one row of report_settings. If that fails, the reports still work
// with the first values, and `error` says so. This file only reads.
// -----------------------------------------------------------------------------

import { checkSettings, FIRST_SETTINGS, type ReportSettings } from '@/lib/report-settings'
import { createClient } from '@/lib/supabase/server'

// Codes for "this table does not exist"
const NO_TABLE = ['PGRST205', '42P01']

export async function loadReportSettings(): Promise<{ settings: ReportSettings; error: string | null }> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('report_settings')
    .select('fiscal_year_start_month, reporting_start_date, default_period_type, default_compare, default_count, dollar_decimals')
    .maybeSingle()

  if (error || !data) {
    console.error('Reports: could not load the report settings', error)
    const isMissing = error !== null && NO_TABLE.includes(error.code)
    return {
      settings: FIRST_SETTINGS,
      error: isMissing
        ? 'The report settings do not work yet, because migration 014_report_settings.sql has not been run in Supabase. Reports use the standard settings.'
        : 'The report settings could not be loaded. Reports use the standard settings.',
    }
  }

  const checked = checkSettings({
    fiscal: String(data.fiscal_year_start_month),
    startDate: data.reporting_start_date ?? '',
    type: data.default_period_type,
    compare: data.default_compare,
    count: String(data.default_count),
    decimals: String(data.dollar_decimals),
  })
  if (checked.error !== null) {
    return { settings: FIRST_SETTINGS, error: `The report settings are not valid, so reports use the standard settings. ${checked.error}` }
  }
  return { settings: checked.settings, error: null }
}
