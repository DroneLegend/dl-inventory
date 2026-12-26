// Tests for the links from a report to the Transaction Log, and for its "Report
// line" filter. Run with: npm test
//
// The most important test follows every link of every view, searches as the
// Transaction Log does, and compares the units with the number in the report.

import { describe, expect, it } from 'vitest'
import { MOVEMENT_COLUMNS } from './movement-view'
import { buildReport } from './report-build'
import type { ReportData } from './report-data'
import { buildFilterOptions } from './report-filters'
import { NO_REPORT_LINKS } from './report-links'
import { parseReportSearch, type RawSearchParams } from './report-periods'
import { buildPeriodReports, type ReportTransaction } from './reports'
import {
  listReportLines,
  parseTransactionSearch,
  RECEIVED,
  RECEIVED_TYPES,
  reportLineCondition,
  reportLineOf,
} from './transaction-search'

// ---- Made-up data ------------------------------------------------------------

const TODAY = '2027-01-20'
// The Transaction Log accepts only real ids
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, C, D] = [1, 2, 3, 4].map(uuid)
const STEM = uuid(11), PLAIN = uuid(12)
const SAMPLES = uuid(21), COUNT = uuid(22)

const item = (id: string, sku: string, options = {}) => ({
  id, sku, name: `Item ${sku}`, product_line_id: null, source: sku === 'B' ? 'Amazon' : '',
  is_active: true, exclude_from_value: false, ...options,
})
let nextId = 100
const move = (
  item_id: string, date: string, quantity: number, transaction_type: string,
  kit_type_id: string | null = null, reason_id: string | null = null
): ReportTransaction => ({
  id: uuid(nextId++), item_id, quantity, transaction_date: date, transaction_type,
  created_at: `${date}T12:00:00Z`, kit_type_id, reason_id,
})
const TRANSACTIONS = [
  move(A, '2026-11-02', 100, 'receive'), move(A, '2026-12-31', 3, 'return'), move(A, '2027-01-01', 20, 'receive'),
  move(A, '2027-01-02', 2, 'return', null, SAMPLES), move(B, '2026-12-01', 10, 'receive', STEM),
  move(C, '2026-12-15', 7, 'receive'),
  // Shipments: a kit type and a reason with different lines, each alone, neither
  move(A, '2026-12-31', -4, 'consume', STEM, SAMPLES), move(A, '2027-01-01', -5, 'consume', STEM),
  move(B, '2027-01-05', -6, 'consume', STEM, SAMPLES), move(A, '2027-01-06', -7, 'consume', null, SAMPLES),
  move(B, '2027-01-07', -1, 'consume'), move(A, '2027-01-08', -2, 'consume', PLAIN),
  move(A, '2027-01-08', -3, 'consume', PLAIN, SAMPLES),
  // Adjustments: a kit type is not used
  move(A, '2027-01-09', -8, 'adjust', STEM, COUNT), move(B, '2027-01-09', 9, 'adjust', STEM),
  move(A, '2027-01-10', 1, 'adjust', null, SAMPLES),
  // Up and down again: a zero with something behind it
  move(C, '2027-01-11', 5, 'adjust', null, COUNT), move(C, '2027-01-12', -5, 'adjust', null, COUNT),
  // After today, so not in any report
  move(A, '2027-01-25', 1000, 'receive'),
]
const kit = (id: string, report_line: string) => ({ id, report_line, name: report_line, is_active: true, sort_order: 0 })
const DATA: ReportData = {
  items: [item(D, 'D'), item(C, 'C', { exclude_from_value: true }), item(B, 'B'), item(A, 'A')],
  transactions: TRANSACTIONS,
  costChanges: [{ id: 'c', item_id: A, effective_date: '2026-01-01', unit_cost: 2, created_at: '2026-01-01' }],
  receiptCosts: [], productLines: [], bomItems: [],
  // A kit type can have the line "Unclassified" itself
  kitTypes: [kit(STEM, 'STEM, (all)'), kit(PLAIN, 'Unclassified')],
  reasons: [{ id: SAMPLES, report_line: 'Samples' }, { id: COUNT, report_line: 'Count' }],
}

// ---- A small Transaction Log -------------------------------------------------

// Understands the conditions that reportLineCondition() writes for Supabase:
// and(...), or-lists with commas, eq, in and is.null
function matchesCondition(condition: string, t: ReportTransaction): boolean {
  // Split at the commas that are not inside brackets
  function split(text: string): string[] {
    const parts = ['']
    let depth = 0
    for (const char of text) {
      if (char === '(') depth++
      if (char === ')') depth--
      if (char === ',' && depth === 0) parts.push('')
      else parts[parts.length - 1] += char
    }
    return parts
  }
  function test(part: string): boolean {
    const and = part.match(/^and\((.*)\)$/)
    if (and) return split(and[1]).every(test)
    const [, column, operator, value] = part.match(/^(\w+)\.(eq|in|is)\.(.+)$/)!
    const actual = t[column as keyof ReportTransaction]
    if (operator === 'eq') return actual === value
    if (operator === 'is') return value === 'null' && actual === null
    return value.slice(1, -1).split(',').includes(String(actual))
  }
  return split(condition).some(test)
}

// What the Transaction Log finds for an address
function search(href: string): ReportTransaction[] {
  const url = new URL(href, 'https://example.com')
  expect(url.pathname).toBe('/transactions')
  const { filters, errors } = parseTransactionSearch(Object.fromEntries(url.searchParams))
  expect(errors).toEqual([])
  // Nothing was dropped on the way, which would find too much
  expect(Object.values(filters).filter(Boolean)).toHaveLength(Array.from(url.searchParams).length)
  const condition = filters.line ? reportLineCondition(filters.line, DATA) : null
  if (filters.line) expect(condition).not.toBeNull()

  return TRANSACTIONS.filter((t) =>
    (!filters.from || t.transaction_date >= filters.from) &&
    (!filters.to || t.transaction_date <= filters.to) &&
    (!filters.item || t.item_id === filters.item) &&
    (!filters.type || (filters.type === RECEIVED
      ? RECEIVED_TYPES.some((type) => type === t.transaction_type)
      : t.transaction_type === filters.type)) &&
    (condition === null || matchesCondition(condition, t))
  )
}
const unitsBehind = (href: string) => search(href).reduce((sum, t) => sum + t.quantity, 0)

function run(params: RawSearchParams) {
  const { choices, periods, dates, errors } = parseReportSearch(params, TODAY)
  expect(errors).toEqual([])
  const built = buildReport({ data: DATA, options: buildFilterOptions(DATA), choices, periods, dates, today: TODAY })
  if (built.report === null) throw new Error(built.error)
  return built
}

// ---- Links -------------------------------------------------------------------

// Follow a link, and compare. Without a link the number must be zero. Returns
// how many links there were.
function follow(href: string | null, units: number, isUsed = false): number {
  if (href === null) {
    expect(units).toBe(0)
    return 0
  }
  expect(search(href).length).toBeGreaterThan(0)
  expect(unitsBehind(href) + 0).toBe((isUsed ? -units : units) + 0)
  return 1
}

describe('the units behind every link add up', () => {
  const PERIODS: RawSearchParams[] = [
    { type: 'month', count: '4' }, { type: 'year', count: '2' }, { type: 'week', count: '8' },
    { type: 'custom', period: '2026-12-31..2027-01-08', count: '1' },
  ]

  it('in Inventory value', () => {
    let links = 0
    for (const params of [...PERIODS, { mode: 'dates', date: ['2026-12-31', '2027-01-01', TODAY] }]) {
      const { report, links: { balance } } = run(params)
      if (report.kind !== 'value') throw new Error('Not the value view')
      for (const row of report.view.rows) {
        row.cells.forEach((cell, i) => { links += follow(balance(row.itemId, i), cell.units) })
      }
    }
    expect(links).toBeGreaterThan(30)
  })

  it('in every Movement column', () => {
    let links = 0
    for (const params of PERIODS) {
      const { report, links: { movement } } = run({ ...params, view: 'movement' })
      if (report.kind !== 'movement') throw new Error('Not the movement view')
      for (const row of report.view.rows) {
        row.cells.forEach((cell, i) => {
          for (const { key } of MOVEMENT_COLUMNS) {
            const href = movement(row.itemId, key, i)
            if (key === 'costChange') expect(href).toBeNull()
            else links += follow(href, cell.units[key], key === 'used')
          }
        })
      }
    }
    expect(links).toBeGreaterThan(50)
  })

  it('in COGS by report line, for lines and items', () => {
    let links = 0
    for (const params of PERIODS) {
      const { report, links: { cogs } } = run({ ...params, view: 'cogs' })
      if (report.kind !== 'cogs') throw new Error('Not the COGS view')
      for (const { key, lines } of report.view.sections) {
        for (const line of lines) {
          line.cells.forEach((cell, i) => {
            links += follow(cogs(key, line.name, null, i), cell.units, key === 'shipments')
            for (const row of line.items) {
              links += follow(cogs(key, line.name, row.itemId, i), row.cells[i].units, key === 'shipments')
            }
          })
        }
      }
    }
    expect(links).toBeGreaterThan(50)
  })
})

describe('the address of a link', () => {
  const january = { type: 'month', period: '2027-01', count: '1' }

  it('ends Opening on the day before, also across a year', () => {
    const { links } = run({ ...january, view: 'movement' })
    expect(links.movement(A, 'opening', 0)).toBe(`/transactions?to=2026-12-31&item=${A}`)
    expect(links.movement(A, 'received', 0)).toBe(`/transactions?from=2027-01-01&to=${TODAY}&item=${A}&type=received`)
    expect(links.movement(A, 'closing', 0)).toBe(`/transactions?to=${TODAY}&item=${A}`)
  })

  it('has the type and the report line for COGS', () => {
    const { links } = run({ ...january, view: 'cogs' })
    expect(links.cogs('shipments', 'Samples', A, 0)).toBe(
      `/transactions?from=2027-01-01&to=${TODAY}&item=${A}&type=consume&line=Samples`
    )
    expect(links.cogs('adjustments', 'Samples', null, 0)).toBe(
      `/transactions?from=2027-01-01&to=${TODAY}&type=adjust&line=Samples`
    )
    expect(links.cogs('costChange', 'Cost change', A, 0)).toBeNull()
  })

  it('is only there for a zero when something is behind it', () => {
    const { links } = run({ ...january, view: 'movement' })
    expect(links.movement(C, 'adjustments', 0)).not.toBeNull() // +5 and -5
    expect(links.movement(C, 'used', 0)).toBeNull()
    expect(links.balance(D, 0)).toBeNull()
  })

  it('is not there for a line that filters made smaller, but it is for its items', () => {
    const { links } = run({ ...january, view: 'cogs', source: 'Amazon' }) // only B
    expect(links.cogs('shipments', 'STEM, (all)', null, 0)).toBeNull()
    expect(links.cogs('shipments', 'STEM, (all)', B, 0)).not.toBeNull()
    // Only B is on this line, so nothing is missing
    expect(links.cogs('adjustments', 'Unclassified', null, 0)).not.toBeNull()
  })
})

// ---- The "Report line" filter ------------------------------------------------

describe('the report line filter', () => {
  const found = (line: string) =>
    TRANSACTIONS.filter((t) => matchesCondition(reportLineCondition(line, DATA)!, t)).map((t) => t.id)

  it('lists every line in use, then Unclassified', () => {
    expect(listReportLines(DATA)).toEqual(['Count', 'Samples', 'STEM, (all)', 'Unclassified'])
  })

  it('finds each shipment and adjustment on one line, and never a receipt or return', () => {
    const all = listReportLines(DATA).flatMap(found)
    const expected = TRANSACTIONS.filter((t) => ['consume', 'adjust'].includes(t.transaction_type)).map((t) => t.id)
    expect(all.sort()).toEqual(expected.sort())
  })

  it('agrees with lib/reports.ts for every kind of transaction', () => {
    // One transaction at a time, so nothing can hide behind another one
    for (const type of ['receive', 'return', 'consume', 'adjust']) {
      for (const kitTypeId of [null, STEM, PLAIN]) {
        for (const reasonId of [null, SAMPLES, COUNT]) {
          const t = move(A, '2027-01-05', -1, type, kitTypeId, reasonId)
          const { reports } = buildPeriodReports({
            ...DATA, transactions: [t], today: TODAY, periods: [{ start: '2027-01-01', end: '2027-01-31' }],
          })
          const { shipments, adjustments } = reports![0].cogs
          const reported = [...shipments.lines, ...adjustments.lines].map((line) => line.reportLine)
          const matching = listReportLines(DATA).filter((line) => matchesCondition(reportLineCondition(line, DATA)!, t))
          expect(matching).toEqual(reported)
          expect(reportLineOf(t, DATA)).toBe(reported[0] ?? null)
        }
      }
    }
  })

  it('refuses a line that does not exist', () => {
    expect(reportLineCondition('Gone', DATA)).toBeNull()
    expect(reportLineCondition('samples', DATA)).toBeNull()
    expect(reportLineCondition('Unclassified', { kitTypes: [], reasons: [] })).not.toBeNull()
  })
})

it('has no links at all for a user who cannot open the Transaction Log', () => {
  const every = [
    NO_REPORT_LINKS.balance(A, 0),
    ...MOVEMENT_COLUMNS.map(({ key }) => NO_REPORT_LINKS.movement(A, key, 0)),
    ...(['shipments', 'adjustments', 'costChange'] as const).flatMap((section) =>
      [A, null].map((itemId) => NO_REPORT_LINKS.cogs(section, 'STEM', itemId, 0))),
  ]
  expect(every.every((href) => href === null)).toBe(true)
})
