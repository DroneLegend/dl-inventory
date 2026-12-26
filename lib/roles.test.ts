// Tests for the user roles. Run with: npm test

import { describe, expect, it } from 'vitest'
import { homeFor, isUserRole, roleLabel, USER_ROLES } from './roles'

describe('user roles', () => {
  it('has the three roles with their labels', () => {
    expect(USER_ROLES).toEqual([
      { value: 'admin', label: 'Admin' },
      { value: 'warehouse', label: 'Warehouse' },
      { value: 'accounting', label: 'Accounting' },
    ])
    for (const { value, label } of USER_ROLES) expect(roleLabel(value)).toBe(label)
  })

  it('accepts each role', () => {
    for (const { value } of USER_ROLES) expect(isUserRole(value)).toBe(true)
  })

  it('refuses anything else', () => {
    const wrong = [
      '', 'Admin', ' admin', 'owner', 'toString', '__proto__', null, undefined, 0, true, ['admin'], { value: 'admin' },
    ]
    for (const value of wrong) expect([value, isUserRole(value)]).toEqual([value, false])
  })

  it('sends each role to its own page', () => {
    expect(homeFor('admin')).toBe('/dashboard')
    expect(homeFor('warehouse')).toBe('/warehouse')
    expect(homeFor('accounting')).toBe('/reports')
  })
})
