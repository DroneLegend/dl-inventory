// Tests for the report settings: the first month of the fiscal year, the start
// date, the default comparison and the decimals. Run with: npm test

import { describe, expect, it } from 'vitest'
import { formatDollars } from './inventory-value'
import { buildReportExport, type FinishedReport } from './report-export'
import { buildFilterOptions } from './report-filters'
import { roundingNote, startDateNote } from './report-notes'
import {
  buildReportsHref, changeFiscal, choicesToQuery, defaultChoices, parseReportSearch, periodContaining, periodHeading,
  periodText, readPeriod, toRawParams, type RawSearchParams, type StartChoices,
} from './report-periods'
import { checkSettings, draftOf, FIRST_SETTINGS, type ReportSettings } from './report-settings'
import { isChanged, openAddress, queryForToday, type SavedReport } from './saved-reports'

const TODAY = '2026-12-26'
const paramsOf = (query: string) => toRawParams(new URLSearchParams(query))

// "2026-07-01..2026-09-30" for each period of an address
function periodsOf(query: string, today = TODAY) {
  const { periods, errors } = parseReportSearch(paramsOf(query), today)
  expect(errors).toEqual([])
  return periods.map(({ start, end }) => `${start}..${end}`)
}
const headingOf = (type: 'quarter' | 'year', text: string, fiscal: number) => {
  const { period } = readPeriod(type, text, fiscal)
  return periodHeading(type, period!, fiscal)
}

// ---- First month of the fiscal year ------------------------------------------

describe('first month of the fiscal year', () => {
  it('changes nothing with January', () => {
    for (let month = 0; month < 36; month++) {
      const date = new Date(Date.UTC(2025, month, 15)).toISOString().slice(0, 10)
      const [year, number] = [date.slice(0, 4), Math.ceil(Number(date.slice(5, 7)) / 3)]
      const quarter = periodContaining('quarter', date)
      expect(periodContaining('quarter', date, 1)).toEqual(quarter)
      expect(quarter.start).toBe(`${year}-${String(number * 3 - 2).padStart(2, '0')}-01`)
      expect(periodText('quarter', quarter, 1)).toBe(`${year}-Q${number}`)
      expect(periodContaining('year', date, 1)).toEqual({ start: `${year}-01-01`, end: `${year}-12-31` })
    }
    expect(headingOf('quarter', '2026-Q4', 1)).toEqual({ name: 'Q4 2026', dates: 'Oct 1 to Dec 31' })
    expect(headingOf('year', '2026', 1)).toEqual({ name: '2026', dates: 'Jan 1 to Dec 31' })
    const { choices } = parseReportSearch({ type: 'quarter', fiscal: '1' }, TODAY)
    expect(buildReportsHref(choices)).toBe('/reports?view=value&mode=periods&type=quarter&compare=previous&count=2&period=2026-Q4')
  })

  it('starts Q1 with this month, and names the year after its end', () => {
    expect(readPeriod('year', '2027', 7).period).toEqual({ start: '2026-07-01', end: '2027-06-30' })
    expect(readPeriod('year', '2027', 10).period).toEqual({ start: '2026-10-01', end: '2027-09-30' })
    expect(readPeriod('quarter', '2027-Q1', 7).period).toEqual({ start: '2026-07-01', end: '2026-09-30' })
    expect(readPeriod('quarter', '2027-Q4', 7).period).toEqual({ start: '2027-04-01', end: '2027-06-30' })
    expect(readPeriod('quarter', '2027-Q1', 10).period).toEqual({ start: '2026-10-01', end: '2026-12-31' })
    expect(readPeriod('quarter', '2027-Q2', 10).period).toEqual({ start: '2027-01-01', end: '2027-03-31' })
  })

  it('reads back what it writes, for every first month', () => {
    for (let fiscal = 1; fiscal <= 12; fiscal++) {
      for (let month = 0; month < 24; month++) {
        const date = new Date(Date.UTC(2026, month, 28)).toISOString().slice(0, 10)
        for (const type of ['quarter', 'year'] as const) {
          const period = periodContaining(type, date, fiscal)
          expect(period.start <= date && date <= period.end).toBe(true)
          expect(readPeriod(type, periodText(type, period, fiscal), fiscal).period).toEqual(period)
        }
      }
    }
  })

  it('names the periods, always with the years of their dates', () => {
    expect(headingOf('year', '2027', 7)).toEqual({ name: 'Fiscal year 2027', dates: 'Jul 1, 2026 to Jun 30, 2027' })
    expect(headingOf('quarter', '2027-Q1', 7)).toEqual({ name: 'Q1 of fiscal year 2027', dates: 'Jul 1, 2026 to Sep 30, 2026' })
    expect(headingOf('quarter', '2027-Q2', 10)).toEqual({ name: 'Q2 of fiscal year 2027', dates: 'Jan 1, 2027 to Mar 31, 2027' })
  })

  it('compares with previous periods and earlier years', () => {
    expect(periodsOf('type=quarter&fiscal=7&count=3')).toEqual([
      '2026-04-01..2026-06-30', '2026-07-01..2026-09-30', '2026-10-01..2026-12-31',
    ])
    expect(periodsOf('type=quarter&fiscal=10&compare=earlier&period=2027-Q1')).toEqual([
      '2025-10-01..2025-12-31', '2026-10-01..2026-12-31',
    ])
    expect(periodsOf('type=year&fiscal=7')).toEqual(['2025-07-01..2026-06-30', '2026-07-01..2027-06-30'])
    // A month that does not start a calendar quarter
    expect(periodsOf('type=quarter&fiscal=2&count=1')).toEqual(['2026-11-01..2027-01-31'])
  })

  it('stays in the address, only for quarters and years', () => {
    const { choices } = parseReportSearch(paramsOf('type=year&fiscal=10'), TODAY)
    expect(choicesToQuery(choices).toString()).toBe('view=value&mode=periods&type=year&compare=previous&count=2&period=2027&fiscal=10')
    expect(choicesToQuery({ ...choices, type: 'month', periods: ['2026-12'] }).has('fiscal')).toBe(false)
  })

  it('refuses a wrong value', () => {
    const errorsOf = (params: RawSearchParams) => parseReportSearch(params, TODAY).errors
    for (const fiscal of ['0', '13', '07', '7.0', '', 'July', '-1']) {
      expect(errorsOf({ type: 'year', fiscal })).toEqual(['The page address has an unknown first month of the fiscal year.'])
    }
    expect(errorsOf({ type: 'year', fiscal: ['7', '7'] })).toEqual(['The page address has more than one first month of the fiscal year.'])
    for (const params of [{ fiscal: '7' }, { type: 'month', fiscal: '7' }, { mode: 'dates', fiscal: '7' }]) {
      expect(errorsOf(params)).toEqual(['The page address has a first month of the fiscal year, which these choices do not use.'])
    }
    expect(errorsOf({ type: 'quarter', fiscal: '7', period: '2027-Q3' })).toEqual(['Period: Q3 of fiscal year 2027 is in the future.'])
  })

  it('gives the periods in the form their new names', () => {
    // October to December stays October to December
    expect(changeFiscal('quarter', ['2026-Q4', '2026-Q3', ''], 1, 7)).toEqual(['2027-Q2', '2027-Q1', ''])
    expect(changeFiscal('quarter', ['2027-Q2'], 7, 1)).toEqual(['2026-Q4'])
    expect(changeFiscal('month', ['2026-12'], 1, 7)).toEqual(['2026-12'])
  })
})

describe('saved reports with a fiscal year', () => {
  const saved = (query: string): SavedReport => ({
    id: 'r1', name: 'Year', query, savedOn: '2026-12-26', isRelative: true, isShared: false, isOwn: true, ownerName: 'A',
  })
  const openOn = (query: string, today: string) => {
    const result = queryForToday(saved(query), today)
    if (result.query === null) throw new Error(result.errors.join(' '))
    return { query: result.query, periods: periodsOf(result.query, today), sort: parseReportSearch(paramsOf(result.query), today).choices.sort }
  }

  it('moves at the start of a fiscal year, not of a calendar year', () => {
    expect(openOn('type=year&fiscal=7', '2027-06-30').periods).toEqual(['2025-07-01..2026-06-30', '2026-07-01..2027-06-30'])
    expect(openOn('type=year&fiscal=7', '2027-07-01').periods).toEqual(['2026-07-01..2027-06-30', '2027-07-01..2028-06-30'])
    expect(openOn('type=year&fiscal=7', '2027-07-01').query).toContain('period=2028&fiscal=7')
    expect(openOn('type=quarter&fiscal=10&count=1', '2027-01-01').periods).toEqual(['2027-01-01..2027-03-31'])
    expect(openOn('type=quarter&fiscal=2&count=1', '2027-01-31').periods).toEqual(['2026-11-01..2027-01-31'])
    expect(openOn('type=quarter&fiscal=2&count=1', '2027-02-01').periods).toEqual(['2027-02-01..2027-04-30'])
  })

  it('moves earlier years, chosen periods and the sorting along', () => {
    const earlier = openOn('type=quarter&fiscal=7&compare=earlier&sort=units_desc_2025-10-01..2025-12-31', '2027-01-15')
    expect(earlier.periods).toEqual(['2026-01-01..2026-03-31', '2027-01-01..2027-03-31'])
    expect(earlier.sort).toEqual({ key: 'units', direction: 'desc', period: '2026-01-01..2026-03-31' })
    expect(openOn('type=year&fiscal=10&compare=choose&period=2027&period=2025', '2027-10-01').periods)
      .toEqual(['2025-10-01..2026-09-30', '2027-10-01..2028-09-30'])
  })

  it('sees another first month as a change', () => {
    const data = { items: [], productLines: [], kitTypes: [], bomItems: [] }
    const changed = (query: string) =>
      isChanged(saved('type=quarter&fiscal=7'), parseReportSearch(paramsOf(query), TODAY).choices, buildFilterOptions(data), TODAY)
    expect(changed('type=quarter&fiscal=7')).toBe(false)
    expect(changed('type=quarter')).toBe(true) // the same months, but other names
  })
})

// ---- Default comparison ------------------------------------------------------

describe('default comparison', () => {
  const start: StartChoices = { type: 'quarter', compare: 'earlier', count: 3, fiscal: 7 }
  const open = (params: RawSearchParams) => parseReportSearch(params, TODAY, start)

  it('is used without values, and by Reset', () => {
    for (const params of [{}, { view: 'value' }] as RawSearchParams[]) {
      const { choices, periods, errors } = open(params)
      expect(errors).toEqual([])
      expect(choices).toEqual(defaultChoices(TODAY, start))
      expect(choicesToQuery(choices).toString())
        .toBe('view=value&mode=periods&type=quarter&compare=earlier&count=3&period=2027-Q2&fiscal=7')
      expect(periods.at(-1)).toEqual({ start: '2026-10-01', end: '2026-12-31' })
    }
    expect(openAddress({}, { reports: [], defaultId: null }, TODAY)).toMatchObject({ type: 'show' })
  })

  it('is not used if the address says anything about the periods', () => {
    const addresses: RawSearchParams[] = [
      { mode: 'periods' }, { mode: 'dates' }, { type: 'quarter' }, { type: 'year' }, { compare: 'previous' }, { count: '2' },
      { period: '2026-11' }, { mode: 'dates', date: '2026-12-01' }, { date: '2026-12-01' }, { type: 'week', count: '4' },
    ]
    for (const params of addresses) expect(open(params)).toEqual(parseReportSearch(params, TODAY))
  })

  it('starts as before with the first settings', () => {
    expect(defaultChoices(TODAY, FIRST_SETTINGS.start)).toEqual(defaultChoices(TODAY))
    // A month, day or week has no fiscal year
    expect(defaultChoices(TODAY, { ...start, type: 'month' }).fiscal).toBe(1)
  })
})

// ---- Reporting start date ----------------------------------------------------

describe('reporting start date', () => {
  const NOTE = 'Reporting starts on January 1, 2027. Earlier periods can have missing costs.'
  const note = (start: string, date: string | null = '2027-01-01') => startDateNote([{ start: '2027-05-01' }, { start }], date)

  it('shows one note if a period starts before it', () => {
    expect(note('2026-12-31')).toBe(NOTE)
    expect(note('2027-01-01')).toBeNull()
    expect(note('2027-01-02')).toBeNull()
    expect(note('2020-01-01', null)).toBeNull()
    expect(note('2026-01-01', '2026-02-15')).toContain('February 15, 2026')
  })

  it('is one row in the export, above the table', () => {
    const report: FinishedReport = {
      kind: 'value', ranges: [], columns: [],
      view: { rows: [], totals: [], totalChange: null, notes: [], partlyKnownSkus: [] },
    }
    const plain = buildReportExport(report, 'now').rows
    const rows = buildReportExport({ ...report, startNote: NOTE }, 'now').rows
    expect(rows[3]).toEqual({ type: 'text', cells: [{ kind: 'text', value: NOTE }] })
    expect(rows.filter((_, i) => i !== 3)).toEqual(plain)
  })
})

// ---- Decimals ----------------------------------------------------------------

describe('decimals of dollar amounts', () => {
  it('rounds to whole dollars', () => {
    const cases: [number, string][] = [
      [1234.56, '$1,235'], [1234.49, '$1,234'], [0.5, '$1'], [2.5, '$3'], [-1234.56, '-$1,235'], [-0.5, '-$1'],
      [0, '$0'], [-0, '$0'], [0.49, '<$1'], [0.01, '<$1'], [-0.49, '-<$1'], [-0.01, '-<$1'],
      [0.1 + 0.2 - 0.3, '$0'], // a leftover of the calculation, not an amount
    ]
    for (const [amount, text] of cases) expect([amount, formatDollars(amount, false, 0)]).toEqual([amount, text])
    expect(formatDollars(12.4, true, 0)).toBe('+$12')
    expect(formatDollars(0.2, true, 0)).toBe('<$1')
    expect(formatDollars(0, true, 0)).toBe('$0')
  })

  it('rounds a total from the exact amounts', () => {
    const amounts = [0.4, 0.4, 0.4]
    expect(amounts.map((amount) => formatDollars(amount, false, 0))).toEqual(['<$1', '<$1', '<$1'])
    expect(formatDollars(amounts.reduce((total, amount) => total + amount, 0), false, 0)).toBe('$1')
    expect(formatDollars(1.4 + 1.4, false, 0)).toBe('$3') // $1 + $1 on the screen
  })

  it('says so, only if there are amounts', () => {
    const report = (kind: 'value' | 'movement', show: 'both' | 'units', columns: string[]) =>
      ({ kind, layout: { show, columns, periodIds: [] } }) as unknown as FinishedReport
    expect(roundingNote(report('value', 'both', ['units', 'value']), 0)).toContain('whole dollars')
    expect(roundingNote(report('value', 'both', ['units', 'value']), 2)).toBeNull()
    expect(roundingNote(report('value', 'both', ['units', 'unitCost']), 0)).toBeNull()
    expect(roundingNote(report('movement', 'both', ['closing']), 0)).toContain('whole dollars')
    expect(roundingNote(report('movement', 'units', ['closing']), 0)).toBeNull()
  })
})

// ---- The form in Settings ----------------------------------------------------

describe('checking the settings', () => {
  const draft = draftOf(FIRST_SETTINGS)

  it('reads back what the form shows', () => {
    const other: ReportSettings = { start: { type: 'year', compare: 'earlier', count: 12, fiscal: 10 }, startDate: null, decimals: 0 }
    expect(checkSettings(draft).settings).toEqual(FIRST_SETTINGS)
    expect(checkSettings(draftOf(other)).settings).toEqual(other)
  })

  it('refuses every wrong value', () => {
    const wrong: [string, unknown][] = [
      ['fiscal', '13'], ['fiscal', ''], ['fiscal', 7], ['startDate', '2027-02-30'], ['startDate', '0206-01-01'], ['startDate', null],
      ['type', 'custom'], ['compare', 'choose'], ['count', '0'], ['count', '2.5'], ['decimals', '1'], ['decimals', 0],
    ]
    for (const [key, value] of wrong) expect([key, value, checkSettings({ ...draft, [key]: value }).settings]).toEqual([key, value, null])
  })
})
