'use server'

// -----------------------------------------------------------------------------
// Saved Report Actions
// -----------------------------------------------------------------------------
// Everything that can be changed about saved reports. Active admins
// and accounting users only: each action checks this here, and the database
// refuses anyone else as well.
//
// Nothing from the browser is trusted. The owner is always the signed-in user,
// and the choices of a report are read and written again before they are saved.
// -----------------------------------------------------------------------------

import { revalidatePath } from 'next/cache'
import { requireReportUser } from '@/lib/auth'
import { isFutureInEastern, todayInEastern, validateCalendarDate } from '@/lib/dates'
import { checkQuery, checkReportName, copyName, hrefForToday, NOT_AVAILABLE } from '@/lib/saved-reports'
import { createClient } from '@/lib/supabase/server'

type Result = { error: string | null }
type Supabase = Awaited<ReturnType<typeof createClient>>

export type NewReport = {
  name: string
  query: string // the choices, as in the page address, without "?"
  runOn: string // the Eastern date on which the report on the screen was run
  isRelative: boolean
  isShared: boolean
  isDefault: boolean
}

const NOT_YOURS = 'This saved report no longer exists, or it is not yours.'
const BAD_REQUEST = 'The request was not complete. Reload the page and try again.'

// ---- Checks ------------------------------------------------------------------

const isId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)

// Turn an error of the database into words. 23505: the name already exists.
// That can still happen after our own check, when two pages save at once.
const explain = (error: { code: string; message: string }) =>
  error.code === '23505' ? 'You already have a saved report with that name.' : error.message

// The names of the user's own reports, without that of `exceptId`
async function loadOwnNames(supabase: Supabase, userId: string, exceptId: string | null) {
  const { data, error } = await supabase.from('saved_reports').select('id, name').eq('created_by', userId)
  if (error) return { names: null, error: error.message }
  return { names: data.filter(({ id }) => id !== exceptId).map(({ name }) => name as string), error: null }
}

// The choices and the date they belong to. The date matters when a page stays
// open past midnight: its "this month" is the month in which it was run.
function readReport(query: unknown, runOn: unknown) {
  const { date } = validateCalendarDate(runOn)
  if (typeof query !== 'string' || date === null || isFutureInEastern(date)) return { error: BAD_REQUEST }
  const checked = checkQuery(query, date)
  if (checked.errors !== null) return { error: checked.errors.join(' ') }
  return { error: null, query: checked.query, canMove: checked.canMove, savedOn: date }
}

// Change one of the user's own reports. .select() returns the changed rows, so
// we can tell if nothing was changed.
async function changeOwnReport(
  id: string, changes: { name: string } | { is_shared: boolean } | { query: string; is_relative: boolean; saved_on: string }
): Promise<Result> {
  const profile = await requireReportUser()
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('saved_reports').update(changes).eq('id', id).eq('created_by', profile.id).select('id')
  if (error) return { error: explain(error) }
  if (data.length === 0) return { error: NOT_YOURS }
  revalidatePath('/reports')
  return { error: null }
}

async function saveDefault(supabase: Supabase, userId: string, reportId: string): Promise<Result> {
  // Each user has one row, so this adds it or replaces the report in it
  const { data, error } = await supabase
    .from('saved_report_defaults')
    .upsert({ user_id: userId, report_id: reportId }, { onConflict: 'user_id' })
    .select('user_id')
  if (error) return { error: error.message }
  return { error: data.length === 0 ? 'The default report was not changed.' : null }
}

// ---- Save, update and copy ---------------------------------------------------

// `href` opens the new report. It is also there when only setting the default failed.
export async function saveReport(input: NewReport): Promise<Result & { href: string | null }> {
  const profile = await requireReportUser()
  const refuse = (error: string) => ({ error, href: null })
  if (typeof input?.name !== 'string') return refuse(BAD_REQUEST)
  if ([input.isRelative, input.isShared, input.isDefault].some((value) => typeof value !== 'boolean')) {
    return refuse(BAD_REQUEST)
  }

  const report = readReport(input.query, input.runOn)
  if (report.error !== null) return refuse(report.error)

  const supabase = await createClient()
  const { names, error: loadError } = await loadOwnNames(supabase, profile.id, null)
  if (loadError !== null) return refuse(loadError)
  const nameError = checkReportName(input.name, names)
  if (nameError !== null) return refuse(nameError)

  const isRelative = input.isRelative && report.canMove
  const { data, error } = await supabase
    .from('saved_reports')
    .insert({
      name: input.name.trim(),
      query: report.query,
      is_relative: isRelative,
      saved_on: report.savedOn,
      is_shared: input.isShared,
      created_by: profile.id,
    })
    .select('id')
  if (error) return refuse(explain(error))
  if (data.length === 0) return refuse('The report was not saved.')

  const id: string = data[0].id
  const result = input.isDefault ? await saveDefault(supabase, profile.id, id) : { error: null }
  revalidatePath('/reports')
  return {
    href: hrefForToday({ id, query: report.query, isRelative, savedOn: report.savedOn }, todayInEastern()).href,
    error: result.error && `The report was saved, but it could not be set as your default: ${result.error}`,
  }
}

// Replace the choices of a report. Its name and sharing stay, and a report with
// fixed periods keeps fixed periods.
export async function updateReport(id: string, query: string, runOn: string): Promise<Result> {
  const profile = await requireReportUser()
  if (!isId(id)) return { error: NOT_YOURS }
  const report = readReport(query, runOn)
  if (report.error !== null) return { error: report.error }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('saved_reports').select('is_relative').eq('id', id).eq('created_by', profile.id).maybeSingle()
  if (error) return { error: error.message }
  if (!data) return { error: NOT_YOURS }

  return changeOwnReport(id, {
    query: report.query, is_relative: data.is_relative && report.canMove, saved_on: report.savedOn,
  })
}

// Copy an own or shared report. The copy is private and belongs to the user.
export async function copyReport(id: string): Promise<Result & { name: string | null }> {
  const profile = await requireReportUser()
  const refuse = (error: string) => ({ error, name: null })
  if (!isId(id)) return refuse(NOT_AVAILABLE)

  const supabase = await createClient()
  const { data: original, error: loadError } = await supabase
    .from('saved_reports').select('name, query, is_relative, saved_on').eq('id', id).maybeSingle()
  if (loadError) return refuse(loadError.message)
  if (!original) return refuse(NOT_AVAILABLE)
  const { names, error: namesError } = await loadOwnNames(supabase, profile.id, null)
  if (namesError !== null) return refuse(namesError)

  // The date goes along, because the periods in the copy were chosen on that day
  const report = readReport(original.query, original.saved_on)
  if (report.error !== null) return refuse(`This report can no longer be copied. ${report.error}`)

  const name = copyName(original.name, names)
  const { data, error } = await supabase
    .from('saved_reports')
    .insert({
      name,
      query: report.query,
      is_relative: original.is_relative && report.canMove,
      saved_on: report.savedOn,
      is_shared: false,
      created_by: profile.id,
    })
    .select('id')
  if (error) return refuse(explain(error))
  if (data.length === 0) return refuse('The report was not copied.')
  revalidatePath('/reports')
  return { error: null, name }
}

// ---- Rename, share and delete ------------------------------------------------

export async function renameReport(id: string, name: string): Promise<Result> {
  const profile = await requireReportUser()
  if (!isId(id)) return { error: NOT_YOURS }
  if (typeof name !== 'string') return { error: BAD_REQUEST }

  const { names, error } = await loadOwnNames(await createClient(), profile.id, id)
  if (error !== null) return { error }
  const nameError = checkReportName(name, names)
  if (nameError !== null) return { error: nameError }
  return changeOwnReport(id, { name: name.trim() })
}

export async function setReportShared(id: string, isShared: boolean): Promise<Result> {
  await requireReportUser()
  if (!isId(id)) return { error: NOT_YOURS }
  if (typeof isShared !== 'boolean') return { error: BAD_REQUEST }
  return changeOwnReport(id, { is_shared: isShared })
}

export async function deleteReport(id: string): Promise<Result> {
  const profile = await requireReportUser()
  if (!isId(id)) return { error: NOT_YOURS }
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('saved_reports').delete().eq('id', id).eq('created_by', profile.id).select('id')
  if (error) return { error: error.message }
  if (data.length === 0) return { error: NOT_YOURS }
  revalidatePath('/reports')
  return { error: null }
}

// ---- Default -----------------------------------------------------------------

export async function setDefaultReport(id: string): Promise<Result> {
  const profile = await requireReportUser()
  if (!isId(id)) return { error: NOT_AVAILABLE }

  // Only a report that this user can open. The database checks this as well.
  const supabase = await createClient()
  const { data, error } = await supabase.from('saved_reports').select('id').eq('id', id).maybeSingle()
  if (error) return { error: error.message }
  if (!data) return { error: NOT_AVAILABLE }

  const result = await saveDefault(supabase, profile.id, id)
  if (result.error === null) revalidatePath('/reports')
  return result
}

// `id` is the report that should no longer be the default, or null for whichever
// it is. If another page already chose a different one, that one stays.
export async function removeDefaultReport(id: string | null): Promise<Result> {
  const profile = await requireReportUser()
  if (id !== null && !isId(id)) return { error: BAD_REQUEST }
  const supabase = await createClient()
  let request = supabase.from('saved_report_defaults').delete().eq('user_id', profile.id)
  if (id !== null) request = request.eq('report_id', id)
  const { data, error } = await request.select('user_id')
  if (error) return { error: error.message }
  if (data.length === 0) return { error: 'This report is no longer your default. Reload the page.' }
  revalidatePath('/reports')
  return { error: null }
}
