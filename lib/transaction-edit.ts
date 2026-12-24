// -----------------------------------------------------------------------------
// Transaction Correction Rules
// -----------------------------------------------------------------------------
// Decides what an admin may correct on an existing transaction: its date, note,
// reason and kit type. Quantity, item and type can never be changed.
//
// The form uses this file to know which fields to show. The save action uses it
// to check everything again, where it counts. There is no database code here, so
// it can be tested on its own.
// -----------------------------------------------------------------------------

import { validateTransactionDate } from './dates'
import { checkReason, MOVEMENT_ERRORS } from './reasons'

// ---- Types -------------------------------------------------------------------

// The four values that can be corrected. null means empty.
export type EditValues = {
  date: string // 'YYYY-MM-DD'
  note: string | null
  reasonId: string | null
  kitTypeId: string | null
}

// A reason or kit type as stored, including retired ones (is_active = false)
export type EditReason = {
  id: string
  name: string
  applies_to: string // 'shipment' or 'adjustment'
  needs_kit_type: boolean
  is_active: boolean
}
export type EditKitType = { id: string; name: string; is_active: boolean }

// The kinds of transaction, which decide the fields that can be corrected:
//   kit_shipment  date, note, kit type
//   shipment      date, note, reason, and a kit type if the reason needs one
//   adjustment    date, note, reason
//   other         date, note (receipts and returns)
export type TransactionKind = 'kit_shipment' | 'shipment' | 'adjustment' | 'other'

// ---- Messages ----------------------------------------------------------------

export const EDIT_ERRORS = {
  noChanges: 'Nothing was changed, so there is nothing to save.',
  outOfDate:
    'This transaction was changed by someone else, or it no longer exists. Nothing was saved. Reload the page and try again.',
  reasonRemoved: 'A saved reason cannot be removed. Pick a reason.',
  reasonNotAllowed: 'This kind of transaction does not have a reason.',
  kitTypeNotAllowed: 'This kind of transaction does not have a kit type.',
  notReadable: 'The form could not be read. Reload the page and try again.',
  notKitShipment: 'This transaction is not part of a kit shipment. Nothing was saved. Reload the page and try again.',
  linesDiffer:
    'The lines of this kit shipment do not all have the same date, kit type and note. Nothing was saved. Reload the page and try again.',
  lineCountChanged:
    'The number of lines in this kit shipment has changed. Nothing was saved. Reload the page and try again.',
} as const

// ---- Helpers -----------------------------------------------------------------

export function getTransactionKind(
  transactionType: string,
  saved: { reasonId: string | null; kitTypeId: string | null }
): TransactionKind {
  if (transactionType === 'adjust') return 'adjustment'
  if (transactionType !== 'consume') return 'other'
  return saved.kitTypeId !== null && saved.reasonId === null ? 'kit_shipment' : 'shipment'
}

// The choices to offer in a list: active ones, plus the one already saved on
// the transaction even if it has been retired since.
export function offeredChoices<T extends { id: string; is_active: boolean }>(
  choices: T[],
  savedId: string | null
): T[] {
  return choices.filter((choice) => choice.is_active || choice.id === savedId)
}

// Are all four values exactly the same?
export function sameValues(a: EditValues, b: EditValues): boolean {
  return (
    a.date === b.date &&
    a.note === b.note &&
    a.reasonId === b.reasonId &&
    a.kitTypeId === b.kitTypeId
  )
}

// Anyone can call the save action with anything, so check that what arrived has
// the right shape before using it
export function isEditValues(value: unknown): value is EditValues {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  const isTextOrNull = (x: unknown) => x === null || typeof x === 'string'
  return (
    typeof v.date === 'string' &&
    isTextOrNull(v.note) && isTextOrNull(v.reasonId) && isTextOrNull(v.kitTypeId)
  )
}

// ---- The check ---------------------------------------------------------------

// Check a correction and work out the values to save.
export function checkTransactionEdit({ transactionType, saved, draft, reason, kitType }: {
  transactionType: string
  saved: EditValues // what the transaction holds now
  draft: EditValues // what the admin entered
  // The picked reason and kit type as stored (null = not picked or not found)
  reason: EditReason | null
  kitType: EditKitType | null
}): { values: EditValues; error: null } | { values: null; error: string } {
  const refuse = (error: string) => ({ values: null, error })
  const kind = getTransactionKind(transactionType, saved)

  const { date, error: dateError } = validateTransactionDate(draft.date)
  if (dateError !== null) return refuse(dateError)

  // A note that was not touched is kept exactly as it is. Otherwise extra spaces
  // in an old note would be recorded as a correction nobody made.
  const note = (draft.note ?? '') === (saved.note ?? '') ? saved.note : draft.note?.trim() || null

  // Start from what is saved, so fields this kind does not have stay as they are
  const values: EditValues = { ...saved, date, note }

  // Reason: only individual shipments and adjustments have one
  if (kind === 'shipment' || kind === 'adjustment') {
    if (draft.reasonId === null) {
      // An "Unclassified" transaction may stay that way
      if (saved.reasonId !== null) return refuse(EDIT_ERRORS.reasonRemoved)
    } else {
      // A retired reason is only allowed if it is the one already saved
      const isKept = draft.reasonId === saved.reasonId
      const problem = checkReason(reason && { ...reason, is_active: reason.is_active || isKept }, kind)
      if (problem) return refuse(MOVEMENT_ERRORS[problem].en)
    }
    values.reasonId = draft.reasonId
  } else if (draft.reasonId !== null) {
    return refuse(EDIT_ERRORS.reasonNotAllowed)
  }

  // Kit type: kit shipments, and shipments whose reason needs one
  if (kind === 'kit_shipment' || (kind === 'shipment' && draft.reasonId !== null && reason?.needs_kit_type)) {
    if (draft.kitTypeId === null) return refuse(MOVEMENT_ERRORS.kit_type_missing.en)
    const isKept = draft.kitTypeId === saved.kitTypeId
    if (!kitType || !(kitType.is_active || isKept)) return refuse(MOVEMENT_ERRORS.kit_type_invalid.en)
    values.kitTypeId = draft.kitTypeId
  } else if (kind === 'shipment') {
    // The reason does not need a kit type, so none is kept
    values.kitTypeId = null
  } else if (draft.kitTypeId !== null) {
    return refuse(EDIT_ERRORS.kitTypeNotAllowed)
  }

  if (sameValues(values, saved)) return refuse(EDIT_ERRORS.noChanges)
  return { values, error: null }
}

// ---- Whole kit shipments -----------------------------------------------------
// A kit shipment is saved as one transaction ("line") per item. Its lines can be
// corrected together, but only while they all hold the same four values.

// Do all lines of a shipment have the same date, note, reason and kit type?
export function allLinesMatch(lines: EditValues[]): boolean {
  return lines.length > 0 && lines.every((line) => sameValues(line, lines[0]))
}

// Check the lines just before saving. Returns an error message, or null if they
// are still exactly what the admin saw.
export function checkShipmentLines(
  lines: EditValues[], // what the lines hold now
  original: EditValues, // what the admin saw
  expectedCount: number // how many lines the admin saw
): string | null {
  if (lines.length !== expectedCount) return EDIT_ERRORS.lineCountChanged
  if (!lines.every((line) => sameValues(line, original))) return EDIT_ERRORS.linesDiffer
  return null
}

// Compare how many lines were saved with how many should have been. Returns an
// error message, or null if every line was saved.
export function checkSavedCount(savedCount: number, expectedCount: number): string | null {
  if (savedCount === expectedCount) return null
  if (savedCount === 0) return EDIT_ERRORS.outOfDate
  return `Only ${savedCount} of ${expectedCount} lines were saved. Reload the page and check this kit shipment.`
}
