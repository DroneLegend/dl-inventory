// Tests for the locked period messages. Run with: npm test

import { describe, expect, it } from 'vitest'
import { dayAfter } from './dates'
import { lockConfirmText, saveErrorText } from './period-lock'

describe('saveErrorText', () => {
  // Exactly what enforce_period_lock() in migration 010 writes
  const refused = 'This period is locked through December 31, 2026. Nothing dated on or before that day can be added, changed or removed.'

  it('includes the locked-through date in both languages', () => {
    expect(saveErrorText(refused, 'en')).toBe(refused)
    expect(saveErrorText(refused, 'es')).toContain('cerrado hasta el 31 de diciembre de 2026')
  })
  it('leaves other errors unchanged', () => {
    expect(saveErrorText('Network error', 'es')).toBe('Network error')
  })
})

describe('lockConfirmText', () => {
  it('states the new date, and nothing opens when the date moves forward', () => {
    for (const oldDate of [null, '2026-11-30']) {
      const text = lockConfirmText(oldDate, '2026-12-31')
      expect(text).toContain('Dec 31, 2026')
      expect(text).not.toContain('open again')
    }
  })
  it('lists the dates that open when the date moves back', () => {
    const text = lockConfirmText('2027-01-31', '2026-12-31')
    expect(text).toContain('on or before Dec 31, 2026')
    expect(text).toContain('open again: Jan 1, 2027 through Jan 31, 2027.')
    expect(lockConfirmText('2027-01-01', '2026-12-31')).toContain('open again: Jan 1, 2027.')
  })
  it('says everything opens when the lock is cleared', () => {
    expect(lockConfirmText('2026-12-31', null)).toContain('All dates through Dec 31, 2026 will be open again')
  })
})

it('finds the next day across months, years and leap days', () => {
  expect(dayAfter('2026-12-31')).toBe('2027-01-01')
  expect(dayAfter('2028-02-28')).toBe('2028-02-29')
})
