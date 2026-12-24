// Tests for the transaction correction rules. Run with: npm test

import { describe, expect, it } from 'vitest'
import { dayAfter, todayInEastern } from './dates'
import { MOVEMENT_ERRORS } from './reasons'
import {
  allLinesMatch,
  checkSavedCount,
  checkShipmentLines,
  checkTransactionEdit,
  EDIT_ERRORS,
  getTransactionKind,
  isEditValues,
  offeredChoices,
  type EditKitType,
  type EditReason,
  type EditValues,
} from './transaction-edit'

const REASONS: EditReason[] = [
  { id: 'kit-order', name: 'Part of a kit order', applies_to: 'shipment', needs_kit_type: true, is_active: true },
  { id: 'donation', name: 'Donation', applies_to: 'shipment', needs_kit_type: false, is_active: true },
  { id: 'old-ship', name: 'Old shipment', applies_to: 'shipment', needs_kit_type: false, is_active: false },
  { id: 'count', name: 'Count difference', applies_to: 'adjustment', needs_kit_type: false, is_active: true },
  { id: 'old-adjust', name: 'Old adjustment', applies_to: 'adjustment', needs_kit_type: false, is_active: false },
]
const KITS: EditKitType[] = [
  { id: 'essentials', name: 'Essentials', is_active: true },
  { id: 'large', name: 'Essentials Large Class', is_active: true },
  { id: 'old-kit', name: 'Old kit', is_active: false },
  { id: 'older-kit', name: 'Older kit', is_active: false },
]

const EMPTY: EditValues = { date: '2026-01-10', note: null, reasonId: null, kitTypeId: null }

// Correct a transaction: `saved` is what it holds, `edits` is what the admin changed
function check(transactionType: string, saved: Partial<EditValues>, edits: Partial<EditValues>) {
  const before = { ...EMPTY, ...saved }
  const draft = { ...before, ...edits }
  return checkTransactionEdit({
    transactionType,
    saved: before,
    draft,
    reason: REASONS.find((r) => r.id === draft.reasonId) ?? null,
    kitType: KITS.find((k) => k.id === draft.kitTypeId) ?? null,
  })
}
const refused = (error: string) => ({ values: null, error })
const accepted = (values: Partial<EditValues>) => ({ values: { ...EMPTY, ...values }, error: null })

it('recognizes each kind of transaction', () => {
  const none = { reasonId: null, kitTypeId: null }
  expect(getTransactionKind('consume', { ...none, kitTypeId: 'essentials' })).toBe('kit_shipment')
  expect(getTransactionKind('consume', none)).toBe('shipment')
  expect(getTransactionKind('consume', { reasonId: 'kit-order', kitTypeId: 'essentials' })).toBe('shipment')
  expect(getTransactionKind('adjust', none)).toBe('adjustment')
  expect(getTransactionKind('receive', none)).toBe('other')
  expect(getTransactionKind('return', none)).toBe('other')
})

describe('date and note', () => {
  it('corrects both on every kind of transaction', () => {
    const edits = { date: '2026-01-09', note: 'Fixed' }
    const cases: [string, Partial<EditValues>][] = [
      ['receive', {}],
      ['return', {}],
      ['adjust', { reasonId: 'count' }],
      ['consume', { kitTypeId: 'essentials' }],
      ['consume', { reasonId: 'donation' }],
      ['consume', { reasonId: 'kit-order', kitTypeId: 'essentials' }],
    ]
    for (const [type, saved] of cases) {
      expect(check(type, saved, edits)).toEqual(accepted({ ...saved, ...edits }))
    }
  })

  it('refuses a future, invalid or empty date', () => {
    expect(check('receive', {}, { date: dayAfter(todayInEastern()) }))
      .toEqual(refused('The date cannot be in the future.'))
    expect(check('receive', {}, { date: '2026-02-31' }))
      .toEqual(refused('That date does not exist on the calendar.'))
    expect(check('receive', {}, { date: '' })).toEqual(refused('Pick a valid date (YYYY-MM-DD).'))
    expect(check('receive', {}, { date: todayInEastern() }).error).toBeNull()
  })

  it('trims the note and saves an empty one as null', () => {
    expect(check('receive', { note: 'Old' }, { note: '  New  ' })).toEqual(accepted({ note: 'New' }))
    expect(check('receive', { note: 'Old' }, { note: '   ' })).toEqual(accepted({ note: null }))
    expect(check('receive', { note: 'Old' }, { note: '' })).toEqual(accepted({ note: null }))
  })

  it('leaves a note that was not touched exactly as it is', () => {
    expect(check('receive', { note: 'Old ' }, { date: '2026-01-09' }))
      .toEqual(accepted({ note: 'Old ', date: '2026-01-09' }))
  })
})

it('says so when nothing changed', () => {
  expect(check('receive', { note: 'Old' }, {})).toEqual(refused(EDIT_ERRORS.noChanges))
  expect(check('receive', { note: 'Old ' }, {})).toEqual(refused(EDIT_ERRORS.noChanges))
  expect(check('receive', {}, { note: '  ' })).toEqual(refused(EDIT_ERRORS.noChanges))
  expect(check('adjust', { reasonId: 'old-adjust' }, {})).toEqual(refused(EDIT_ERRORS.noChanges))
  expect(check('consume', { kitTypeId: 'old-kit' }, {})).toEqual(refused(EDIT_ERRORS.noChanges))
})

describe('kit shipments', () => {
  const saved = { kitTypeId: 'essentials', note: 'Kit shipment: 1× Essentials' }

  it('changes the kit type without touching the note', () => {
    expect(check('consume', saved, { kitTypeId: 'large' })).toEqual(accepted({ ...saved, kitTypeId: 'large' }))
  })
  it('requires a kit type that exists', () => {
    expect(check('consume', saved, { kitTypeId: null })).toEqual(refused(MOVEMENT_ERRORS.kit_type_missing.en))
    expect(check('consume', saved, { kitTypeId: 'x' })).toEqual(refused(MOVEMENT_ERRORS.kit_type_invalid.en))
  })
  it('refuses a reason', () => {
    expect(check('consume', saved, { reasonId: 'donation' })).toEqual(refused(EDIT_ERRORS.reasonNotAllowed))
  })
})

describe('individual shipments', () => {
  it('requires a kit type only when the reason needs one', () => {
    expect(check('consume', {}, { reasonId: 'donation' })).toEqual(accepted({ reasonId: 'donation' }))
    expect(check('consume', {}, { reasonId: 'kit-order' }))
      .toEqual(refused(MOVEMENT_ERRORS.kit_type_missing.en))
    expect(check('consume', {}, { reasonId: 'kit-order', kitTypeId: 'large' }))
      .toEqual(accepted({ reasonId: 'kit-order', kitTypeId: 'large' }))
  })
  it('clears the kit type when the new reason does not need it', () => {
    expect(check('consume', { reasonId: 'kit-order', kitTypeId: 'essentials' }, { reasonId: 'donation' }))
      .toEqual(accepted({ reasonId: 'donation', kitTypeId: null }))
  })
  it('refuses an adjustment reason and one that does not exist', () => {
    expect(check('consume', {}, { reasonId: 'count' })).toEqual(refused(MOVEMENT_ERRORS.reason_invalid.en))
    expect(check('consume', {}, { reasonId: 'x' })).toEqual(refused(MOVEMENT_ERRORS.reason_invalid.en))
  })
})

describe('adjustments', () => {
  it('accepts an adjustment reason and refuses a shipment reason', () => {
    expect(check('adjust', {}, { reasonId: 'count' })).toEqual(accepted({ reasonId: 'count' }))
    expect(check('adjust', {}, { reasonId: 'donation' })).toEqual(refused(MOVEMENT_ERRORS.reason_invalid.en))
  })
  it('refuses a kit type', () => {
    expect(check('adjust', { reasonId: 'count' }, { kitTypeId: 'essentials' }))
      .toEqual(refused(EDIT_ERRORS.kitTypeNotAllowed))
  })
})

it('refuses a reason or kit type on receipts and returns', () => {
  for (const type of ['receive', 'return']) {
    expect(check(type, {}, { reasonId: 'donation' })).toEqual(refused(EDIT_ERRORS.reasonNotAllowed))
    expect(check(type, {}, { kitTypeId: 'essentials' })).toEqual(refused(EDIT_ERRORS.kitTypeNotAllowed))
  }
})

describe('missing reasons', () => {
  it('lets an unclassified transaction stay unclassified', () => {
    for (const type of ['consume', 'adjust']) {
      expect(check(type, {}, { note: 'Fixed' })).toEqual(accepted({ note: 'Fixed' }))
    }
  })
  it('does not save a kit type without a reason', () => {
    // Otherwise the shipment would turn into a kit shipment
    expect(check('consume', {}, { note: 'Fixed', kitTypeId: 'essentials' })).toEqual(accepted({ note: 'Fixed' }))
  })
  it('refuses to remove a saved reason', () => {
    expect(check('consume', { reasonId: 'donation' }, { reasonId: null }))
      .toEqual(refused(EDIT_ERRORS.reasonRemoved))
    expect(check('adjust', { reasonId: 'old-adjust' }, { reasonId: null }))
      .toEqual(refused(EDIT_ERRORS.reasonRemoved))
  })
})

describe('retired reasons and kit types', () => {
  it('can be kept', () => {
    const note = 'Fixed'
    expect(check('consume', { reasonId: 'old-ship' }, { note })).toEqual(accepted({ reasonId: 'old-ship', note }))
    expect(check('adjust', { reasonId: 'old-adjust' }, { note })).toEqual(accepted({ reasonId: 'old-adjust', note }))
    expect(check('consume', { kitTypeId: 'old-kit' }, { note })).toEqual(accepted({ kitTypeId: 'old-kit', note }))
    const both = { reasonId: 'kit-order', kitTypeId: 'old-kit' }
    expect(check('consume', both, { note })).toEqual(accepted({ ...both, note }))
  })
  it('cannot be newly picked', () => {
    expect(check('consume', { reasonId: 'donation' }, { reasonId: 'old-ship' }))
      .toEqual(refused(MOVEMENT_ERRORS.reason_invalid.en))
    expect(check('adjust', {}, { reasonId: 'old-adjust' })).toEqual(refused(MOVEMENT_ERRORS.reason_invalid.en))
    expect(check('consume', { kitTypeId: 'old-kit' }, { kitTypeId: 'older-kit' }))
      .toEqual(refused(MOVEMENT_ERRORS.kit_type_invalid.en))
  })
  it('are only offered when already saved', () => {
    expect(offeredChoices(KITS, null).map((k) => k.id)).toEqual(['essentials', 'large'])
    expect(offeredChoices(KITS, 'old-kit').map((k) => k.id)).toEqual(['essentials', 'large', 'old-kit'])
  })
})

it('recognizes values that have the wrong shape', () => {
  expect(isEditValues(EMPTY)).toBe(true)
  for (const bad of [null, 'x', {}, { ...EMPTY, date: null }, { ...EMPTY, note: 5 }, { ...EMPTY, reasonId: {} }]) {
    expect(isEditValues(bad)).toBe(false)
  }
})

describe('all lines of a kit shipment', () => {
  const line: EditValues = {
    date: '2026-01-10', note: 'Kit shipment: 1× Essentials', reasonId: null, kitTypeId: 'essentials',
  }
  // Three lines, with one value changed on the last one
  const linesWith = (change: Partial<EditValues>) => [line, { ...line }, { ...line, ...change }]

  it('match when every value is the same', () => {
    expect(allLinesMatch(linesWith({}))).toBe(true)
    expect(checkShipmentLines(linesWith({}), line, 3)).toBeNull()
    // Empty notes on every line are the same too
    const noNote = { ...line, note: null }
    expect(allLinesMatch([noNote, { ...noNote }])).toBe(true)
  })

  it('do not match with a different date, note or kit type', () => {
    for (const change of [{ date: '2026-01-11' }, { note: 'Other' }, { note: null }, { kitTypeId: 'large' }]) {
      expect(allLinesMatch(linesWith(change))).toBe(false)
      expect(checkShipmentLines(linesWith(change), line, 3)).toBe(EDIT_ERRORS.linesDiffer)
    }
    // Text on the last line, when the first line has no note
    expect(allLinesMatch([{ ...line, note: null }, line])).toBe(false)
  })

  it('are refused when they match each other but not what the admin saw', () => {
    expect(checkShipmentLines(linesWith({}), { ...line, date: '2026-01-09' }, 3)).toBe(EDIT_ERRORS.linesDiffer)
  })

  it('handles a shipment with one line, or none', () => {
    expect(allLinesMatch([line])).toBe(true)
    expect(checkShipmentLines([line], line, 1)).toBeNull()
    expect(allLinesMatch([])).toBe(false)
  })

  it('are refused when the number of lines changed', () => {
    expect(checkShipmentLines(linesWith({}), line, 4)).toBe(EDIT_ERRORS.lineCountChanged)
    expect(checkShipmentLines(linesWith({}), line, 2)).toBe(EDIT_ERRORS.lineCountChanged)
    expect(checkShipmentLines([], line, 3)).toBe(EDIT_ERRORS.lineCountChanged)
  })

  it('reports how many lines were saved', () => {
    expect(checkSavedCount(23, 23)).toBeNull()
    expect(checkSavedCount(0, 23)).toBe(EDIT_ERRORS.outOfDate)
    expect(checkSavedCount(20, 23)).toBe(
      'Only 20 of 23 lines were saved. Reload the page and check this kit shipment.'
    )
  })
})
