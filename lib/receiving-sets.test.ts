// Tests for receiving prices and sets. Run with: npm test
// "Spec test N" refers to the list at the end of docs/INVENTORY_REPORTING_SPEC.md

import { describe, expect, it } from 'vitest'
import {
  priceOfOne,
  receiveErrorText,
  sameUnitCosts,
  splitSetPrice,
  unitCostFromTotal,
  type SplitItem,
} from './receiving-sets'

// One item in a set. By default it has no cost at all.
function item(sku: string, quantityPerSet: number, rest: Partial<SplitItem> = {}): SplitItem {
  return { sku, quantityPerSet, isRemainder: false, fixedUnitCost: null, currentCost: null, ...rest }
}

const drone = item('STM-005', 1, { isRemainder: true })
const propellers = item('STM-003', 1, { currentCost: 1.6062 })
const cable = item('STM-012', 1, { currentCost: 1.262 })
const hub = item('STM-011', 1, { currentCost: 10.9582 })
function batteries(quantity: number) {
  return item('STM-002', quantity, { currentCost: 15.7417 })
}

describe('spec tests', () => {
  it('Spec test 11: set with a remainder', () => {
    const result = splitSetPrice({
      splitMethod: 'remainder', setPrice: 125, items: [drone, batteries(1), propellers, cable],
    })
    expect(result).toEqual({ unitCosts: [106.3901, 15.7417, 1.6062, 1.262], error: null })
  })

  it('Spec test 12: set with several of one item', () => {
    const result = splitSetPrice({
      splitMethod: 'remainder', setPrice: 249, items: [drone, batteries(3), propellers, hub, cable],
    })
    expect(result).toEqual({ unitCosts: [187.9485, 15.7417, 1.6062, 10.9582, 1.262], error: null })
  })

  it('Spec test 13: set split equally', () => {
    const result = splitSetPrice({
      splitMethod: 'equal',
      setPrice: 528.03,
      items: [
        item('LLG-001', 1), item('LLG-002', 4), item('LLG-004', 1),
        item('LLG-005', 2), item('LLG-101', 1),
      ],
    })
    expect(result).toEqual({ unitCosts: [105.606, 26.4015, 105.606, 52.803, 105.606], error: null })
  })

  it('Spec test 14: total paid', () => {
    expect(unitCostFromTotal(4068.11, 250)).toBe(16.27244)
  })
})

describe('price of one', () => {
  it('divides only when the total was entered', () => {
    expect(priceOfOne('unit', 12.5, 10)).toBe(12.5)
    expect(priceOfOne('total', 12.5, 10)).toBe(1.25)
  })
  it('rounds to 6 decimals', () => {
    expect(unitCostFromTotal(100, 3)).toBe(33.333333)
    expect(unitCostFromTotal(200, 3)).toBe(66.666667)
    expect(unitCostFromTotal(0.000001, 2)).toBe(0.000001) // half rounds up
  })
})

describe('set split', () => {
  it('uses the fixed cost before the current cost, even when it is $0', () => {
    const items = [drone, item('A', 1, { fixedUnitCost: 0, currentCost: 5 })]
    expect(splitSetPrice({ splitMethod: 'remainder', setPrice: 20, items }).unitCosts).toEqual([20, 0])
  })
  it('divides what is left by the quantity of the remainder item', () => {
    const items = [item('A', 1, { currentCost: 4 }), item('B', 3, { isRemainder: true })]
    expect(splitSetPrice({ splitMethod: 'remainder', setPrice: 14, items }).unitCosts)
      .toEqual([4, 3.333333])
  })
  it('allows nothing to be left', () => {
    const items = [drone, item('A', 2, { currentCost: 0.1 })]
    expect(splitSetPrice({ splitMethod: 'remainder', setPrice: 0.2, items }).unitCosts).toEqual([0, 0.1])
  })
})

describe('set errors', () => {
  function errorOf(items: SplitItem[], setPrice = 125) {
    return splitSetPrice({ splitMethod: 'remainder', setPrice, items }).error
  }

  it('names the item that has no cost', () => {
    const error = errorOf([drone, propellers, item('STM-012', 1)])
    expect(error).toEqual({ code: 'set_no_cost', sku: 'STM-012' })
    expect(receiveErrorText('set_no_cost', 'en', 'STM-012')).toContain('STM-012 has no cost')
  })
  it('refuses a remainder below zero', () => {
    expect(errorOf([drone, batteries(1)], 15.74))
      .toEqual({ code: 'set_remainder_negative', sku: 'STM-005' })
  })
  it('refuses a remainder set without a remainder item', () => {
    expect(errorOf([propellers, cable])).toEqual({ code: 'set_no_remainder_item' })
  })
  it('refuses a set with no items', () => {
    expect(errorOf([])).toEqual({ code: 'set_no_items' })
    expect(splitSetPrice({ splitMethod: 'equal', setPrice: 125, items: [] }).error)
      .toEqual({ code: 'set_no_items' })
  })
})

describe('comparing the costs shown with the costs calculated', () => {
  const calculated = [{ itemId: 'a', unitCost: 1.5 }, { itemId: 'b', unitCost: 2 }]

  it('accepts the same costs in any order', () => {
    expect(sameUnitCosts([...calculated].reverse(), calculated)).toBe(true)
  })
  it('notices a changed cost, a missing item and an extra item', () => {
    expect(sameUnitCosts([calculated[0], { itemId: 'b', unitCost: 2.000001 }], calculated)).toBe(false)
    expect(sameUnitCosts([calculated[0]], calculated)).toBe(false)
    expect(sameUnitCosts([...calculated, { itemId: 'c', unitCost: 1 }], calculated)).toBe(false)
  })
})
