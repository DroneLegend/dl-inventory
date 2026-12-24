// -----------------------------------------------------------------------------
// Eastern-Time Date Helpers
// -----------------------------------------------------------------------------
// The warehouse runs on Eastern time, but this app's servers do not — Vercel
// runs in UTC. So "today" has to be calculated explicitly in Eastern, never by
// asking the server or the browser what day it is.
//
// Everything here works with plain 'YYYY-MM-DD' strings, which is exactly what
// an <input type="date"> produces and what a Postgres DATE column stores. No
// timestamps, no time zone conversion at the edges — just the calendar date.
//
// Used by both the browser (form defaults, the date picker's max) and the
// server actions (re-validating what the browser sent).
// -----------------------------------------------------------------------------

// The warehouse's time zone. Matches the zone used for the migration 006
// backfill and for alert email timestamps in lib/alerts.ts.
export const WAREHOUSE_TIME_ZONE = 'America/New_York'

// Today's calendar date in the warehouse's time zone, as 'YYYY-MM-DD'.
// The 'en-CA' locale is a deliberate trick: it formats dates as YYYY-MM-DD,
// which is the exact format <input type="date"> and Postgres DATE both want.
export function todayInEastern(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: WAREHOUSE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

// Shape of 'YYYY-MM-DD'. Checked before anything else so we never hand a
// malformed string to Postgres.
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

// Is this date after today (Eastern)?
// Both sides are zero-padded 'YYYY-MM-DD', so a plain string comparison sorts
// chronologically — no Date objects needed, and no time zone can creep in.
export function isFutureInEastern(date: string): boolean {
  return date > todayInEastern()
}

// Check that a value is a real calendar date. Past and future are both fine.
// Used directly for a cost's effective date, which may be in the future.
//
// This runs on the SERVER as well as the browser, because anyone can call a
// server action directly with whatever date they like.
export function validateCalendarDate(
  value: unknown
): { date: string; error: null } | { date: null; error: string } {
  // Must be a string in the right shape
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    return { date: null, error: 'Pick a valid date (YYYY-MM-DD).' }
  }

  // Must be a real calendar date. The regex above happily accepts things like
  // 2026-02-31, so we round-trip it through Date and check the parts survived.
  // Built in UTC so the local time zone can't shift the day underneath us.
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return { date: null, error: 'That date does not exist on the calendar.' }
  }

  return { date: value, error: null }
}

// Validate a stock movement's date coming from a form. Returns the clean date,
// or an error message explaining what's wrong.
//
// The browser's `max` attribute on the date input is a convenience, not a
// guarantee, so the same rules are enforced again on the server.
export function validateTransactionDate(
  value: unknown
): { date: string; error: null } | { date: null; error: string } {
  const result = validateCalendarDate(value)
  if (result.error !== null) return result

  // Past dates are fine (logging yesterday's paperwork). Future dates are not.
  if (isFutureInEastern(result.date)) {
    return { date: null, error: 'The date cannot be in the future.' }
  }

  return result
}

// Format a 'YYYY-MM-DD' string for display, e.g. "Mar 26, 2026".
// Parsed as UTC and rendered as UTC so the date shown is exactly the date
// stored. Passing the raw string to new Date() would treat it as midnight UTC
// and then render it in the viewer's zone, showing the previous day in the US.
export function formatDateOnly(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

// The next calendar day, e.g. '2026-12-31' → '2027-01-01'. Worked out in UTC so
// no time zone can shift the day.
export function dayAfter(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

// Date and time something was entered, in Eastern time
export function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    timeZone: WAREHOUSE_TIME_ZONE,
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}
