// Tests for the price paid correction rules. Run with: npm test

import { describe, expect, it } from 'vitest'
import { COST_INPUT_MESSAGES } from './costs'
import { EDIT_ERRORS } from './transaction-edit'
import {
  checkPriceEdit, checkPriceRemoval, isPriceMode, isSeenPrice, PRICE_ERRORS, pricePaidLabel,
} from './transaction-price'

const receipt = { transactionType: 'receive', quantity: 250, current: 16.27244, seen: 16.27244 }
const noPrice = { ...receipt, current: null, seen: null }
const refused = (error: string) => ({ unitCost: null, error })

describe('entering or correcting a price', () => {
  it('accepts a price per unit', () => {
    expect(checkPriceEdit(receipt, 'unit', '$17.50')).toEqual({ unitCost: 17.5, error: null })
    expect(checkPriceEdit(noPrice, 'unit', '0')).toEqual({ unitCost: 0, error: null })
  })
  it('divides a total paid by the quantity', () => {
    expect(checkPriceEdit(noPrice, 'total', '4,068.11')).toEqual({ unitCost: 16.27244, error: null })
  })
  it('refuses an empty, invalid or negative price', () => {
    for (const mode of ['unit', 'total'] as const) {
      expect(checkPriceEdit(receipt, mode, '')).toEqual(refused(COST_INPUT_MESSAGES.invalid))
      expect(checkPriceEdit(receipt, mode, 'abc')).toEqual(refused(COST_INPUT_MESSAGES.invalid))
      expect(checkPriceEdit(receipt, mode, null)).toEqual(refused(COST_INPUT_MESSAGES.invalid))
      expect(checkPriceEdit(receipt, mode, '-5')).toEqual(refused(COST_INPUT_MESSAGES.negative))
    }
  })
  it('says so when the price is the same, however it was entered', () => {
    expect(checkPriceEdit(receipt, 'unit', '16.27244')).toEqual(refused(PRICE_ERRORS.noChanges))
    expect(checkPriceEdit(receipt, 'total', '4068.11')).toEqual(refused(PRICE_ERRORS.noChanges))
  })
})

describe('removing a price', () => {
  it('needs a price', () => {
    expect(checkPriceRemoval(receipt)).toBeNull()
    expect(checkPriceRemoval({ ...receipt, current: 0, seen: 0 })).toBeNull()
    expect(checkPriceRemoval(noPrice)).toBe(PRICE_ERRORS.noPrice)
  })
})

it('refuses anything that is not a receipt with a quantity above zero', () => {
  for (const transactionType of ['consume', 'adjust', 'return']) {
    expect(checkPriceEdit({ ...noPrice, transactionType }, 'unit', '5')).toEqual(refused(PRICE_ERRORS.notReceipt))
    expect(checkPriceRemoval({ ...receipt, transactionType })).toBe(PRICE_ERRORS.notReceipt)
  }
  for (const quantity of [0, -5]) {
    expect(checkPriceEdit({ ...noPrice, quantity }, 'total', '5')).toEqual(refused(PRICE_ERRORS.noQuantity))
    expect(checkPriceRemoval({ ...receipt, quantity })).toBe(PRICE_ERRORS.noQuantity)
  }
})

it('refuses when the price is not what the admin saw', () => {
  for (const seen of [null, 0, 16.27]) {
    expect(checkPriceEdit({ ...receipt, seen }, 'unit', '5')).toEqual(refused(EDIT_ERRORS.outOfDate))
    expect(checkPriceRemoval({ ...receipt, seen })).toBe(EDIT_ERRORS.outOfDate)
  }
  expect(checkPriceEdit({ ...noPrice, seen: 5 }, 'unit', '6')).toEqual(refused(EDIT_ERRORS.outOfDate))
})

it('recognizes values that have the wrong shape', () => {
  expect([isPriceMode('unit'), isPriceMode('total'), isPriceMode('x'), isPriceMode(null)])
    .toEqual([true, true, false, false])
  expect([isSeenPrice(null), isSeenPrice(0), isSeenPrice('5'), isSeenPrice(NaN), isSeenPrice(undefined)])
    .toEqual([true, true, false, false, false])
})

describe('the price paid in the Transaction Log', () => {
  it('is shown per unit on a receipt that has one, also when it is zero', () => {
    expect(pricePaidLabel('receive', { unit_cost: 17.5 })).toBe('$17.50')
    expect(pricePaidLabel('receive', { unit_cost: 16.27244 })).toBe('$16.2724')
    expect(pricePaidLabel('receive', { unit_cost: 0 })).toBe('$0.00')
  })
  it('is left out for a receipt without a price', () => {
    expect(pricePaidLabel('receive', null)).toBeNull()
    expect(pricePaidLabel('receive', undefined)).toBeNull()
  })
  it('is left out for every other type', () => {
    for (const type of ['consume', 'adjust', 'return']) expect(pricePaidLabel(type, { unit_cost: 5 })).toBeNull()
  })
})
