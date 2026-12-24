// Tests for the transaction history. Run with: npm test

import { describe, expect, it } from 'vitest'
import {
  buildTransactionHistory,
  peopleInHistory,
  type HistoryInput,
  type PriceLogRow,
  type PriceRow,
  type TransactionLogRow,
} from './transaction-history'

// Noon Eastern on a day in January 2027, with microseconds like the database
const at = (day: number) => `2027-01-${String(day).padStart(2, '0')}T17:00:00.123456+00:00`
const shown = (day: number) => `Jan ${day}, 2027, 12:00 PM`

const BASE: HistoryInput = {
  transaction: { transaction_type: 'consume', created_by: 'scott', created_at: at(1) },
  transactionLog: [],
  price: null,
  priceLog: [],
  reasons: [{ id: 'donation', name: 'Donation' }, { id: 'old', name: 'Old reason (retired one)' }],
  kitTypes: [{ id: 'essentials', name: 'Essentials' }],
  people: [
    { id: 'scott', full_name: 'Scott', email: 's@example.com' },
    { id: 'ana', full_name: null, email: 'ana@example.com' },
  ],
}
const VALUES = { transaction_date: '2027-01-01', notes: null, reason_id: null, kit_type_id: null }

function correction(
  day: number,
  before: Partial<TransactionLogRow['old_values']>,
  after: Partial<TransactionLogRow['old_values']>,
  changedBy: string | null = 'ana'
): TransactionLogRow {
  return {
    id: `log-${day}`, action: 'corrected', changed_by: changedBy, changed_at: at(day),
    old_values: { ...VALUES, ...before }, new_values: { ...VALUES, ...before, ...after },
  }
}

const price = (unit_cost: number, day: number, created_by: string | null = 'scott'): PriceRow =>
  ({ unit_cost, created_by, created_at: at(day) })
function priceChange(day: number, before: PriceRow, newCost: number | null): PriceLogRow {
  return {
    id: `price-${day}`, action: newCost === null ? 'removed' : 'corrected',
    changed_by: 'ana', changed_at: at(day),
    old_values: before, new_values: newCost === null ? null : { ...before, unit_cost: newCost },
  }
}

// The lines of the newest entry
const newestLines = (input: Partial<HistoryInput>) => buildTransactionHistory({ ...BASE, ...input })[0].lines
// Every entry as [title, ...lines]
const all = (input: Partial<HistoryInput>) =>
  buildTransactionHistory({ ...BASE, ...input }).map((entry) => [entry.title, ...entry.lines])

const ENTERED = [`Entered by Scott, ${shown(1)}`]

it('starts with who entered the transaction', () => {
  expect(all({})).toEqual([ENTERED])
})

describe('corrections', () => {
  it('show only the fields that changed', () => {
    expect(all({ transactionLog: [correction(2, { notes: 'Same' }, { transaction_date: '2027-01-02' })] }))
      .toEqual([
        [`Corrected by ana@example.com, ${shown(2)}`, 'Date: Jan 1, 2027 → Jan 2, 2027'],
        ENTERED,
      ])
    expect(newestLines({
      transactionLog: [correction(2, {}, {
        transaction_date: '2027-01-02', reason_id: 'donation', notes: 'New',
      })],
    })).toEqual(['Date: Jan 1, 2027 → Jan 2, 2027', 'Reason: Unclassified → Donation', 'Note: None → New'])
  })

  it('show an empty note as None, both ways', () => {
    expect(newestLines({ transactionLog: [correction(2, {}, { notes: 'New' })] })).toEqual(['Note: None → New'])
    expect(newestLines({ transactionLog: [correction(2, { notes: 'Old' }, { notes: null })] }))
      .toEqual(['Note: Old → None'])
  })

  it('show names, also for a retired reason and an unknown id', () => {
    expect(newestLines({ transactionLog: [correction(2, { reason_id: 'old' }, { reason_id: 'donation' })] }))
      .toEqual(['Reason: Old reason (retired one) → Donation'])
    expect(newestLines({
      transactionLog: [correction(2, { kit_type_id: 'essentials' }, { kit_type_id: 'gone' })],
    })).toEqual(['Kit type: Essentials → Unknown'])
    expect(all({ transactionLog: [correction(2, {}, { notes: 'New' }, 'gone')] })[0][0])
      .toBe(`Corrected by Unknown, ${shown(2)}`)
  })

  it('show an empty reason as Unclassified only where one is needed', () => {
    const log = [correction(2, {}, { reason_id: 'donation' })]
    for (const transaction_type of ['consume', 'adjust']) {
      expect(newestLines({ transaction: { ...BASE.transaction, transaction_type }, transactionLog: log }))
        .toEqual(['Reason: Unclassified → Donation'])
    }
    expect(newestLines({
      transaction: { ...BASE.transaction, transaction_type: 'receive' }, transactionLog: log,
    })).toEqual(['Reason: None → Donation'])
  })

  it('say so when nobody was signed in', () => {
    expect(all({ transactionLog: [correction(2, {}, { notes: 'New' }, null)] })[0])
      .toEqual([`Changed outside the app, ${shown(2)}`, 'Note: None → New'])
    expect(all({ priceLog: [{ ...priceChange(3, price(5, 2), null), changed_by: null }] })[0][0])
      .toBe(`Price removed. Changed outside the app, ${shown(3)}`)
  })
})

describe('prices', () => {
  it('that were only entered', () => {
    expect(all({ price: price(12.5, 2) })).toEqual([
      [`Price entered by Scott, ${shown(2)}`, 'Price per unit: $12.50'],
      ENTERED,
    ])
  })

  it('that were corrected twice keep the first amount', () => {
    const log = [priceChange(4, price(11, 2), 12), priceChange(3, price(10, 2), 11)]
    const expected = [
      [`Price corrected by ana@example.com, ${shown(4)}`, 'Price per unit: $11.00 → $12.00'],
      [`Price corrected by ana@example.com, ${shown(3)}`, 'Price per unit: $10.00 → $11.00'],
      [`Price entered by Scott, ${shown(2)}`, 'Price per unit: $10.00'],
      ENTERED,
    ]
    // The order in which the log arrives does not matter
    expect(all({ price: price(12, 2), priceLog: log })).toEqual(expected)
    expect(all({ price: price(12, 2), priceLog: [...log].reverse() })).toEqual(expected)
  })

  it('that were removed and added again', () => {
    expect(all({ price: price(20, 5, 'ana'), priceLog: [priceChange(3, price(10, 2), null)] })).toEqual([
      [`Price entered by ana@example.com, ${shown(5)}`, 'Price per unit: $20.00'],
      [`Price removed by ana@example.com, ${shown(3)}`, 'Price per unit: $10.00 → None'],
      [`Price entered by Scott, ${shown(2)}`, 'Price per unit: $10.00'],
      ENTERED,
    ])
  })
})

it('puts everything in order, newest first, with a different id for each entry', () => {
  const entries = buildTransactionHistory({
    ...BASE,
    transactionLog: [correction(3, {}, { notes: 'A' }), correction(6, { notes: 'A' }, { notes: 'B' })],
    price: price(20, 5),
    priceLog: [priceChange(4, price(10, 2), null)],
  })
  expect(entries.map((entry) => entry.title.split(' by ')[0])).toEqual([
    'Corrected', 'Price entered', 'Price removed', 'Corrected', 'Price entered', 'Entered',
  ])
  expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length)
})

it('keeps the order of two changes in the same millisecond', () => {
  const first = { ...correction(2, {}, { notes: 'A' }), id: 'a', changed_at: '2027-01-02T17:00:00.123400+00:00' }
  const second = { ...correction(2, { notes: 'A' }, { notes: 'B' }), id: 'b', changed_at: '2027-01-02T17:00:00.123900+00:00' }
  expect(all({ transactionLog: [first, second] }).map((entry) => entry[1])).toEqual([
    'Note: A → B', 'Note: None → A', undefined,
  ])
})

it('lists each person once and skips empty ids', () => {
  expect(peopleInHistory({
    transaction: BASE.transaction,
    transactionLog: [correction(2, {}, { notes: 'A' }), correction(3, {}, { notes: 'B' }, null)],
    price: price(20, 5, 'eve'),
    priceLog: [priceChange(4, price(10, 2, 'bob'), null)],
  }).sort()).toEqual(['ana', 'bob', 'eve', 'scott'])
})
