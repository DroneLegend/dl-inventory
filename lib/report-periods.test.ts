// Tests for reading the report address and building periods. Run with: npm test

import { describe, expect, it } from 'vitest'
import { NO_FILTERS } from './report-filters'
import {
  buildExportHref,
  buildPeriods,
  buildReportsHref,
  defaultChoices,
  parseReportSearch,
  periodHeading,
  type RawSearchParams,
} from './report-periods'

const TODAY = '2026-12-24' // a Thursday
const parse = (params: RawSearchParams, today = TODAY) => parseReportSearch(params, today)

// "start..end" of each period, which is easier to read
const list = (periods: { start: string; end: string }[]) => periods.map((p) => `${p.start}..${p.end}`)

// A refused address must give a message and nothing to report on
function expectRefused(params: RawSearchParams, message: string) {
  const { periods, dates, errors } = parse(params)
  expect(errors).toEqual([message])
  expect({ periods, dates }).toEqual({ periods: [], dates: [] })
}

describe('defaults', () => {
  it('opens with this month and the previous month', () => {
    const result = parse({})
    expect(result.choices).toEqual(defaultChoices(TODAY))
    expect(result.choices).toMatchObject({ view: 'value', mode: 'periods', type: 'month', compare: 'previous', count: '2' })
    expect(list(result.periods)).toEqual(['2026-11-01..2026-11-30', '2026-12-01..2026-12-31'])
    expect(result.errors).toEqual([])
  })

  it('uses today and the end of last month for balances on dates', () => {
    expect(parse({ mode: 'dates' })).toMatchObject({
      periods: [], dates: ['2026-11-30', '2026-12-24'], errors: [],
    })
    // Across a year end, and at the end of February in a leap year
    expect(parse({ mode: 'dates' }, '2027-01-05').dates).toEqual(['2026-12-31', '2027-01-05'])
    expect(parse({ mode: 'dates' }, '2028-03-31').dates).toEqual(['2028-02-29', '2028-03-31'])
  })

  it('uses the current period of every type', () => {
    const current = (type: string) => list(parse({ type, count: '1' }).periods)
    expect(current('day')).toEqual(['2026-12-24..2026-12-24'])
    expect(current('week')).toEqual(['2026-12-20..2026-12-26'])
    expect(current('month')).toEqual(['2026-12-01..2026-12-31'])
    expect(current('quarter')).toEqual(['2026-10-01..2026-12-31'])
    expect(current('year')).toEqual(['2026-01-01..2026-12-31'])
    expect(current('custom')).toEqual(['2026-12-01..2026-12-24'])
  })

  it('starts "Periods I choose" with the current period and the one before', () => {
    expect(list(parse({ compare: 'choose' }).periods)).toEqual([
      '2026-11-01..2026-11-30', '2026-12-01..2026-12-31',
    ])
  })
})

describe('reading the address', () => {
  it('reads a period of every type', () => {
    const read = (type: string, period: string) => list(parse({ type, period, count: '1' }).periods)
    expect(read('day', '2026-05-04')).toEqual(['2026-05-04..2026-05-04'])
    expect(read('week', '2026-05-06')).toEqual(['2026-05-03..2026-05-09'])
    expect(read('month', '2026-05')).toEqual(['2026-05-01..2026-05-31'])
    expect(read('quarter', '2026-Q2')).toEqual(['2026-04-01..2026-06-30'])
    expect(read('year', '2025')).toEqual(['2025-01-01..2025-12-31'])
    expect(read('custom', '2026-05-04..2026-06-10')).toEqual(['2026-05-04..2026-06-10'])
  })

  it('reads each comparison, oldest first', () => {
    expect(list(parse({ compare: 'previous', period: '2026-05', count: '3' }).periods)).toEqual([
      '2026-03-01..2026-03-31', '2026-04-01..2026-04-30', '2026-05-01..2026-05-31',
    ])
    expect(list(parse({ compare: 'earlier', period: '2026-05', count: '3' }).periods)).toEqual([
      '2024-05-01..2024-05-31', '2025-05-01..2025-05-31', '2026-05-01..2026-05-31',
    ])
    expect(list(parse({ compare: 'choose', period: ['2026-05', '2024-01', '2025-12'] }).periods)).toEqual([
      '2024-01-01..2024-01-31', '2025-12-01..2025-12-31', '2026-05-01..2026-05-31',
    ])
    expect(parse({ compare: 'choose', period: '2026-05' }).periods).toHaveLength(1)
  })

  it('orders overlapping custom periods by their end, because values are those at the end', () => {
    const period = ['2026-01-01..2026-11-30', '2026-06-01..2026-06-30']
    expect(list(parse({ type: 'custom', compare: 'choose', period }).periods)).toEqual([
      '2026-06-01..2026-06-30', '2026-01-01..2026-11-30',
    ])
  })

  it('sorts dates', () => {
    expect(parse({ mode: 'dates', date: ['2026-12-01', '2026-01-30', TODAY] }).dates).toEqual([
      '2026-01-30', '2026-12-01', TODAY,
    ])
    expect(parse({ mode: 'dates', date: '2026-01-30' }).dates).toEqual(['2026-01-30'])
  })

  it('refuses unknown options', () => {
    expectRefused({ mode: 'table' }, 'The page address has an unknown mode.')
    expectRefused({ type: 'decade' }, 'The page address has an unknown period type.')
    expectRefused({ compare: 'toString' }, 'The page address has an unknown comparison.')
    expectRefused({ type: '' }, 'The page address has an unknown period type.')
  })

  it('refuses repeated values where only one makes sense', () => {
    expectRefused({ mode: ['dates', 'periods'] }, 'The page address has more than one mode.')
    expectRefused({ type: ['month', 'year'] }, 'The page address has more than one period type.')
    expectRefused({ count: ['2', '3'] }, 'The page address has more than one number of periods.')
    expectRefused(
      { period: ['2026-05', '2026-04'] },
      'The page address has more than one period. Choose one period to compare.'
    )
  })

  it('refuses the same period or date twice', () => {
    expectRefused(
      { compare: 'choose', period: ['2026-05', '2026-05'] },
      'Period 2: May 2026 is chosen more than once.'
    )
    // Two days of the same week
    expectRefused(
      { compare: 'choose', type: 'week', period: ['2026-05-04', '2026-05-05'] },
      'Period 2: Week of May 3, 2026 is chosen more than once.'
    )
    // Both have not ended, so both would show December 1 up to today
    expectRefused(
      { compare: 'choose', type: 'custom', period: ['2026-12-01..2026-12-30', '2026-12-01..2026-12-31'] },
      'Period 2: Dec 1, 2026 to Dec 31, 2026 is chosen more than once.'
    )
    expectRefused(
      { mode: 'dates', date: ['2026-05-04', '2026-05-04'] },
      'Date 2: May 4, 2026 is chosen more than once.'
    )
  })

  it('refuses values that the choices do not use', () => {
    expectRefused({ date: '2026-05-04' }, 'The page address has a date, which these choices do not use.')
    expectRefused({ mode: 'dates', count: '3' }, 'The page address has a number of periods, which these choices do not use.')
  })

  it('refuses badly formed periods and dates', () => {
    for (const period of ['2026-13', '2026-00', '2026', '26-05', '', 'May 2026']) {
      expectRefused({ period }, 'Period: Choose a month and a 4-digit year.')
    }
    expectRefused({ type: 'quarter', period: '2026-Q5' }, 'Period: Choose a quarter and a 4-digit year.')
    expectRefused({ type: 'year', period: '26' }, 'Period: Enter a 4-digit year.')
    expectRefused({ type: 'day', period: '2026-02-30' }, 'Period: That date does not exist on the calendar.')
    expectRefused({ type: 'custom', period: '2026-05-04' }, 'Period: End date: Pick a valid date (YYYY-MM-DD).')
    expectRefused(
      { type: 'custom', period: '2026-05-04..2026-05-03' },
      'Period: The start date must be on or before the end date.'
    )
    expectRefused({ mode: 'dates', date: ['2026-05-04', ''] }, 'Date 2: Pick a valid date (YYYY-MM-DD).')
  })

  it('accepts 1 to 12 periods', () => {
    const message = 'The number of periods must be a whole number from 1 to 12.'
    for (const count of ['0', '13', '-1', '1.5', '1e1', 'two', '']) expectRefused({ count }, message)
    expect(parse({ count: '1' }).periods).toHaveLength(1)
    expect(parse({ count: '12' }).periods).toHaveLength(12)

    const months = Array.from({ length: 13 }, (_, i) => `${2010 + i}-01`)
    expectRefused({ compare: 'choose', period: months }, 'Choose from 1 to 12 periods.')
    expect(parse({ compare: 'choose', period: months.slice(1) }).periods).toHaveLength(12)

    const dates = months.map((month) => `${month}-01`)
    expectRefused({ mode: 'dates', date: dates }, 'Choose from 1 to 12 dates.')
    expect(parse({ mode: 'dates', date: dates.slice(1) }).dates).toHaveLength(12)
  })

  it('refuses future choices, and keeps a period that has started', () => {
    expectRefused({ period: '2027-01' }, 'Period: January 2027 is in the future.')
    expectRefused({ type: 'day', period: '2026-12-25' }, 'Period: Dec 25, 2026 is in the future.')
    expectRefused({ type: 'week', period: '2026-12-27' }, 'Period: Week of Dec 27, 2026 is in the future.')
    expectRefused(
      { compare: 'choose', type: 'quarter', period: ['2026-Q4', '2027-Q1'] },
      'Period 2: Q1 2027 is in the future.'
    )
    expectRefused({ mode: 'dates', date: '2026-12-25' }, 'Date 1: Dec 25, 2026 is in the future.')
    expect(list(parse({ type: 'custom', period: '2026-12-20..2027-01-10', count: '1' }).periods)).toEqual([
      '2026-12-20..2027-01-10',
    ])
  })

  it('refuses dates that go back too far', () => {
    expectRefused({ type: 'year', period: '0026' }, 'Period: The earliest date is Jan 1, 2000.')
    expectRefused({ mode: 'dates', date: '1999-12-31' }, 'Date 1: The earliest date is Jan 1, 2000.')
    expectRefused(
      { type: 'year', period: '2005', count: '12' },
      'These periods go back too far. The earliest date is Jan 1, 2000.'
    )
    expectRefused(
      { type: 'custom', period: '2026-01-01..9999-12-31', count: '12' },
      'These periods go back too far. The earliest date is Jan 1, 2000.'
    )
  })

  it('keeps refused values, so the form can show them', () => {
    expect(parse({ period: '2026-13', count: '99' }).choices).toMatchObject({ periods: ['2026-13'], count: '99' })
  })

  it('survives a trip through the page address', () => {
    const addresses: RawSearchParams[] = [
      {},
      { mode: 'dates', date: ['2026-12-01', '2026-01-30'] },
      { type: 'quarter', compare: 'earlier', period: '2026-Q2', count: '4' },
      { view: 'movement', type: 'week', period: '2026-05-06', count: '3' },
      { type: 'custom', compare: 'choose', period: ['2026-01-05..2026-02-03', '2025-01-05..2025-02-03'] },
    ]
    for (const address of addresses) {
      const before = parse(address)
      const query = new URL(buildReportsHref(before.choices), 'https://example.com').searchParams
      const params: RawSearchParams = {}
      for (const key of Array.from(query.keys())) params[key] = query.getAll(key)
      expect(before.errors).toEqual([])
      expect(parse(params)).toEqual(before)
    }
  })
})

describe('view', () => {
  it('means Inventory value when it is missing, so old bookmarks still work', () => {
    const old = { mode: 'periods', type: 'month', compare: 'previous', count: '3', period: '2026-05' }
    expect(parse(old)).toMatchObject({ choices: { view: 'value' }, errors: [] })
    expect(parse({ ...old, view: 'value' })).toEqual(parse(old))
  })

  it('reads the Movement view with the same periods', () => {
    const address = { type: 'quarter', compare: 'earlier', period: '2026-Q2', count: '4' }
    const movement = parse({ ...address, view: 'movement' })
    expect(movement).toMatchObject({ choices: { view: 'movement', mode: 'periods' }, errors: [] })
    expect(movement.periods).toEqual(parse(address).periods)
    expect(parse({ view: 'movement', mode: 'periods' }).errors).toEqual([])
  })

  it('reads the COGS view with the same periods', () => {
    const address = { type: 'week', compare: 'choose', period: ['2026-05-06', '2026-01-06'] }
    const cogs = parse({ ...address, view: 'cogs' })
    expect(cogs).toMatchObject({ choices: { view: 'cogs', mode: 'periods' }, errors: [] })
    expect(cogs.periods).toEqual(parse(address).periods)
    expect(buildReportsHref(cogs.choices)).toContain('view=cogs&mode=periods')
  })

  it('refuses the COGS view on dates, and returns the form to periods', () => {
    const address = { view: 'cogs', mode: 'dates', date: '2026-05-04' }
    expectRefused(
      address,
      'The COGS by report line view works with periods only. For balances on dates, choose the Inventory value view.'
    )
    expect(parse(address).choices).toMatchObject({ view: 'cogs', mode: 'periods', dates: ['2026-05-04'] })
  })

  it('refuses an unknown or repeated view', () => {
    expectRefused({ view: 'sales' }, 'The page address has an unknown view.')
    expectRefused({ view: '' }, 'The page address has an unknown view.')
    expectRefused({ view: ['value', 'movement'] }, 'The page address has more than one view.')
  })

  it('refuses the Movement view on dates, and returns the form to periods', () => {
    const address = { view: 'movement', mode: 'dates', date: ['2026-05-04', '2026-06-04'] }
    expectRefused(
      address,
      'The Movement view works with periods only. For balances on dates, choose the Inventory value view.'
    )
    expect(parse(address).choices).toMatchObject({ mode: 'periods', dates: address.date })
  })

  it('is written in the address', () => {
    const choices = defaultChoices(TODAY)
    expect(buildReportsHref(choices)).toBe(
      '/reports?view=value&mode=periods&type=month&compare=previous&count=2&period=2026-12'
    )
    expect(buildReportsHref({ ...choices, view: 'movement' })).toContain('view=movement&mode=periods')
  })

  it('has the same values in the address of an export', () => {
    const { choices } = parse({ mode: 'dates', date: ['2026-05-04', '2026-06-04'] })
    expect(buildExportHref(choices, 'csv')).toBe(
      '/reports/export?view=value&mode=dates&date=2026-05-04&date=2026-06-04&format=csv'
    )
  })
})

describe('building periods', () => {
  const month = { start: '2026-12-01', end: '2026-12-31' }

  it('ends months on the right day, also in a leap year', () => {
    const march = { start: '2028-03-01', end: '2028-03-31' }
    expect(list(buildPeriods('month', march, 'previous', 3))).toEqual([
      '2028-03-01..2028-03-31', '2028-02-01..2028-02-29', '2028-01-01..2028-01-31',
    ])
    const february = { start: '2028-02-01', end: '2028-02-29' }
    expect(list(buildPeriods('month', february, 'earlier', 2))[1]).toBe('2027-02-01..2027-02-28')
  })

  it('builds quarters and years', () => {
    const quarter = { start: '2027-01-01', end: '2027-03-31' }
    expect(list(buildPeriods('quarter', quarter, 'previous', 5))).toEqual([
      '2027-01-01..2027-03-31', '2026-10-01..2026-12-31', '2026-07-01..2026-09-30',
      '2026-04-01..2026-06-30', '2026-01-01..2026-03-31',
    ])
    expect(list(buildPeriods('quarter', quarter, 'earlier', 2))[1]).toBe('2026-01-01..2026-03-31')
    const year = { start: '2026-01-01', end: '2026-12-31' }
    for (const compare of ['previous', 'earlier'] as const) {
      expect(list(buildPeriods('year', year, compare, 2))[1]).toBe('2025-01-01..2025-12-31')
    }
  })

  it('builds 12 months across a year end', () => {
    const periods = buildPeriods('month', { start: '2026-05-01', end: '2026-05-31' }, 'previous', 12)
    expect(periods).toHaveLength(12)
    expect(list(periods).slice(4, 6)).toEqual(['2026-01-01..2026-01-31', '2025-12-01..2025-12-31'])
    expect(list(periods)[11]).toBe('2025-06-01..2025-06-30')
    expect(list(buildPeriods('month', month, 'previous', 12))[11]).toBe('2026-01-01..2026-01-31')
  })

  it('builds Sunday-to-Saturday weeks across a year end', () => {
    const { periods } = parse({ type: 'week', period: '2027-01-08', count: '3' }, '2027-01-08')
    expect(list(periods)).toEqual([
      '2026-12-20..2026-12-26', '2026-12-27..2027-01-02', '2027-01-03..2027-01-09',
    ])
  })

  it('uses the closest whole week in earlier years', () => {
    const week = { start: '2026-12-20', end: '2026-12-26' }
    expect(list(buildPeriods('week', week, 'earlier', 3))).toEqual([
      '2026-12-20..2026-12-26', '2025-12-21..2025-12-27', '2024-12-22..2024-12-28',
    ])
  })

  it('goes back day by day, and by year with February 29', () => {
    const day = { start: '2028-02-29', end: '2028-02-29' }
    expect(list(buildPeriods('day', { start: '2028-03-01', end: '2028-03-01' }, 'previous', 2))[1])
      .toBe('2028-02-29..2028-02-29')
    expect(list(buildPeriods('day', day, 'earlier', 5))).toEqual([
      '2028-02-29..2028-02-29', '2027-02-28..2027-02-28', '2026-02-28..2026-02-28',
      '2025-02-28..2025-02-28', '2024-02-29..2024-02-29',
    ])
  })

  it('builds custom ranges', () => {
    const range = { start: '2026-12-01', end: '2026-12-24' } // 24 days
    expect(list(buildPeriods('custom', range, 'previous', 3))).toEqual([
      '2026-12-01..2026-12-24', '2026-11-07..2026-11-30', '2026-10-14..2026-11-06',
    ])
    expect(list(buildPeriods('custom', range, 'earlier', 2))[1]).toBe('2025-12-01..2025-12-24')
    const acrossYears = { start: '2027-12-15', end: '2028-02-29' }
    expect(list(buildPeriods('custom', acrossYears, 'earlier', 2))[1]).toBe('2026-12-15..2027-02-28')
  })
})

it('names periods', () => {
  expect(periodHeading('month', { start: '2026-12-01', end: '2026-12-24' })).toEqual({
    name: 'December 2026', dates: 'Dec 1 to Dec 24',
  })
  expect(periodHeading('quarter', { start: '2026-10-01', end: '2026-12-31' })).toEqual({
    name: 'Q4 2026', dates: 'Oct 1 to Dec 31',
  })
  expect(periodHeading('year', { start: '2025-01-01', end: '2025-12-31' })).toEqual({
    name: '2025', dates: 'Jan 1 to Dec 31',
  })
  expect(periodHeading('week', { start: '2026-12-27', end: '2027-01-02' })).toEqual({
    name: 'Week of Dec 27, 2026', dates: 'Dec 27, 2026 to Jan 2, 2027',
  })
  expect(periodHeading('day', { start: '2026-12-24', end: '2026-12-24' })).toEqual({
    name: 'Dec 24, 2026', dates: null,
  })
  expect(periodHeading('custom', { start: '2026-12-01', end: '2026-12-24' })).toEqual({
    name: 'Dec 1, 2026 to Dec 24, 2026', dates: null,
  })
})

describe('filters, groups and hiding in the address', () => {
  it('works as before without them', () => {
    const { choices, errors } = parse({ view: 'value', mode: 'periods', type: 'month', compare: 'previous', count: '2', period: '2026-05' })
    expect(errors).toEqual([])
    expect(choices).toMatchObject({ filters: NO_FILTERS, group: 'item', hideEmpty: false })
    expect(buildReportsHref(choices)).toBe('/reports?view=value&mode=periods&type=month&compare=previous&count=2&period=2026-05')
  })

  it('writes and reads every value', () => {
    const choices = {
      ...defaultChoices(TODAY),
      filters: { line: ['l1', 'none'], kit: ['k1'], source: ['A & B', ''], item: ['i1', 'i2'], status: 'inactive' as const },
      group: 'source' as const,
      hideEmpty: true,
    }
    for (const mode of ['periods', 'dates'] as const) {
      const href = buildReportsHref({ ...choices, mode })
      const search = new URLSearchParams(href.split('?')[1])
      const params = Object.fromEntries(Array.from(search.keys()).map((key) => [key, search.getAll(key)]))
      const result = parse(params)
      expect(result.errors).toEqual([])
      expect(result.choices).toMatchObject({ mode, filters: choices.filters, group: 'source', hideEmpty: true })
      expect(buildExportHref({ ...choices, mode }, 'csv')).toContain('source=A+%26+B&source=&item=i1')
    }
  })

  it('keeps the filters in the COGS view, and leaves out groups and hiding', () => {
    const href = buildReportsHref({
      ...defaultChoices(TODAY), view: 'cogs', group: 'line', hideEmpty: true, filters: { ...NO_FILTERS, line: ['l1'] },
    })
    expect(href).toContain('line=l1')
    expect(href).not.toMatch(/group|hide/)
    expectRefused({ view: 'cogs', group: 'line' }, 'The page address has a grouping, which these choices do not use.')
    expectRefused({ view: 'cogs', hide: 'yes' }, 'The page address has a setting to hide empty items, which these choices do not use.')
  })

  it('asks for a choice when nothing is selected, and keeps the periods', () => {
    const href = buildReportsHref({ ...defaultChoices(TODAY), filters: { ...NO_FILTERS, kit: [] } })
    expect(href).toContain('empty=kit')
    expectRefused({ empty: 'kit' }, 'Choose at least one kit type.')
    expectRefused({ empty: 'line' }, 'Choose at least one product line.')
    const { choices } = parse({ empty: 'item', period: '2026-05', count: '3' })
    expect(choices).toMatchObject({ periods: ['2026-05'], count: '3', filters: { item: [] } })
  })

  it('refuses wrong and repeated values', () => {
    expectRefused({ status: 'old' }, 'The page address has an unknown status filter.')
    expectRefused({ status: ['active', 'inactive'] }, 'The page address has more than one status filter.')
    expectRefused({ group: 'kit' }, 'The page address has an unknown grouping.')
    expectRefused({ hide: '1' }, 'The page address has an unknown setting to hide empty items.')
    expectRefused({ line: ['a', 'a'] }, 'The page address has the same product line more than once.')
    expectRefused({ source: ['Amazon', ' amazon'] }, 'The page address has the same source more than once.')
    expectRefused({ empty: 'status' }, 'The page address has an unknown filter with nothing selected.')
    expectRefused({ empty: ['kit', 'kit'] }, 'The page address has the same filter with nothing selected more than once.')
    expectRefused(
      { empty: 'kit', kit: 'k1' },
      'The page address has a choice for kit type, and also says that nothing is selected.'
    )
  })
})
