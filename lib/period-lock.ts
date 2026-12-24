// -----------------------------------------------------------------------------
// Locked Period
// -----------------------------------------------------------------------------
// Messages about the locked period. The lock itself is enforced by the database
// (migration 010), which refuses anything dated on or before the lock date.
// -----------------------------------------------------------------------------

import { dayAfter, formatDateOnly } from './dates'

// ---- Refused saves -----------------------------------------------------------

// Month names as the database writes them, with the Spanish name of each
const MONTHS_ES: Record<string, string> = {
  January: 'enero', February: 'febrero', March: 'marzo', April: 'abril',
  May: 'mayo', June: 'junio', July: 'julio', August: 'agosto',
  September: 'septiembre', October: 'octubre', November: 'noviembre', December: 'diciembre',
}

// Error text for the warehouse forms. The database refuses a locked date with
// "This period is locked through December 31, 2026. ...", which is clear as it
// is in English. This translates it. Any other error is returned unchanged.
export function saveErrorText(error: string, lang: 'en' | 'es'): string {
  const match = error.match(/locked through ([A-Z][a-z]+) (\d{1,2}), (\d{4})/)
  if (lang === 'en' || !match || !MONTHS_ES[match[1]]) return error
  const date = `${match[2]} de ${MONTHS_ES[match[1]]} de ${match[3]}`
  return `Este periodo esta cerrado hasta el ${date}. No se puede agregar, cambiar ni borrar nada con fecha de ese dia o antes.`
}

// ---- Changing the lock -------------------------------------------------------

// The question asked before the lock date is changed (null = nothing locked).
// Says which dates become open again when the date moves back or is cleared.
export function lockConfirmText(oldDate: string | null, newDate: string | null): string {
  const question = newDate
    ? `Lock everything dated on or before ${formatDateOnly(newDate)}?`
    : 'Clear the lock? Nothing will be locked.'
  if (oldDate === null || (newDate !== null && newDate >= oldDate)) return question

  // Everything after the new date, up to and including the old one, opens again
  if (newDate === null) {
    return `${question}\n\nAll dates through ${formatDateOnly(oldDate)} will be open again.`
  }
  const firstOpen = dayAfter(newDate)
  const opened = firstOpen === oldDate
    ? formatDateOnly(oldDate)
    : `${formatDateOnly(firstOpen)} through ${formatDateOnly(oldDate)}`
  return `${question}\n\nThese dates will be open again: ${opened}.`
}
