// Tests for the shipment and adjustment reason rules. Run with: npm test

import { describe, expect, it } from 'vitest'
import { checkReason, reasonLabel } from './reasons'

describe('checkReason', () => {
  const donation = { applies_to: 'shipment', is_active: true }

  it('accepts an active reason of the right kind', () => {
    expect(checkReason(donation, 'shipment')).toBeNull()
  })
  it('refuses a missing, retired or wrong kind of reason', () => {
    expect(checkReason(null, 'shipment')).toBe('reason_invalid')
    expect(checkReason({ ...donation, is_active: false }, 'shipment')).toBe('reason_invalid')
    expect(checkReason(donation, 'adjustment')).toBe('reason_invalid')
  })
})

describe('reasonLabel', () => {
  const tx = { transaction_type: 'consume', notes: null, reasonName: null, kitTypeName: null }

  it('shows the reason when there is one', () => {
    expect(reasonLabel({ ...tx, reasonName: 'Donation' })).toBe('Donation')
    expect(reasonLabel({ ...tx, reasonName: 'Part of a kit order', kitTypeName: 'Essentials' }))
      .toBe('Part of a kit order')
  })
  it('shows Unclassified for individual shipments and adjustments without one', () => {
    expect(reasonLabel(tx)).toBe('Unclassified')
    expect(reasonLabel({ ...tx, transaction_type: 'adjust' })).toBe('Unclassified')
  })
  it('shows nothing for kit shipments, receipts and returns', () => {
    expect(reasonLabel({ ...tx, kitTypeName: 'Essentials' })).toBeNull()
    expect(reasonLabel({ ...tx, notes: 'Kit shipment: 1× Essentials' })).toBeNull()
    expect(reasonLabel({ ...tx, transaction_type: 'receive' })).toBeNull()
    expect(reasonLabel({ ...tx, transaction_type: 'return' })).toBeNull()
  })
})
