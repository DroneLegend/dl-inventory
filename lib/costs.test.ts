// Tests for the shared cost calculation. Run with: npm test
// "Spec test N" refers to the list at the end of docs/INVENTORY_REPORTING_SPEC.md

import { describe, expect, it } from 'vitest'
import {
  calculateAllItemCosts,
  calculateItemCost,
  costOfUnits,
  formatUnitCost,
  parseCostInput,
  totalValue,
  type CostChange,
  type CostTransaction,
  type ReceiptCost,
} from './costs'

// ---- Helpers to keep the examples short --------------------------------------

let counter = 0
// Each new record is "entered" one second after the one before it
function nextEntry() {
  counter++
  return {
    id: `id-${String(counter).padStart(5, '0')}`,
    created_at: new Date(Date.UTC(2026, 0, 1) + counter * 1000).toISOString(),
  }
}
function tx(transaction_date: string, quantity: number, item_id = 'item'): CostTransaction {
  return { ...nextEntry(), item_id, quantity, transaction_date }
}
function change(effective_date: string, unit_cost: number, item_id = 'item'): CostChange {
  return { ...nextEntry(), item_id, effective_date, unit_cost }
}
function price(transaction: CostTransaction, unit_cost: number): ReceiptCost {
  return { transaction_id: transaction.id, unit_cost }
}
function calc(
  transactions: CostTransaction[],
  costChanges: CostChange[] = [],
  receiptCosts: ReceiptCost[] = [],
  asOf = '2027-12-31'
) {
  const result = calculateItemCost({ transactions, costChanges, receiptCosts, asOf })
  // In every example, the movements must add up to the closing balance
  const units = result.movements.reduce((sum, m) => sum + m.quantity, 0)
  expect(units).toBe(result.quantity)
  if (result.value !== null) {
    const cents = result.movements.reduce(
      (sum, m) => sum + Math.round((m.value ?? 0) * 100) + Math.round(m.costChange * 100), 0)
    expect(cents).toBe(Math.round(result.value * 100))
  }
  return result
}

// ---- Tests from the spec -----------------------------------------------------

describe('spec tests', () => {
  it('spec test 1: Tello example', () => {
    const receipt = tx('2026-12-01', 250)
    const r = calc([receipt, tx('2026-12-15', -25)], [], [price(receipt, 125)])
    expect(r.quantity).toBe(225)
    expect(r.value).toBe(28125)
    expect(r.movements[1].value).toBe(-3125)
  })

  it('spec test 2: price change through a receipt', () => {
    const receipt = tx('2027-01-10', 100)
    const r = calc(
      [tx('2027-01-01', 288), receipt, tx('2027-01-20', -25)],
      [change('2027-01-01', 125)],
      [price(receipt, 140)]
    )
    const afterReceipt = r.movements[2]
    expect(afterReceipt.runningValue).toBe(50000)
    expect(afterReceipt.unitCost).toBeCloseTo(128.87, 2)
    expect(r.movements[3].value).toBe(-3221.65)
    expect(r.quantity).toBe(363)
    expect(r.value).toBe(46778.35)
  })

  it('spec test 3: admin cost change leaves January unchanged', () => {
    const transactions = [tx('2027-01-01', 100)]
    const first = change('2027-01-01', 10)
    const january = calc(transactions, [first], [], '2027-01-31')
    const second = change('2027-02-10', 12)
    const januaryAfter = calc(transactions, [first, second], [], '2027-01-31')
    const february = calc(transactions, [first, second], [], '2027-02-28')

    expect(january.value).toBe(1000)
    expect(januaryAfter).toEqual(january)
    expect(february.movements[2].costChange).toBe(200)
    expect(february.value).toBe(1200)
  })

  it('spec test 6: an item without a cost is never $0 and is counted as excluded', () => {
    const results = calculateAllItemCosts({
      itemIds: ['a', 'b'],
      transactions: [tx('2027-01-01', 10, 'a'), tx('2027-01-01', 5, 'b'), tx('2027-01-02', -2, 'b')],
      costChanges: [change('2027-01-01', 3, 'a')],
      receiptCosts: [],
      asOf: '2027-01-31',
    })
    expect(results.b).toMatchObject({ quantity: 3, value: null, unitCost: null })
    expect(formatUnitCost(results.b.unitCost)).toBe('No cost')
    expect(totalValue([results.a.value, results.b.value])).toEqual({ total: 30, noCostCount: 1 })
  })
})

// ---- Other rules -------------------------------------------------------------

describe('quantity reaching zero', () => {
  it('removes all remaining value and remembers the last cost', () => {
    // 3 units worth $10.00: $3.33, then $6.67 / 2 = $3.34, then the last $3.33
    const receipts = [tx('2027-01-01', 1), tx('2027-01-01', 2)]
    const r = calc(
      [...receipts, tx('2027-01-02', -1), tx('2027-01-03', -1), tx('2027-01-04', -1)],
      [],
      [price(receipts[0], 4), price(receipts[1], 3)]
    )
    expect(r.movements.slice(2).map((m) => m.value)).toEqual([-3.33, -3.34, -3.33])
    expect(r.quantity).toBe(0)
    expect(r.value).toBe(0)
    expect(r.unitCost).toBeCloseTo(10 / 3, 10)
  })

  it('uses the remembered cost for later stock', () => {
    const r = calc(
      [tx('2027-01-01', 5), tx('2027-01-02', -5), tx('2027-01-03', 4)],
      [change('2027-01-01', 7)]
    )
    expect(r).toMatchObject({ quantity: 4, value: 28, unitCost: 7 })
  })
})

describe('negative stock', () => {
  it('is valued at the last known cost and flagged', () => {
    const r = calc([tx('2027-01-01', 5), tx('2027-01-02', -8)], [change('2027-01-01', 10)])
    expect(r).toMatchObject({ quantity: -3, value: -30, unitCost: 10, isNegative: true })
    expect(r.movements[2].value).toBe(-80)
  })

  it('returns to normal when stock arrives without a price', () => {
    const r = calc([tx('2027-01-01', -3), tx('2027-01-02', 10)], [change('2027-01-01', 10)])
    expect(r).toMatchObject({ quantity: 7, value: 70, unitCost: 10, isNegative: false })
  })

  it('takes the price paid when priced stock arrives, never a negative cost', () => {
    const receipt = tx('2027-01-02', 6)
    const r = calc(
      [tx('2027-01-01', -5), receipt], [change('2027-01-01', 10)], [price(receipt, 5)])
    expect(r).toMatchObject({ quantity: 1, value: 5, unitCost: 5 })
    expect(r.movements[2]).toMatchObject({ value: 30, costChange: 25 })
  })
})

describe('cost changes', () => {
  it('applies the one entered last when two share a date', () => {
    const first = change('2027-01-05', 20)
    const last = change('2027-01-05', 30)
    // Given in the "wrong" order on purpose
    const r = calc([tx('2027-01-01', 10)], [last, first])
    expect(r).toMatchObject({ value: 300, unitCost: 30 })
    expect(r.movements.filter((m) => m.kind === 'cost_change')).toHaveLength(1)
  })

  it('ignores a future cost until its date', () => {
    const stock = [tx('2027-01-01', 10)]
    const changes = [change('2027-01-01', 1), change('2027-03-01', 2)]
    expect(calc(stock, changes, [], '2027-02-28').unitCost).toBe(1)
    expect(calc(stock, changes, [], '2027-03-01').unitCost).toBe(2)
  })

  it('sets the cost of an item with no stock', () => {
    expect(calc([], [change('2027-01-01', 1.607)])).toMatchObject({ value: 0, unitCost: 1.607 })
  })
})

it('keeps an entered cost exact through many movements', () => {
  const shipments = Array.from({ length: 20 }, () => tx('2027-01-02', -10))
  const r = calc([tx('2027-01-01', 420), ...shipments], [change('2027-01-01', 1.607)])
  expect(r.unitCost).toBe(1.607)
  expect(r).toMatchObject({ quantity: 220, value: 353.54 })
})

describe('receipts', () => {
  it('without a price are added at the current unit cost', () => {
    const r = calc([tx('2027-01-01', 10), tx('2027-01-02', 5)], [change('2027-01-01', 8)])
    expect(r).toMatchObject({ quantity: 15, value: 120, unitCost: 8 })
  })

  it('with a first price give a cost to stock that had none', () => {
    const receipt = tx('2027-01-02', 5)
    const r = calc([tx('2027-01-01', 10), receipt], [], [price(receipt, 4)])
    expect(r).toMatchObject({ quantity: 15, value: 60, unitCost: 4 })
    expect(r.movements[0].value).toBeNull()
  })
})

it('processes a day as cost changes, then stock in, then stock out', () => {
  // Entered in the opposite order on purpose
  const out = tx('2027-01-01', -4)
  const receipt = tx('2027-01-01', 10)
  const r = calc([out, receipt], [change('2027-01-01', 99)], [price(receipt, 5)])
  expect(r.movements.map((m) => m.kind)).toEqual(['cost_change', 'stock_in', 'stock_out'])
  expect(r).toMatchObject({ quantity: 6, value: 30, unitCost: 5 })
})

it('rounds to the cent without decimal errors', () => {
  expect(costOfUnits(1, 1.005)).toBe(1.01)
  expect(costOfUnits(1000, 1.607)).toBe(1607)
  expect(costOfUnits(5, null)).toBeNull()
})

describe('parseCostInput', () => {
  it.each([['125', 125], ['12.5', 12.5], ['.50', 0.5], ['$1,234.56', 1234.56], ['0', 0], ['1.607', 1.607]])(
    'accepts %s', (text, cost) => expect(parseCostInput(text)).toEqual({ cost, error: null }))

  it.each([
    ['-5', 'negative'], ['$-5', 'negative'], ['', 'invalid'], ['.', 'invalid'], ['abc', 'invalid'],
    ['1,25', 'invalid'], ['1e5', 'invalid'], ['NaN', 'invalid'], ['1.2.3', 'invalid'],
    ['1.1234567', 'decimals'], ['100000000', 'too_large'], [5, 'invalid'], [null, 'invalid'],
  ])('refuses %s', (text, error) => expect(parseCostInput(text)).toEqual({ cost: null, error }))
})
