// Tests for saved reports. Run with: npm test

import { describe, expect, it } from 'vitest'
import { buildReportExport } from './report-export'
import { buildReport } from './report-build'
import type { ReportData } from './report-data'
import { buildFilterOptions } from './report-filters'
import {
  buildExportHref, buildReportsHref, choicesToQuery, parseReportSearch, toRawParams, type RawSearchParams,
} from './report-periods'
import {
  checkQuery, checkReportName, copyName, DEFAULT_FAILED, isChanged, LIST_FAILED, NOT_AVAILABLE, openAddress,
  queryForToday, savedTitle, viewNameOf, type SavedReport, type SavedReportList,
} from './saved-reports'

// ---- Helpers -----------------------------------------------------------------

const paramsOf = (query: string) => toRawParams(new URLSearchParams(query))

const saved = (query: string, savedOn: string, fields: Partial<SavedReport> = {}): SavedReport => ({
  id: 'r1', name: 'Month end', query, savedOn, isRelative: true, isShared: false, isOwn: true, ownerName: 'A', ...fields,
})

// The periods (or dates) that a saved report shows on another day, and its sorting
function openOn(query: string, savedOn: string, today: string, isRelative = true) {
  const result = queryForToday({ query, savedOn, isRelative }, today)
  if (result.errors !== null) throw new Error(result.errors.join(' '))
  const { periods, dates, choices, errors } = parseReportSearch(paramsOf(result.query), today)
  expect(errors).toEqual([])
  return {
    periods: periods.map(({ start, end }) => `${start}..${end}`), dates, sort: choices.sort,
    chosen: choices.periods, query: result.query,
  }
}
const periodsOn = (query: string, savedOn: string, today: string) => openOn(query, savedOn, today).periods

// ---- Moving periods ----------------------------------------------------------

describe('periods that update automatically', () => {
  it('moves a month, also across the end of a year', () => {
    expect(periodsOn('type=month&period=2026-12', '2026-12-26', '2027-01-03'))
      .toEqual(['2026-12-01..2026-12-31', '2027-01-01..2027-01-31'])
  })

  it('keeps last month as last month', () => {
    expect(periodsOn('type=month&period=2026-11&count=1', '2026-12-26', '2027-01-03')).toEqual(['2026-12-01..2026-12-31'])
    expect(periodsOn('type=month&period=2026-11&count=1', '2026-12-26', '2028-03-01')).toEqual(['2028-02-01..2028-02-29'])
  })

  it('moves days', () => {
    expect(periodsOn('type=day&period=2026-12-30&count=2', '2026-12-31', '2027-01-02'))
      .toEqual(['2026-12-31..2026-12-31', '2027-01-01..2027-01-01'])
  })

  it('moves weeks from Sunday to Saturday', () => {
    // December 26, 2026 is a Saturday, so the next day is in another week
    const query = 'type=week&period=2026-12-23&count=1'
    expect(periodsOn(query, '2026-12-26', '2026-12-26')).toEqual(['2026-12-20..2026-12-26'])
    expect(periodsOn(query, '2026-12-26', '2026-12-27')).toEqual(['2026-12-27..2027-01-02'])
    expect(periodsOn(query, '2026-12-20', '2026-12-26')).toEqual(['2026-12-20..2026-12-26'])
    expect(periodsOn(query, '2026-12-26', '2027-01-10')).toEqual(['2027-01-10..2027-01-16'])
  })

  it('moves quarters and years', () => {
    expect(periodsOn('type=quarter&period=2026-Q4', '2026-12-26', '2027-04-01'))
      .toEqual(['2027-01-01..2027-03-31', '2027-04-01..2027-06-30'])
    expect(periodsOn('type=year&period=2025&count=1', '2026-12-31', '2027-01-01')).toEqual(['2026-01-01..2026-12-31'])
  })

  it('moves nothing on the same day, or later in the same period', () => {
    const { query } = openOn('type=month&period=2026-12', '2026-12-26', '2026-12-26')
    expect(openOn(query, '2026-12-01', '2026-12-31').query).toBe(query)
  })

  it('counts from the last day of a month', () => {
    expect(periodsOn('type=month&period=2027-01&count=1', '2027-01-31', '2027-02-01')).toEqual(['2027-02-01..2027-02-28'])
    expect(periodsOn('type=month&period=2027-01&count=1', '2027-01-31', '2027-01-31')).toEqual(['2027-01-01..2027-01-31'])
  })

  it('moves earlier years and chosen periods', () => {
    expect(periodsOn('type=month&compare=earlier&period=2026-12&count=3', '2026-12-26', '2027-02-10'))
      .toEqual(['2025-02-01..2025-02-28', '2026-02-01..2026-02-28', '2027-02-01..2027-02-28'])
    expect(periodsOn('type=month&compare=choose&period=2026-12&period=2025-06', '2026-12-26', '2027-01-10'))
      .toEqual(['2025-07-01..2025-07-31', '2027-01-01..2027-01-31'])
  })

  it('handles February 29', () => {
    // From February 29 to March 1, compared with the year before
    expect(periodsOn('type=day&compare=earlier&period=2028-02-29', '2028-02-29', '2028-03-01'))
      .toEqual(['2027-03-01..2027-03-01', '2028-03-01..2028-03-01'])
    // To February 29: the year before has none, so it is February 28
    expect(periodsOn('type=day&compare=earlier&period=2028-02-28', '2028-02-28', '2028-02-29'))
      .toEqual(['2027-02-28..2027-02-28', '2028-02-29..2028-02-29'])
    expect(periodsOn('type=month&period=2028-02&count=1', '2028-02-29', '2029-02-28')).toEqual(['2029-02-01..2029-02-28'])
  })

  it('moves the period in the sorting along', () => {
    const sortOf = (query: string, savedOn: string, today: string) => openOn(query, savedOn, today).sort
    expect(sortOf('type=month&period=2026-12&sort=units_desc_2026-11-01..2026-11-30', '2026-12-26', '2027-03-01'))
      .toEqual({ key: 'units', direction: 'desc', period: '2027-02-01..2027-02-28' })
    expect(sortOf('type=month&compare=choose&period=2026-12&period=2025-06&sort=value_asc_2025-06-01..2025-06-30', '2026-12-26', '2027-01-10'))
      .toEqual({ key: 'value', direction: 'asc', period: '2025-07-01..2025-07-31' })
    // A column without a period stays as it is
    expect(sortOf('sort=name_desc&period=2026-12', '2026-12-26', '2027-01-10')).toEqual({ key: 'name', direction: 'desc', period: null })
  })

  it('finds the sorted week again in an earlier year', () => {
    // The weeks of earlier years do not move by the same number of days, so the
    // sorting must follow the column and not the date. Try every week of 2 years.
    for (let week = 0; week < 104; week++) {
      const today = new Date(Date.UTC(2026, 11, 26 + week * 7)).toISOString().slice(0, 10)
      const { sort, periods } = openOn(
        'type=week&compare=earlier&period=2026-12-26&count=3&sort=units_desc_2024-12-22..2024-12-28', '2026-12-26', today)
      expect(sort?.period).toBe(periods[0])
    }
  })
})

describe('periods that stay fixed', () => {
  it('does not move a report that keeps its periods', () => {
    expect(openOn('type=month&period=2026-12&count=1', '2026-12-26', '2027-06-01', false).periods).toEqual(['2026-12-01..2026-12-31'])
  })

  it('never moves custom dates or balances on dates, even if they are marked to move', () => {
    const custom = 'type=custom&period=2026-12-01..2026-12-24&count=1'
    const dates = 'mode=dates&date=2026-12-24&date=2026-11-30'
    expect(periodsOn(custom, '2026-12-26', '2027-06-01')).toEqual(['2026-12-01..2026-12-24'])
    expect(openOn(dates, '2026-12-26', '2027-06-01').dates).toEqual(['2026-11-30', '2026-12-24'])
    expect(checkQuery(custom, '2026-12-26').canMove).toBe(false)
    expect(checkQuery(dates, '2026-12-26').canMove).toBe(false)
    for (const type of ['day', 'week', 'month', 'quarter', 'year']) {
      expect(checkQuery(`type=${type}`, '2026-12-26').canMove).toBe(true)
    }
  })
})

// ---- What is saved -----------------------------------------------------------

describe('checking the choices', () => {
  it('keeps every choice, and leaves out everything else', () => {
    const full = 'view=value&mode=periods&type=month&compare=previous&count=2&period=2026-12&line=p1&source=Amazon' +
      '&status=active&group=line&hide=yes&show=units&column=changeUnits&column=units&sort=units_desc_2026-12-01..2026-12-31'
    const { query } = checkQuery(`${full}&saved=r1&format=csv&other=1`, '2026-12-26')
    const { choices } = parseReportSearch(paramsOf(query!), '2026-12-26')
    expect(choices).toEqual(parseReportSearch(paramsOf(full), '2026-12-26').choices)
    expect(query).not.toMatch(/saved|format|other/)
  })

  it('refuses a wrong value, when saving and when opening', () => {
    expect(checkQuery('view=nothing', '2026-12-26').errors).toEqual(['The page address has an unknown view.'])
    expect(checkQuery('period=2027-01', '2026-12-26').errors).not.toBeNull() // in the future
    expect(queryForToday(saved('type=month&period=abc', '2026-12-26'), '2027-01-01').query).toBeNull()
  })

  it('refuses choices that are too long for the database', () => {
    const items = Array.from({ length: 300 }, (_, i) => `item=00000000-0000-4000-9000-${String(i).padStart(12, '0')}`)
    expect(checkQuery(items.join('&'), '2026-12-26').errors?.[0]).toContain('too many')
    expect(checkQuery(items.slice(0, 100).join('&'), '2026-12-26').errors).toBeNull()
  })

  it('names the view', () => {
    expect(viewNameOf('view=cogs&mode=periods')).toBe('COGS by report line')
    expect(viewNameOf('view=other')).toBe('Unknown view')
  })
})

// ---- Names -------------------------------------------------------------------

describe('names', () => {
  it('refuses an empty, long or double name', () => {
    expect(checkReportName('  ', [])).toBe('Type a name for the report.')
    expect(checkReportName('x'.repeat(101), [])).toContain('at most 100')
    expect(checkReportName(`  ${'é'.repeat(100)} `, [])).toBeNull()
    expect(checkReportName(' month END ', ['Month end'])).toContain('already')
    expect(checkReportName('Month end', ['Year end'])).toBeNull()
  })

  it('numbers copies, and keeps them short enough', () => {
    expect(copyName('Month end', ['Month end'])).toBe('Copy of Month end')
    expect(copyName('Month end', ['copy of month end'])).toBe('Copy of Month end 2')
    expect(copyName('Month end', ['Copy of Month end', 'Copy of Month end 2'])).toBe('Copy of Month end 3')
    const long = 'x'.repeat(100)
    const first = copyName(long, [])
    const second = copyName(long, [first])
    for (const name of [first, second]) expect(checkReportName(name, [])).toBeNull()
    expect(second).not.toBe(first)
    expect(second.endsWith(' 2')).toBe(true)
  })
})

// ---- "(changed)" -------------------------------------------------------------

const named = (id: string) => ({ id, name: id, is_active: true, sort_order: 0 })
const DATA: ReportData = {
  items: ['a', 'b', 'c'].map((id) => ({
    id, sku: id.toUpperCase(), name: id, product_line_id: null, source: id === 'a' ? 'Amazon' : 'DJI',
    is_active: true, exclude_from_value: false,
  })),
  transactions: [], costChanges: [], receiptCosts: [], reasons: [],
  kitTypes: [], productLines: [named('p1'), named('p2')], bomItems: [],
}
const OPTIONS = buildFilterOptions(DATA)

describe('the comparison for "(changed)"', () => {
  const TODAY = '2026-12-26'
  const changed = (before: string, after: string, today = TODAY, savedOn = TODAY) => {
    const { choices, errors } = parseReportSearch(paramsOf(after), today)
    expect(errors).toEqual([])
    return isChanged(saved(before, savedOn), choices, OPTIONS, today)
  }

  it('ignores the order of filters, chosen periods and dates', () => {
    expect(changed('item=a&item=b&line=p1&line=p2', 'line=p2&line=p1&item=b&item=a')).toBe(false)
    expect(changed('compare=choose&period=2026-12&period=2026-10', 'compare=choose&period=2026-10&period=2026-12')).toBe(false)
    expect(changed('mode=dates&date=2026-12-01&date=2026-11-01', 'mode=dates&date=2026-11-01&date=2026-12-01')).toBe(false)
  })

  it('ignores other ways to write the same choice', () => {
    expect(changed('type=week&period=2026-12-23', 'type=week&period=2026-12-20')).toBe(false)
    expect(changed('count=2', 'count=02')).toBe(false)
    expect(changed('source=amazon', 'source=Amazon')).toBe(false)
    expect(changed('item=a&item=b&item=c', '')).toBe(false) // everything is selected
    expect(changed('column=units&column=unitCost&column=value&column=changeUnits&column=changeValue&column=changePercent', '')).toBe(false)
  })

  it('sees every real change, also the order of columns', () => {
    for (const after of [
      'view=movement', 'mode=dates', 'type=year', 'compare=earlier', 'count=3', 'period=2026-10', 'item=a', 'status=active',
      'group=line', 'hide=yes', 'show=units', 'column=units', 'column=value&column=units', 'sort=sku_desc',
    ]) expect([after, changed('', after)]).toEqual([after, true])
    expect(changed('column=units&column=value', 'column=value&column=units')).toBe(true)
  })

  it('compares with the periods of today', () => {
    expect(changed('period=2026-12', 'period=2027-01', '2027-01-05')).toBe(false)
    expect(changed('period=2026-12', 'period=2026-12', '2027-01-05')).toBe(true)
    expect(savedTitle('Month end', true)).toBe('Month end (changed)')
  })
})

// ---- Opening -----------------------------------------------------------------

describe('what an address opens', () => {
  const TODAY = '2027-01-05'
  const report = saved('view=movement&period=2026-12', '2026-12-26')
  const list = (fields: Partial<SavedReportList> = {}): SavedReportList => ({ reports: [report], defaultId: null, ...fields })
  const open = (params: RawSearchParams, reports: SavedReportList | null) => openAddress(params, reports, TODAY)
  const plain = { type: 'show', saved: null, problems: [], note: null }

  // Where the browser goes from here, as the page would see it
  const follow = (href: string) => paramsOf(href.split('?')[1])

  it('opens a saved report at its complete address, and stops there', () => {
    const opening = open({ saved: 'r1' }, list())
    if (opening.type !== 'redirect') throw new Error('Expected another address')
    expect(follow(opening.href)).toMatchObject({ view: 'movement', period: '2027-01', count: '2', saved: 'r1' })
    expect(open(follow(opening.href), list())).toEqual({ ...plain, saved: report })
  })

  it('opens the default without a loop', () => {
    const withDefault = list({ defaultId: 'r1' })
    const opening = open({}, withDefault)
    if (opening.type !== 'redirect') throw new Error('Expected another address')
    expect(open(follow(opening.href), withDefault)).toEqual({ ...plain, saved: report })
    // Without a default, and with any other address, everything is as before
    expect(open({}, list())).toEqual(plain)
    expect(open({ view: 'value' }, withDefault)).toEqual(plain) // the Reset button
    expect(open({ other: '1' }, withDefault)).toEqual(plain)
  })

  it('shows the start page if the default cannot be opened', () => {
    const failed = { ...plain, note: DEFAULT_FAILED }
    expect(open({}, list({ defaultId: 'gone' }))).toEqual(failed)
    expect(open({}, { defaultId: 'r1', reports: [{ ...report, query: 'view=wrong' }] })).toEqual(failed)
  })

  it('says the same about every report that is not available', () => {
    const refused = { ...plain, problems: [NOT_AVAILABLE] }
    for (const id of ['gone', '', ['r1', 'r1']]) {
      expect(open({ saved: id }, list())).toEqual(refused)
      expect(open({ saved: id, view: 'value' }, list())).toEqual(refused)
    }
  })

  it('explains a saved report with a wrong value', () => {
    const opening = open({ saved: 'r1' }, { defaultId: null, reports: [{ ...report, query: 'view=wrong' }] })
    if (opening.type !== 'show') throw new Error('Expected no other address')
    expect(opening.problems).toEqual(['The saved report "Month end" can no longer be opened.', 'The page address has an unknown view.'])
  })

  it('still shows a complete address if the saved reports cannot be loaded', () => {
    expect(open({ view: 'value', saved: 'r1' }, null)).toEqual(plain)
    expect(open({}, null)).toEqual(plain)
    expect(open({ saved: 'r1' }, null)).toEqual({ ...plain, problems: [LIST_FAILED] })
  })
})

// ---- The address and the export ----------------------------------------------

describe('"saved" in the address and in the file', () => {
  const TODAY = '2026-12-26'
  const run = (params: RawSearchParams) => {
    const { choices, periods, dates } = parseReportSearch(params, TODAY)
    const built = buildReport({ data: DATA, options: OPTIONS, choices, periods, dates, today: TODAY })
    if (built.report === null) throw new Error(built.error)
    return built
  }

  it('does not change the report, and is added at the end', () => {
    const { choices, report } = run({})
    expect(run({ saved: 'r1' }).report).toEqual(report)
    expect(run({ saved: 'r1' }).choices).toEqual(choices)
    expect(buildReportsHref(choices, 'r1')).toBe(`${buildReportsHref(choices)}&saved=r1`)
    expect(buildReportsHref(choices)).toBe(`/reports?${choicesToQuery(choices)}`)
    expect(buildExportHref(choices, 'csv', 'r1')).toContain('&saved=r1&format=csv')
  })

  it('adds one row below the view name, only for a saved report', () => {
    const { report } = run({})
    const plain = buildReportExport(report, 'now').rows
    const withName = buildReportExport(report, 'now', savedTitle('=Month end', true)).rows
    expect(withName[2]).toEqual({
      type: 'text', cells: [{ kind: 'text', value: 'Saved report' }, { kind: 'text', value: '=Month end (changed)' }],
    })
    expect(withName.filter((_, i) => i !== 2)).toEqual(plain)
  })
})
