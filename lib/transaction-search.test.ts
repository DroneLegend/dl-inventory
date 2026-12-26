// Tests for the Transaction Log search rules. Run with: npm test

import { describe, expect, it } from 'vitest'
import {
  buildTransactionsHref,
  EMPTY_FILTERS,
  getPageRange,
  noteSearchPattern,
  parseTransactionSearch,
} from './transaction-search'

const ITEM_ID = '3f2b8c1e-9d4a-4e6f-8a7b-0c1d2e3f4a5b'

describe('reading the page address', () => {
  it('uses the defaults when there are no filters', () => {
    const defaults = { filters: EMPTY_FILTERS, page: 1, errors: [] }
    expect(parseTransactionSearch({})).toEqual(defaults)
    expect(
      parseTransactionSearch({ from: '', to: '', item: '', type: '', note: '  ', page: '' })
    ).toEqual(defaults)
  })

  it('reads valid filters', () => {
    expect(
      parseTransactionSearch({
        from: '2026-12-01', to: '2026-12-31', item: ITEM_ID, type: 'consume', note: ' PO 12 ', page: '3',
      })
    ).toEqual({
      filters: { from: '2026-12-01', to: '2026-12-31', item: ITEM_ID, type: 'consume', note: 'PO 12' },
      page: 3,
      errors: [],
    })
  })

  it('reports an invalid date', () => {
    expect(parseTransactionSearch({ from: '2026-02-31' }).errors).toEqual([
      'From date: That date does not exist on the calendar.',
    ])
    expect(parseTransactionSearch({ to: 'yesterday' }).errors).toEqual([
      'To date: Pick a valid date (YYYY-MM-DD).',
    ])
    expect(parseTransactionSearch({ from: 'x', to: 'y' }).errors).toHaveLength(2)
  })

  it('reports a From date after the To date, and allows the same day', () => {
    const result = parseTransactionSearch({ from: '2026-12-02', to: '2026-12-01' })
    expect(result.errors).toEqual(['The From date must be on or before the To date.'])
    // Both dates are kept, so the form can still show them
    expect(result.filters).toMatchObject({ from: '2026-12-02', to: '2026-12-01' })
    expect(parseTransactionSearch({ from: '2026-12-01', to: '2026-12-01' }).errors).toEqual([])
  })

  it('falls back to all types for an unknown type', () => {
    for (const type of ['ship', 'RECEIVE', 'toString']) {
      const result = parseTransactionSearch({ type })
      expect(result.filters.type).toBe('')
      expect(result.errors).toEqual([])
    }
  })

  it('falls back to all items for a badly formed item id', () => {
    for (const item of ['MKT-002', '123', `${ITEM_ID}x`, `${ITEM_ID},id.eq.1`]) {
      const result = parseTransactionSearch({ item })
      expect(result.filters.item).toBe('')
      expect(result.errors).toEqual([])
    }
  })

  it('falls back to page 1 for a bad page number', () => {
    for (const page of ['0', '-1', '1.5', '1e3', 'abc', 'NaN', 'Infinity']) {
      expect(parseTransactionSearch({ page }).page).toBe(1)
    }
  })

  it('uses the first of any repeated value', () => {
    expect(
      parseTransactionSearch({
        from: ['2026-12-01', 'bad'], to: ['2026-12-05', '2026-01-01'], item: [ITEM_ID, 'x'],
        type: ['adjust', 'receive'], note: ['first', 'second'], page: ['2', '9'],
      })
    ).toEqual({
      filters: { from: '2026-12-01', to: '2026-12-05', item: ITEM_ID, type: 'adjust', note: 'first' },
      page: 2,
      errors: [],
    })
    expect(parseTransactionSearch({ note: [] }).filters.note).toBe('')
  })
})

describe('note text', () => {
  it('treats special characters as ordinary text', () => {
    expect(noteSearchPattern('50%_a')).toBe('50%_a')
    expect(noteSearchPattern('a\\b')).toBe('a\\\\b')
    expect(noteSearchPattern('4× (Kit)*')).toBe('4× \\(Kit\\)\\*')

    // Every special character matches itself and nothing else
    for (const char of '%_\\*.+?^$()[]{}|') {
      const pattern = new RegExp(noteSearchPattern(`a${char}b`), 'i')
      expect(pattern.test(`Note A${char}B here`)).toBe(true)
      expect(pattern.test('Note AxB here')).toBe(false)
      expect(pattern.test('Note AB here')).toBe(false)
    }
  })

  it('survives a trip through the page address', () => {
    const filters = { ...EMPTY_FILTERS, note: '50% a_b \\ c&d=e + #1 4×' }
    const url = new URL(buildTransactionsHref(filters, 2), 'https://example.com')
    const result = parseTransactionSearch(Object.fromEntries(url.searchParams))
    expect(result).toEqual({ filters, page: 2, errors: [] })
  })
})

it('builds a short address and keeps the filters on other pages', () => {
  expect(buildTransactionsHref(EMPTY_FILTERS)).toBe('/transactions')
  expect(buildTransactionsHref({ ...EMPTY_FILTERS, from: '2026-12-01', type: 'receive' }, 2)).toBe(
    '/transactions?from=2026-12-01&type=receive&page=2'
  )
})

describe('row range', () => {
  it('covers the first, middle and last pages', () => {
    expect(getPageRange(1, 1379)).toEqual({ page: 1, lastPage: 14, start: 0, end: 99 })
    expect(getPageRange(2, 1379)).toEqual({ page: 2, lastPage: 14, start: 100, end: 199 })
    expect(getPageRange(14, 1379)).toEqual({ page: 14, lastPage: 14, start: 1300, end: 1378 })
  })

  it('shows the last page when the page number is too high', () => {
    expect(getPageRange(99, 1379)).toEqual(getPageRange(14, 1379))
    expect(getPageRange(Number('9'.repeat(400)), 1379)).toEqual(getPageRange(14, 1379))
    // Exactly full pages do not add an empty one
    expect(getPageRange(3, 200)).toEqual({ page: 2, lastPage: 2, start: 100, end: 199 })
  })

  it('has one empty page when nothing matches', () => {
    expect(getPageRange(5, 0)).toEqual({ page: 1, lastPage: 1, start: 0, end: -1 })
  })
})

describe('report line and received types', () => {
  it('reads and writes both', () => {
    const filters = { ...EMPTY_FILTERS, type: 'received' as const, line: 'STEM & more, 50%' }
    const url = new URL(buildTransactionsHref(filters), 'https://example.com')
    expect(parseTransactionSearch(Object.fromEntries(url.searchParams))).toEqual({ filters, page: 1, errors: [] })
  })
  it('has no report line without one in the address', () => {
    expect(parseTransactionSearch({ line: '  ' }).filters.line).toBeUndefined()
    expect(buildTransactionsHref({ ...EMPTY_FILTERS, line: undefined })).toBe('/transactions')
  })
})
