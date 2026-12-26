// -----------------------------------------------------------------------------
// Load Saved Reports (server only)
// -----------------------------------------------------------------------------
// Reads the saved reports that a user can open, and which one is their
// default. The database's own access rules decide which rows arrive here: the
// user's own reports and those that others share. This file only reads.
// -----------------------------------------------------------------------------

import { fetchAllRows, PAGE_SIZE } from '@/lib/fetch-all'
import { LIST_FAILED, type SavedReportList } from '@/lib/saved-reports'
import { createClient } from '@/lib/supabase/server'

type Row = {
  id: string
  name: string
  query: string
  is_relative: boolean
  saved_on: string
  is_shared: boolean
  created_by: string
  owner: { full_name: string | null; email: string } | null
}

// Codes for "this table does not exist"
const NO_TABLE = ['PGRST205', '42P01']
const NOT_INSTALLED =
  'Saved reports do not work yet, because migration 013_saved_reports.sql has not been run in Supabase. The reports themselves still work.'

// `userId` is the signed-in user, from requireReportUser()
export async function loadSavedReports(userId: string): Promise<
  { list: SavedReportList; error: null } | { list: null; error: string }
> {
  const supabase = await createClient()
  let code: string | undefined // of the last request that failed

  try {
    const [rows, defaults] = await Promise.all([
      fetchAllRows<Row>(async (afterId) => {
        let query = supabase
          .from('saved_reports')
          // The name of the link is needed, because the defaults also point to profiles
          .select('id, name, query, is_relative, saved_on, is_shared, created_by, owner:profiles!saved_reports_created_by_fkey(full_name, email)')
          .order('id')
          .limit(PAGE_SIZE)
        if (afterId) query = query.gt('id', afterId)
        const result = await query.returns<Row[]>()
        if (result.error) code = result.error.code
        return result
      }, (row) => row.id),
      supabase.from('saved_report_defaults').select('report_id').eq('user_id', userId).maybeSingle(),
    ])
    if (defaults.error) {
      code = defaults.error.code
      throw new Error(defaults.error.message)
    }

    const reports = rows.map((row) => ({
      id: row.id,
      name: row.name,
      query: row.query,
      isRelative: row.is_relative,
      savedOn: row.saved_on,
      isShared: row.is_shared,
      isOwn: row.created_by === userId,
      // An accounting user cannot read the profiles of others, so there is no name
      ownerName: row.owner?.full_name?.trim() || row.owner?.email || 'Another user',
    }))
    // The user's own reports first, each part by name
    reports.sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
    return { list: { reports, defaultId: defaults.data?.report_id ?? null }, error: null }
  } catch (error) {
    console.error('Reports: could not load the saved reports', error)
    return { list: null, error: code !== undefined && NO_TABLE.includes(code) ? NOT_INSTALLED : LIST_FAILED }
  }
}
