// Tests for the inventory comparison reports. Run with: npm test
// "Spec test N" refers to the list at the end of docs/INVENTORY_REPORTING_SPEC.md

import { afterEach, describe, expect, it, vi } from 'vitest'
import { calculateItemCost, type CostChange, type ReceiptCost } from './costs'
import { todayInEastern } from './dates'
import {
  buildDateBalances,
  buildPeriodReports,
  type PeriodReport,
  type ReportInput,
  type ReportTransaction,
} from './reports'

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
function tx(
  transaction_type: string,
  transaction_date: string,
  quantity: number,
  more: { item?: string; kit?: string; reason?: string } = {}
): ReportTransaction {
  return {
    ...nextEntry(), item_id: more.item ?? 'item', transaction_type, transaction_date, quantity,
    kit_type_id: more.kit ?? null, reason_id: more.reason ?? null,
  }
}
function change(effective_date: string, unit_cost: number, item_id = 'item'): CostChange {
  return { ...nextEntry(), item_id, effective_date, unit_cost }
}
function price(transaction: ReportTransaction, unit_cost: number): ReceiptCost {
  return { transaction_id: transaction.id, unit_cost }
}
const item = (id: string, exclude_from_value = false) => ({ id, exclude_from_value })

const DECEMBER = { start: '2026-12-01', end: '2026-12-31' }
const JANUARY = { start: '2027-01-01', end: '2027-01-31' }
const FEBRUARY = { start: '2027-02-01', end: '2027-02-28' }

const DEFAULTS: ReportInput = {
  items: [item('item')],
  transactions: [],
  costChanges: [],
  receiptCosts: [],
  reasons: [
    { id: 'kit-order', report_line: 'Part of a kit order' },
    { id: 'donation', report_line: 'Donation' },
    { id: 'count', report_line: 'Count difference' },
    { id: 'lost', report_line: 'Donation' }, // an adjustment that shares a shipment line's name
  ],
  kitTypes: [
    { id: 'essentials', report_line: 'Essentials' },
    { id: 'essentials-large', report_line: 'Essentials Large Class' },
    { id: 'stem-a', report_line: 'STEM Fundamentals' },
    { id: 'stem-b', report_line: 'STEM Fundamentals' },
  ],
  periods: [JANUARY],
  today: '2027-12-31',
}

// Build the reports and expect every check to pass or be "not checked"
function report(input: Partial<ReportInput>): PeriodReport[] {
  const { reports, error } = buildPeriodReports({ ...DEFAULTS, ...input })
  expect(error).toBeNull()
  for (const { movement, cogs } of reports!) {
    for (const row of movement.rows) {
      expect(row.unitCheck).toEqual({ status: 'ok' })
      expect(row.dollarCheck.status).not.toBe('failed')
    }
    for (const section of [cogs.shipments, cogs.adjustments, cogs.costChange]) {
      expect(section.check).toMatchObject({ units: 'ok', dollars: 'ok', failedItemIds: [] })
    }
  }
  return reports!
}
// The movement row of the first item in each period
const rows = (input: Partial<ReportInput>) => report(input).map((r) => r.movement.rows[0])
// Each line as [name, units, dollars]
const lines = (section: PeriodReport['cogs']['shipments']) =>
  section.lines.map((line) => [line.reportLine, line.units, line.dollars])

function balances(input: Partial<ReportInput>, dates: string[]) {
  const result = buildDateBalances({ ...DEFAULTS, ...input, dates })
  expect(result.error).toBeNull()
  return result.balances!
}

afterEach(() => {
  vi.useRealTimers()
})

// ---- Tests from the spec -----------------------------------------------------

describe('spec tests', () => {
  it('spec test 1: Tello example', () => {
    const receipt = tx('receive', '2026-12-01', 250)
    const [december] = report({
      transactions: [receipt, tx('consume', '2026-12-15', -25, { kit: 'stem-a' })],
      receiptCosts: [price(receipt, 125)],
      periods: [DECEMBER],
    })
    expect(december.movement.rows[0]).toMatchObject({
      units: { opening: 0, received: 250, used: 25, adjustments: 0, costChange: 0, closing: 225 },
      dollars: { opening: 0, received: 31250, used: 3125, adjustments: 0, costChange: 0, closing: 28125 },
      openingUnitCost: null, closingUnitCost: 125,
      dollarCheck: { status: 'ok' },
    })
    expect(lines(december.cogs.shipments)).toEqual([['STEM Fundamentals', 25, 3125]])
    expect(december.cogs.shipments.lines[0].items).toEqual([
      { itemId: 'item', isExcluded: false, units: 25, dollars: 3125, averageUnitCost: 125 },
    ])
  })

  it('spec test 2: price change through a receipt', () => {
    const receipt = tx('receive', '2027-01-10', 100)
    const [row] = rows({
      transactions: [tx('receive', '2026-12-01', 288), receipt, tx('consume', '2027-01-20', -25)],
      costChanges: [change('2026-12-01', 125)],
      receiptCosts: [price(receipt, 140)],
    })
    expect(row.dollars).toEqual({
      opening: 36000, received: 14000, used: 3221.65, adjustments: 0, costChange: 0, closing: 46778.35,
    })
    expect(row.units.closing).toBe(363)
    expect(row.closingUnitCost).toBeCloseTo(128.87, 2)
  })

  it('spec test 3: admin cost change', () => {
    const input = {
      transactions: [tx('receive', '2027-01-01', 100)],
      costChanges: [change('2027-01-01', 10)],
    }
    const [januaryBefore] = rows(input)
    const later = { ...input, costChanges: [...input.costChanges, change('2027-02-10', 12)] }
    const [january, february] = report({ ...later, periods: [JANUARY, FEBRUARY] })

    expect(january.movement.rows[0]).toEqual(januaryBefore)
    expect(february.movement.rows[0]).toMatchObject({
      dollars: { opening: 1000, received: 0, used: 0, adjustments: 0, costChange: 200, closing: 1200 },
      openingUnitCost: 10, closingUnitCost: 12,
    })
    expect(lines(february.cogs.costChange)).toEqual([['Cost change', 0, 200]])
    expect(january.cogs.costChange.lines).toEqual([])
  })

  it('spec test 4: balances on dates include that day and nothing after it', () => {
    const input = {
      transactions: [
        tx('receive', '2027-01-01', 10), tx('consume', '2027-01-02', -1),
        tx('consume', '2027-01-30', -2), tx('consume', '2027-01-31', -4),
      ],
      costChanges: [change('2027-01-01', 5)],
    }
    const result = balances(input, ['2027-01-30', '2027-01-01', '2026-12-31'])
    expect(result.map((b) => [b.date, b.rows[0].units, b.rows[0].unitCost, b.rows[0].value])).toEqual([
      ['2027-01-30', 7, 5, 35], ['2027-01-01', 10, 5, 50], ['2026-12-31', 0, null, 0],
    ])
    expect(result[0].totals).toEqual({ units: 7, value: 35, noCostItems: 0, excludedItems: 0 })
  })

  it('spec test 5: an entry at 11:30 PM Eastern on December 31 is in December', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-01T04:30:00Z'))
    const date = todayInEastern()
    expect(date).toBe('2026-12-31')

    const entry = { ...tx('receive', date, 5), created_at: new Date().toISOString() }
    const [december, january] = rows({ transactions: [entry], periods: [DECEMBER, JANUARY] })
    expect(december.units).toMatchObject({ received: 5, closing: 5 })
    expect(january.units).toMatchObject({ opening: 5, received: 0 })
  })

  it('spec test 6: an item without a cost is never $0 and is counted', () => {
    const input = {
      items: [item('a'), item('b'), item('unused')],
      transactions: [tx('receive', '2027-01-01', 10, { item: 'a' }), tx('receive', '2027-01-01', 5, { item: 'b' })],
      costChanges: [change('2027-01-01', 3, 'a')],
    }
    const [january] = report(input)
    expect(january.movement.rows[1]).toMatchObject({
      isExcluded: false, closingUnitCost: null, units: { closing: 5 },
      dollars: { opening: 0, received: null, closing: null },
      dollarCheck: { status: 'not_checked', reason: 'no_cost' },
    })
    expect(january.movement.totals).toMatchObject({
      dollars: { received: 30, closing: 30 }, noCostItems: 1, excludedItems: 0,
    })
    expect(balances(input, ['2027-01-31'])[0]).toMatchObject({
      rows: [{ value: 30 }, { value: null, unitCost: null }, { value: 0, units: 0 }],
      totals: { units: 15, value: 30, noCostItems: 1, excludedItems: 0 },
    })
  })

  it('spec test 7: more than 1,000 transactions match a plain sum', () => {
    const random = seededRandom(7)
    const ids = ['a', 'b', 'c', 'd', 'e']
    const types = ['receive', 'consume', 'adjust', 'return']
    const transactions = Array.from({ length: 1500 }, () => {
      const type = pick(random, types)
      const size = 1 + Math.floor(random() * 20)
      const isOut = type === 'consume' || (type === 'adjust' && random() < 0.5)
      return tx(type, randomDate(random), isOut ? -size : size, { item: pick(random, ids) })
    })
    const input = { items: ids.map((id) => item(id)), transactions }
    const year = { start: '2027-01-01', end: '2027-12-31' }
    const [all] = report({ ...input, periods: [year] })
    const [atEnd] = balances(input, ['2027-12-31'])
    ids.forEach((id, i) => {
      const plainSum = transactions
        .filter((t) => t.item_id === id)
        .reduce((sum, t) => sum + t.quantity, 0)
      expect(all.movement.rows[i].units.closing).toBe(plainSum)
      expect(atEnd.rows[i].units).toBe(plainSum)
    })
  })

  it('spec test 10: similar kit names stay apart', () => {
    const [january] = report({
      transactions: [
        tx('receive', '2027-01-01', 100),
        tx('consume', '2027-01-02', -3, { kit: 'essentials' }),
        tx('consume', '2027-01-02', -20, { kit: 'essentials-large' }),
      ],
      costChanges: [change('2027-01-01', 1)],
    })
    expect(lines(january.cogs.shipments)).toEqual([['Essentials', 3, 3], ['Essentials Large Class', 20, 20]])
  })
})

// ---- Movement ----------------------------------------------------------------

describe('movement', () => {
  it('puts each type in its column', () => {
    const [row] = rows({
      transactions: [
        tx('receive', '2027-01-01', 10), tx('return', '2027-01-02', 2), tx('consume', '2027-01-03', -4),
        tx('adjust', '2027-01-04', -3), tx('adjust', '2027-01-05', 1),
      ],
      costChanges: [change('2027-01-01', 10)],
    })
    expect(row.units).toEqual({ opening: 0, received: 12, used: 4, adjustments: -2, costChange: 0, closing: 6 })
    expect(row.dollars).toEqual({ opening: 0, received: 120, used: 40, adjustments: -20, costChange: 0, closing: 60 })
  })

  it('reports a priced receipt on negative stock as a cost change', () => {
    const receipt = tx('receive', '2027-01-10', 10)
    const [january] = report({
      transactions: [tx('consume', '2026-12-05', -4), receipt],
      costChanges: [change('2026-12-01', 10)],
      receiptCosts: [price(receipt, 12)],
    })
    expect(january.movement.rows[0]).toMatchObject({
      dollars: { opening: -40, received: 120, costChange: -8, closing: 72 },
      dollarCheck: { status: 'ok' },
    })
    expect(january.cogs.costChange.dollars).toBe(-8)
  })

  it('closes one period with what the next one opens with', () => {
    const receipt = tx('receive', '2027-01-31', 7)
    const [january, february] = rows({
      transactions: [
        tx('receive', '2027-01-05', 10), receipt,
        tx('consume', '2027-02-01', -3), tx('consume', '2027-02-28', -1),
      ],
      costChanges: [change('2027-01-01', 3.333333), change('2027-02-01', 4)],
      receiptCosts: [price(receipt, 1.234567)],
      periods: [JANUARY, FEBRUARY],
    })
    expect(february.units.opening).toBe(january.units.closing)
    expect(february.dollars.opening).toBe(january.dollars.closing)
    expect(february.openingUnitCost).toBe(january.closingUnitCost)
  })

  it('shows a failed check instead of hiding it', () => {
    // A transaction type the report does not know has no column to go in
    const { reports } = buildPeriodReports({
      ...DEFAULTS,
      transactions: [tx('mystery', '2027-01-05', 10)],
      costChanges: [change('2027-01-01', 2)],
    })
    expect(reports![0].movement.rows[0]).toMatchObject({
      unitCheck: { status: 'failed', difference: 10 },
      dollarCheck: { status: 'failed', differenceInCents: 2000 },
    })
  })
})

// ---- Report lines ------------------------------------------------------------

describe('report lines', () => {
  const stock = { transactions: [tx('receive', '2026-12-01', 100)], costChanges: [change('2026-12-01', 10)] }
  const with_ = (...more: ReportTransaction[]) => ({ ...stock, transactions: [...stock.transactions, ...more] })

  it('split the use of one item over its kit types, with one inventory row', () => {
    const [january] = report(with_(
      tx('consume', '2027-01-02', -5, { kit: 'essentials' }),
      tx('consume', '2027-01-03', -7, { kit: 'stem-a' })
    ))
    expect(january.movement.rows).toHaveLength(1)
    expect(january.movement.rows[0].units.used).toBe(12)
    expect(lines(january.cogs.shipments)).toEqual([['Essentials', 5, 50], ['STEM Fundamentals', 7, 70]])
  })

  it('join kit types that share a name', () => {
    const [january] = report(with_(
      tx('consume', '2027-01-02', -5, { kit: 'stem-a' }), tx('consume', '2027-01-03', -7, { kit: 'stem-b' })
    ))
    expect(lines(january.cogs.shipments)).toEqual([['STEM Fundamentals', 12, 120]])
  })

  it('count "Part of a kit order" under the kit type', () => {
    const [january] = report(with_(
      tx('consume', '2027-01-02', -5, { kit: 'essentials', reason: 'kit-order' }),
      tx('consume', '2027-01-03', -2, { reason: 'donation' })
    ))
    expect(lines(january.cogs.shipments)).toEqual([['Donation', 2, 20], ['Essentials', 5, 50]])
  })

  it('show Unclassified without a kit type or reason, and for unknown ids', () => {
    const [january] = report(with_(
      tx('consume', '2027-01-02', -1),
      tx('consume', '2027-01-02', -2, { reason: 'gone' }),
      tx('consume', '2027-01-02', -4, { kit: 'gone', reason: 'donation' }),
      tx('adjust', '2027-01-03', -8),
      tx('adjust', '2027-01-03', 3, { reason: 'gone' })
    ))
    expect(lines(january.cogs.shipments)).toEqual([['Unclassified', 7, 70]])
    expect(lines(january.cogs.adjustments)).toEqual([['Unclassified', -5, -50]])
  })

  it('keep adjustments apart from a shipment line with the same name', () => {
    const [january] = report(with_(
      tx('consume', '2027-01-02', -1, { reason: 'donation' }),
      tx('adjust', '2027-01-03', -2, { reason: 'lost' }),
      tx('adjust', '2027-01-03', 4, { reason: 'count' })
    ))
    expect(lines(january.cogs.shipments)).toEqual([['Donation', 1, 10]])
    expect(lines(january.cogs.adjustments)).toEqual([['Count difference', 4, 40], ['Donation', -2, -20]])
  })
})

// ---- No cost and excluded items ----------------------------------------------

describe('no cost and excluded items', () => {
  it('shows units but no dollars for an excluded item', () => {
    const [january] = report({
      items: [item('promo', true), item('unused', true), item('item')],
      transactions: [
        tx('receive', '2027-01-01', 10, { item: 'promo' }),
        tx('consume', '2027-01-02', -4, { item: 'promo', reason: 'donation' }),
        tx('receive', '2027-01-01', 1),
      ],
      costChanges: [change('2027-01-01', 5, 'promo'), change('2027-01-15', 6, 'promo'), change('2027-01-01', 2)],
    })
    const [promo] = january.movement.rows
    expect(promo).toMatchObject({
      isExcluded: true, openingUnitCost: null, closingUnitCost: null,
      units: { received: 10, used: 4, closing: 6 },
      dollarCheck: { status: 'not_checked', reason: 'excluded' },
    })
    expect(Object.values(promo.dollars)).toEqual([null, null, null, null, null, null])
    // The unused item is not counted
    expect(january.movement.totals).toMatchObject({
      units: { closing: 7 }, dollars: { closing: 2, costChange: 0 }, noCostItems: 0, excludedItems: 1,
    })
    expect(january.cogs.shipments).toMatchObject({ units: 4, dollars: 0, noCostItems: 0, excludedItems: 1 })
  })

  it('counts an excluded item without a cost only as excluded', () => {
    const input = { items: [item('item', true)], transactions: [tx('receive', '2027-01-01', 10)] }
    expect(report(input)[0].movement.totals).toMatchObject({ noCostItems: 0, excludedItems: 1 })
    expect(balances(input, ['2027-01-31'])[0].totals).toMatchObject({ noCostItems: 0, excludedItems: 1 })
  })

  it('never shows $0 for use without a cost, also when nothing is left', () => {
    const [january, february] = report({
      transactions: [tx('receive', '2027-01-01', 5), tx('consume', '2027-01-02', -5, { reason: 'donation' })],
      periods: [JANUARY, FEBRUARY],
    })
    expect(january.movement.rows[0].dollars).toMatchObject({ received: null, used: null, closing: 0 })
    expect(january.movement.totals).toMatchObject({
      noCostItems: 1, noCostItemsByColumn: { opening: 0, received: 1, used: 1, closing: 0 },
    })
    expect(january.cogs.shipments).toMatchObject({
      units: 5, dollars: 0, noCostItems: 1,
      lines: [{ items: [{ units: 5, dollars: null, averageUnitCost: null }] }],
      check: { notCheckedItemIds: ['item'] },
    })
    // Zero units with no cost really is $0.00
    expect(february.movement.rows[0]).toMatchObject({
      hasStockOrActivity: false, dollars: { opening: 0, closing: 0 }, dollarCheck: { status: 'ok' },
    })
    expect(february.movement.totals.noCostItems).toBe(0)
  })

  it('does not check the dollars when the first cost arrives during the period', () => {
    const transactions = [
      tx('receive', '2026-12-01', 10),
      tx('consume', '2027-01-05', -1, { kit: 'essentials' }),
      tx('consume', '2027-01-20', -2, { reason: 'donation' }),
    ]
    const [january, february] = report({
      transactions, costChanges: [change('2027-01-10', 4)], periods: [JANUARY, FEBRUARY],
    })
    expect(january.movement.rows[0]).toMatchObject({
      dollars: { opening: null, used: null, costChange: 36, closing: 28 },
      dollarCheck: { status: 'not_checked', reason: 'first_cost' },
    })
    // The use after the first cost is known, so its line can show it
    expect(january.cogs.shipments.lines.map((line) => line.items[0].dollars)).toEqual([8, null])
    expect(january.cogs.shipments.check.notCheckedItemIds).toEqual(['item'])
    expect(february.movement.rows[0].dollarCheck).toEqual({ status: 'ok' })
  })
})

// ---- Periods -----------------------------------------------------------------

describe('periods', () => {
  const transactions = [
    tx('receive', '2027-01-05', 10), tx('receive', '2027-01-20', 1), tx('receive', '2027-02-05', 5),
  ]
  const refused = (periods: ReportInput['periods'], today = '2027-12-31') =>
    buildPeriodReports({ ...DEFAULTS, transactions, periods, today })

  it('may overlap and come in any order', () => {
    const both = { start: '2027-01-15', end: '2027-02-10' }
    const result = rows({ transactions, periods: [FEBRUARY, both, JANUARY] })
    expect(result.map((row) => [row.units.opening, row.units.received, row.units.closing])).toEqual([
      [11, 5, 16], [10, 6, 16], [0, 11, 11],
    ])
  })

  it('stop at today, and are marked "to date" only when they end later', () => {
    const [february, january] = report({ transactions, periods: [FEBRUARY, JANUARY], today: '2027-02-04' })
    expect(february).toMatchObject({ start: '2027-02-01', end: '2027-02-04', isToDate: true })
    expect(february.movement.rows[0].units).toMatchObject({ received: 0, closing: 11 })
    expect(january).toMatchObject({ end: '2027-01-31', isToDate: false })
    expect(report({ transactions, today: '2027-01-31' })[0].isToDate).toBe(false)
  })

  it('are refused when they start in the future', () => {
    expect(refused([JANUARY, FEBRUARY], '2027-01-31')).toEqual({
      reports: null, error: 'Period 2 starts on Feb 1, 2027, which is in the future.',
    })
  })

  it('are refused when they are not valid', () => {
    expect(refused([{ start: '2027-02-30', end: '2027-03-01' }]).error)
      .toBe('Period 1, start date: That date does not exist on the calendar.')
    expect(refused([{ start: '2027-01-01', end: '' }]).error)
      .toBe('Period 1, end date: Pick a valid date (YYYY-MM-DD).')
    expect(refused([{ start: '2027-01-02', end: '2027-01-01' }]).error)
      .toBe('Period 1: the start date must be on or before the end date.')
  })

  it('number from 1 to 12', () => {
    expect(refused([]).error).toBe('Pick at least one period.')
    expect(refused(Array(13).fill(JANUARY)).error).toBe('Pick at most 12 periods.')
    expect(report({ transactions, periods: Array(12).fill(JANUARY) })).toHaveLength(12)
  })

  it('follow the same rules for dates', () => {
    const errorFor = (dates: string[]) =>
      buildDateBalances({ ...DEFAULTS, today: '2027-01-31', dates }).error
    expect(errorFor([])).toBe('Pick at least one date.')
    expect(errorFor(Array(13).fill('2027-01-01'))).toBe('Pick at most 12 dates.')
    expect(errorFor(['2027-01-01', 'x'])).toBe('Date 2: Pick a valid date (YYYY-MM-DD).')
    expect(errorFor(['2027-02-01'])).toBe('Feb 1, 2027 is in the future.')
    expect(errorFor(['2027-01-31'])).toBeNull()
  })
})

// ---- Random data -------------------------------------------------------------

// A random number generator that gives the same numbers on every run (mulberry32)
function seededRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function pick<T>(random: () => number, list: T[]): T {
  return list[Math.floor(random() * list.length)]
}
function randomDate(random: () => number): string {
  return new Date(Date.UTC(2027, 0, 1 + Math.floor(random() * 365))).toISOString().slice(0, 10)
}

it('balances every row and every line with random data', () => {
  const random = seededRandom(2027)
  const ids = Array.from({ length: 40 }, (_, i) => `item-${i}`)
  // The first items have no cost at the start, and every tenth is excluded
  const items = ids.map((id, i) => item(id, i % 10 === 9))
  const costChanges = ids.slice(8).map((id) => change('2027-01-01', Math.round(random() * 1e8) / 1e6, id))
  const transactions: ReportTransaction[] = []
  const receiptCosts: ReceiptCost[] = []
  for (let i = 0; i < 4000; i++) {
    const id = pick(random, ids)
    const date = randomDate(random)
    const size = 1 + Math.floor(random() * 50)
    const kind = random()
    if (kind < 0.35) {
      const receipt = tx(random() < 0.8 ? 'receive' : 'return', date, size, { item: id })
      transactions.push(receipt)
      // Item 0 never gets a price, so it stays without a cost
      if (id !== 'item-0' && random() < 0.5) receiptCosts.push(price(receipt, Math.round(random() * 1e8) / 1e6))
    } else if (kind < 0.75) {
      transactions.push(tx('consume', date, -size, {
        item: id,
        kit: random() < 0.6 ? pick(random, ['essentials', 'essentials-large', 'stem-a', 'stem-b', 'gone']) : undefined,
        reason: random() < 0.6 ? pick(random, ['kit-order', 'donation', 'gone']) : undefined,
      }))
    } else if (kind < 0.93) {
      transactions.push(tx('adjust', date, random() < 0.5 ? size : -size, {
        item: id, reason: random() < 0.7 ? pick(random, ['count', 'lost', 'gone']) : undefined,
      }))
    } else if (id !== 'item-0') {
      costChanges.push(change(date, Math.round(random() * 1e8) / 1e6, id))
    }
  }

  // Twelve months side by side. report() expects every check to pass.
  const periods = Array.from({ length: 12 }, (_, month) => ({
    start: new Date(Date.UTC(2027, month, 1)).toISOString().slice(0, 10),
    end: new Date(Date.UTC(2027, month + 1, 0)).toISOString().slice(0, 10),
  }))
  const input = { items, transactions, costChanges, receiptCosts, periods }
  const reports = report(input)

  // Most rows must really have been checked, and each other outcome must occur
  const outcomes = reports.flatMap((r) => r.movement.rows).map((row) =>
    row.dollarCheck.status === 'not_checked' ? row.dollarCheck.reason : row.dollarCheck.status)
  expect(outcomes.filter((outcome) => outcome === 'ok').length).toBeGreaterThan(400)
  expect(new Set(outcomes)).toEqual(new Set(['ok', 'no_cost', 'first_cost', 'excluded']))

  const cents = (dollars: number) => Math.round(dollars * 100)
  reports.forEach(({ movement, cogs, end }, month) => {
    // Once no item is missing a cost in a column, the totals match exactly too
    for (const [section, column] of [
      [cogs.shipments, 'used'], [cogs.adjustments, 'adjustments'], [cogs.costChange, 'costChange'],
    ] as const) {
      expect(section.units).toBe(movement.totals.units[column])
      expect(section.lines.reduce((sum, line) => sum + cents(line.dollars), 0)).toBe(cents(section.dollars))
      const partlyKnown = section.lines
        .flatMap((line) => line.items)
        .filter((i) => section.check.notCheckedItemIds.includes(i.itemId))
        .reduce((sum, i) => sum + cents(i.dollars ?? 0), 0)
      expect(cents(section.dollars) - partlyKnown).toBe(cents(movement.totals.dollars[column]))
    }

    movement.rows.forEach((row, i) => {
      // Each month closes with what the next one opens with
      const next = reports[month + 1]?.movement.rows[i]
      if (next) {
        expect(next.units.opening).toBe(row.units.closing)
        expect(next.dollars.opening).toBe(row.dollars.closing)
      }
      // The balance equals a separate calculation that stops at the month's end
      const alone = calculateItemCost({
        transactions: transactions.filter((t) => t.item_id === row.itemId),
        costChanges: costChanges.filter((c) => c.item_id === row.itemId),
        receiptCosts, asOf: end,
      })
      expect(row.units.closing).toBe(alone.quantity)
      if (!row.isExcluded) {
        expect(row.closingUnitCost).toBe(alone.unitCost)
        if (alone.value !== null) expect(row.dollars.closing).toBe(alone.value)
      }
    })
  })
})
