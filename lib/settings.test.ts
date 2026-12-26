// Tests for the Settings page rules. Run with: npm test

import { describe, expect, it } from 'vitest'
import {
  checkItemProductLine,
  checkProductLineName,
  checkProductLineRetire,
  checkReasonDraft,
  checkSetDraft,
  isLastActiveReason,
  isNameTaken,
  moveInList,
  type SetDraft,
  type SetDraftItem,
} from './settings'

// One line in the set form
function line(itemId: string, rest: Partial<SetDraftItem> = {}): SetDraftItem {
  return { itemId, quantity: '1', isRemainder: false, fixedUnitCost: '', ...rest }
}

const box: SetDraft = {
  name: ' Tello box ',
  splitMethod: 'remainder',
  defaultPrice: '$125.00',
  note: ' ',
  items: [line('drone', { isRemainder: true }), line('battery', { quantity: '3', fixedUnitCost: '15.5' }), line('cable')],
}

describe('checkSetDraft', () => {
  function errorOf(changes: Partial<SetDraft>, otherNames: string[] = []) {
    return checkSetDraft({ ...box, ...changes }, otherNames).error
  }

  it('turns the typed text into values to save', () => {
    expect(checkSetDraft(box, ['Another box'])).toEqual({
      set: {
        name: 'Tello box', splitMethod: 'remainder', defaultPrice: 125, note: null,
        items: [
          { itemId: 'drone', quantityPerSet: 1, isRemainder: true, fixedUnitCost: null },
          { itemId: 'battery', quantityPerSet: 3, isRemainder: false, fixedUnitCost: 15.5 },
          { itemId: 'cable', quantityPerSet: 1, isRemainder: false, fixedUnitCost: null },
        ],
      },
      error: null,
    })
  })
  it('refuses an empty or duplicate name', () => {
    expect(errorOf({ name: '  ' })).toContain('name')
    expect(errorOf({}, ['tello BOX'])).toBe('Another set already has that name.')
  })
  it('refuses no items, an empty line and the same item twice', () => {
    expect(errorOf({ items: [] })).toContain('at least one item')
    expect(errorOf({ items: [...box.items, line('')] })).toContain('Pick an item')
    expect(errorOf({ items: [...box.items, line('cable')] })).toContain('twice')
  })
  it('refuses a quantity that is not a whole number above 0', () => {
    for (const quantity of ['', '0', '-1', '1.5', 'two']) {
      expect(errorOf({ items: [box.items[0], line('cable', { quantity })] })).toContain('whole number')
    }
  })
  it('refuses a remainder set without exactly one remainder item', () => {
    expect(errorOf({ items: [line('cable')] })).toContain('exactly one')
    expect(errorOf({ items: [box.items[0], line('cable', { isRemainder: true })] })).toContain('exactly one')
  })
  it('refuses a price or fixed cost that is not valid', () => {
    expect(errorOf({ defaultPrice: 'abc' })).toContain('Default price')
    expect(errorOf({ items: [box.items[0], line('cable', { fixedUnitCost: '-1' })] })).toContain('Fixed cost')
  })
  it('allows an empty default price', () => {
    expect(checkSetDraft({ ...box, defaultPrice: '' }, []).set?.defaultPrice).toBeNull()
  })
  it('saves no remainder item and no fixed costs for an equal set', () => {
    const { set } = checkSetDraft({ ...box, splitMethod: 'equal' }, [])
    expect(set?.items.every((i) => !i.isRemainder && i.fixedUnitCost === null)).toBe(true)
  })
})

describe('reasons', () => {
  const draft = { name: 'Donation', nameEs: 'Donación', reportLine: 'Donation', needsKitType: false }

  it('requires both names and a report line, and a name that is not used', () => {
    expect(checkReasonDraft(draft, ['Internal use'])).toBeNull()
    expect(checkReasonDraft({ ...draft, name: ' ' }, [])).toContain('English')
    expect(checkReasonDraft({ ...draft, nameEs: ' ' }, [])).toContain('Spanish')
    expect(checkReasonDraft({ ...draft, reportLine: ' ' }, [])).toContain('report line')
    expect(checkReasonDraft(draft, ['donation'])).toContain('already')
  })
  it('finds the last active reason of each list', () => {
    const reasons = [
      { id: 'a', applies_to: 'shipment', is_active: true },
      { id: 'b', applies_to: 'shipment', is_active: false },
      { id: 'c', applies_to: 'adjustment', is_active: true },
      { id: 'd', applies_to: 'adjustment', is_active: true },
    ]
    expect(isLastActiveReason(reasons, 'a')).toBe(true)
    expect(isLastActiveReason(reasons, 'b')).toBe(false) // already retired
    expect(isLastActiveReason(reasons, 'c')).toBe(false)
  })
})

describe('product lines', () => {
  it('requires a name that no other product line uses', () => {
    const others = ['Retail', 'Old line'] // also the names of retired ones
    expect(checkProductLineName('Marketing', others)).toBeNull()
    for (const name of ['', '   ']) expect(checkProductLineName(name, others)).toContain('Type a name')
    for (const name of ['Retail', ' reTAIL ', 'old line']) {
      expect(checkProductLineName(name, others)).toBe('Another product line already has that name.')
    }
  })

  it('cannot be retired while active items use it, and says how many', () => {
    expect(checkProductLineRetire(0)).toBeNull()
    expect(checkProductLineRetire(1)).toContain('1 active item still uses')
    expect(checkProductLineRetire(12)).toContain('12 active items still use')
    expect(checkProductLineRetire(12)).toContain('Item Manager')
  })

  it('checks the product line picked for an item', () => {
    const active = { is_active: true }
    const retired = { is_active: false }
    const check = (changes: Partial<Parameters<typeof checkItemProductLine>[0]>) =>
      checkItemProductLine({ isItemActive: true, pickedId: 'a', found: active, currentId: null, ...changes })

    expect(check({})).toBeNull()
    // Only an inactive item may stay without one
    expect(check({ pickedId: null, found: null })).toBe('Choose a product line.')
    expect(check({ pickedId: null, found: null, isItemActive: false })).toBeNull()
    // It must exist, also for an inactive item
    expect(check({ found: null })).toContain('no longer exists')
    expect(check({ found: null, isItemActive: false })).toContain('no longer exists')
    // A retired one can stay, but cannot be picked
    expect(check({ found: retired })).toContain('retired')
    expect(check({ found: retired, currentId: 'b' })).toContain('retired')
    expect(check({ found: retired, currentId: 'a' })).toBeNull()
  })
})

describe('names and order', () => {
  it('ignores capital letters and outer spaces when comparing names', () => {
    expect(isNameTaken(' box a', ['Box A'])).toBe(true)
    expect(isNameTaken('Box B', ['Box A'])).toBe(false)
  })
  it('moves one entry, and stops at the ends', () => {
    expect(moveInList(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b'])
    expect(moveInList(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
    expect(moveInList(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
    expect(moveInList(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
  })
})
