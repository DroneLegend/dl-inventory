// Tests for the exported report files. Run with: npm test

import { describe, expect, it } from 'vitest'
import { buildCogsView } from './cogs-view'
import { buildValueView, columnsFromDates, columnsFromPeriods } from './inventory-value'
import { buildMovementView } from './movement-view'
import { writeCsv } from './report-csv'
import {
  buildReportExport,
  exportFileName,
  type ExportCell,
  type ExportRow,
  type FinishedReport,
  type ReportExport,
} from './report-export'
import { writeXlsx } from './report-xlsx'
import { buildDateBalances, buildPeriodReports, type PeriodReport, type ReportTransaction } from './reports'

// ---- Made-up data ------------------------------------------------------------

const TODAY = '2026-12-24'
const NOVEMBER = { start: '2026-11-01', end: '2026-11-30' }
const DECEMBER = { start: '2026-12-01', end: '2026-12-31' }
const RUN_AT = 'Dec 24, 2026, 3:15 PM'

const item = (id: string, options: { is_active?: boolean; exclude_from_value?: boolean } = {}) => ({
  id, sku: id.toUpperCase(), name: `Item ${id}`, is_active: true, exclude_from_value: false, ...options,
})
let nextId = 0
const move = (
  item_id: string, transaction_date: string, quantity: number, transaction_type: string, kit_type_id: string | null = null
): ReportTransaction => ({
  id: `t${nextId++}`, item_id, quantity, transaction_date, transaction_type,
  created_at: `${transaction_date}T12:00:00Z`, kit_type_id, reason_id: null,
})
const cost = (item_id: string, effective_date: string, unit_cost: number) => ({
  id: `${item_id}-${effective_date}`, item_id, effective_date, unit_cost, created_at: `${effective_date}T12:00:00Z`,
})

// Passed in out of order, so the order of the export is tested as well
const ITEMS = [
  item('e-unused'), item('b-none'), item('a-normal'), item('c-excluded', { exclude_from_value: true }),
  item('d-negative'), item('f-retired', { is_active: false }),
]
const DATA = {
  items: ITEMS,
  today: TODAY,
  reasons: [],
  kitTypes: [
    { id: 'stem', report_line: 'STEM' }, { id: 'nocost', report_line: 'No cost kits' }, { id: 'promo', report_line: 'Promo' },
  ],
  receiptCosts: [],
  transactions: [
    move('a-normal', '2026-11-05', 2000, 'receive'),
    move('a-normal', '2026-12-05', -500, 'consume', 'stem'),
    move('b-none', '2026-11-05', 3, 'receive'),
    move('b-none', '2026-12-05', -1, 'consume', 'stem'), move('b-none', '2026-12-05', -1, 'consume', 'nocost'),
    move('c-excluded', '2026-11-05', 7, 'receive'), move('c-excluded', '2026-12-05', -2, 'consume', 'promo'),
    move('d-negative', '2026-11-05', -4, 'adjust'),
  ],
  costChanges: [
    cost('a-normal', '2026-01-01', 1.5), cost('a-normal', '2026-12-10', 2),
    cost('d-negative', '2026-01-01', 2.12345), cost('e-unused', '2026-01-01', 9),
  ],
}

function reportsFor(periods = [NOVEMBER, DECEMBER]): PeriodReport[] {
  const { reports, error } = buildPeriodReports({ ...DATA, periods })
  if (error !== null) throw new Error(error)
  return reports
}
const rangesOf = (reports: PeriodReport[]) => reports.map(({ start, end }) => ({ start, end }))

function valueReport(reports = reportsFor()): FinishedReport {
  const columns = columnsFromPeriods(reports, 'month')
  return { kind: 'value', ranges: rangesOf(reports), columns, view: buildValueView(ITEMS, columns) }
}
const movementReport = (reports = reportsFor()): FinishedReport =>
  ({ kind: 'movement', ranges: rangesOf(reports), view: buildMovementView(ITEMS, reports, 'month') })
const cogsReport = (reports = reportsFor()): FinishedReport =>
  ({ kind: 'cogs', ranges: rangesOf(reports), view: buildCogsView(ITEMS, reports, 'month') })

function datesReport(dates: string[]): FinishedReport {
  const { balances, error } = buildDateBalances({ ...DATA, dates })
  if (error !== null) throw new Error(error)
  const columns = columnsFromDates(balances)
  return {
    kind: 'value', ranges: dates.map((date) => ({ start: date, end: date })),
    columns, view: buildValueView(ITEMS, columns),
  }
}

// ---- Reading an export -------------------------------------------------------

const build = (report: FinishedReport) => buildReportExport(report, RUN_AT)
const valueOf = (cell: ExportCell) => (cell === null ? null : cell.value)
const valuesOf = (row: ExportRow) => row.cells.map(valueOf)
const headerOf = ({ rows }: ReportExport) => valuesOf(rows.find((row) => row.type === 'header')!)
// The table rows, as plain values
const tableOf = ({ rows }: ReportExport) =>
  rows.filter((row) => row.type === 'item' || row.type === 'total').map(valuesOf)
const rowOf = (content: ReportExport, sku: string) => tableOf(content).find((row) => row[0] === sku)
// Everything below the table
const notesOf = ({ rows }: ReportExport) =>
  rows.slice(rows.map((row) => row.type).lastIndexOf('empty') + 1).map((row) => row.cells.map(valueOf).join())

// ---- Every view --------------------------------------------------------------

describe('the rows of a file', () => {
  it('has the rows in order', () => {
    const { rows } = build(valueReport())
    expect(rows.slice(0, 7).map((row) => [row.type, valuesOf(row)])).toEqual([
      ['text', ['Drone Legends']],
      ['text', ['Inventory value']],
      ['text', ['Report run', 'Dec 24, 2026, 3:15 PM, Eastern time']],
      ['period', ['November 2026', '2026-11-01', '2026-11-30']],
      ['period', ['December 2026', '2026-12-01', '2026-12-24', 'to date']],
      ['empty', []],
      ['header', expect.any(Array)],
    ])
    // Five items (F is inactive and has no stock), the total, then the notes
    expect(rows.slice(7).map((row) => row.type)).toEqual([
      ...Array(5).fill('item'), 'total', 'empty', 'text', 'text',
    ])
    expect(rows[3].cells[1]).toEqual({ kind: 'date', value: '2026-11-01' })
  })

  it.each([
    ['Inventory value', valueReport, 2],
    ['Movement', movementReport, 2],
    ['COGS by report line', cogsReport, 5],
  ])('fits together for %s', (title, report, nameColumns) => {
    for (const periods of [[DECEMBER], [NOVEMBER, DECEMBER]]) {
      const content = build(report(reportsFor(periods)))
      expect(content).toMatchObject({ title, nameColumns })
      const header = headerOf(content)
      expect(header[nameColumns - 1]).toBe('Name')
      expect(new Set(header).size).toBe(header.length) // no two columns with one name
      expect(content.rows.filter((row) => row.type === 'header')).toHaveLength(1)
      expect(content.rows.filter((row) => row.type === 'period')).toHaveLength(periods.length)
      for (const row of tableOf(content)) expect(row).toHaveLength(header.length)
    }
  })
})

// ---- Inventory value ---------------------------------------------------------

describe('inventory value', () => {
  it('names the period in every column, and adds the change', () => {
    expect(headerOf(build(valueReport()))).toEqual([
      'SKU', 'Name', 'November 2026 Units', 'November 2026 Unit cost', 'November 2026 Value',
      'December 2026 Units', 'December 2026 Unit cost', 'December 2026 Value',
      'Change Units', 'Change Value', 'Change %',
    ])
  })

  it('has no change with one period', () => {
    const content = build(valueReport(reportsFor([DECEMBER])))
    expect(headerOf(content)).toEqual([
      'SKU', 'Name', 'December 2026 Units', 'December 2026 Unit cost', 'December 2026 Value',
    ])
    expect(rowOf(content, 'A-NORMAL')).toEqual(['A-NORMAL', 'Item a-normal', 1500, 2, 3000])
  })

  it('keeps numbers as numbers, and words only where the page has words', () => {
    expect(tableOf(build(valueReport()))).toEqual([
      ['A-NORMAL', 'Item a-normal', 2000, 1.5, 3000, 1500, 2, 3000, -500, 0, 0],
      ['B-NONE', 'Item b-none', 3, 'No cost', 'No cost', 1, 'No cost', 'No cost', -2, 'No cost', 'n/a'],
      ['C-EXCLUDED', 'Item c-excluded', 7, 'Excluded', 'Excluded', 5, 'Excluded', 'Excluded', -2, 'Excluded', 'n/a'],
      ['D-NEGATIVE', 'Item d-negative', -4, 2.12345, -8.49, -4, 2.12345, -8.49, 0, 0, 'n/a'],
      ['E-UNUSED', 'Item e-unused', 0, 9, 0, 0, 9, 0, 0, 0, 'n/a'],
      ['Total', null, 2006, null, 2991.51, 1502, null, 2991.51, -504, 0, 0],
    ])
  })

  it('has the notes of the page', () => {
    expect(notesOf(build(valueReport()))).toEqual([
      'November 2026: 1 item has no cost (B-NONE). 1 item with stock or activity is excluded (C-EXCLUDED). They are not in the dollar totals.',
      'December 2026: 1 item has no cost (B-NONE). 1 item with stock or activity is excluded (C-EXCLUDED). They are not in the dollar totals.',
    ])
  })

  it('works for balances on dates', () => {
    const content = build(datesReport(['2026-11-30', '2026-12-24']))
    expect(content.rows.filter((row) => row.type === 'period').map(valuesOf)).toEqual([
      ['Nov 30, 2026', '2026-11-30', '2026-11-30'], ['Dec 24, 2026', '2026-12-24', '2026-12-24'],
    ])
    expect(headerOf(content).slice(2, 5)).toEqual([
      'Nov 30, 2026 Units', 'Nov 30, 2026 Unit cost', 'Nov 30, 2026 Value',
    ])
    expect(tableOf(content)).toEqual(tableOf(build(valueReport())))
    expect(headerOf(build(datesReport(['2026-12-24'])))).toHaveLength(5)
  })

  it('starts the message and each place of a failed check with ERROR', () => {
    const report = valueReport()
    if (report.kind === 'value') report.view.notes[1].failedSkus = ['A-NORMAL', 'B-NONE']
    const { rows } = build(report)
    expect(rows.slice(5, 8).map(valuesOf)).toEqual([
      ['ERROR: This report does not balance. The movements of these items do not add up to their closing balance, so do not rely on their numbers.'],
      ['ERROR: December 2026: A-NORMAL, B-NONE'],
      [],
    ])
  })
})

// ---- Movement ----------------------------------------------------------------

describe('movement', () => {
  it('has units and value for each column, and only a value for the cost change', () => {
    const header = headerOf(build(movementReport()))
    expect(header).toHaveLength(2 + 2 * 11)
    expect(header.slice(2, 13)).toEqual([
      'Opening units', 'Opening value', 'Received units', 'Received value', 'Used units', 'Used value',
      'Adjustments units', 'Adjustments value', 'Cost change value', 'Closing units', 'Closing value',
    ].map((name) => `November 2026 ${name}`))
    expect(header[13]).toBe('December 2026 Opening units')
  })

  it('has the amounts of the page', () => {
    const content = build(movementReport(reportsFor([DECEMBER])))
    expect(rowOf(content, 'A-NORMAL')).toEqual([
      'A-NORMAL', 'Item a-normal', 2000, 3000, 0, 0, 500, 750, 0, 0, 750, 1500, 3000,
    ])
    // B has no cost. What did not move is still worth $0.00.
    expect(rowOf(content, 'B-NONE')).toEqual([
      'B-NONE', 'Item b-none', 3, 'No cost', 0, 0, 2, 'No cost', 0, 0, 0, 1, 'No cost',
    ])
    expect(rowOf(content, 'C-EXCLUDED')!.filter((value) => value === 'Excluded')).toHaveLength(6)
    expect(rowOf(content, 'D-NEGATIVE')!.slice(-2)).toEqual([-4, -8.49])
    expect(rowOf(content, 'Total')).toEqual([
      'Total', null, 2006, 2991.51, 0, 0, 504, 750, 0, 0, 750, 1502, 2991.51,
    ])
    expect(content.rows.filter((row) => row.type === 'total')).toHaveLength(1)
  })

  it('has the notes of the page', () => {
    const notes = notesOf(build(movementReport()))
    expect(notes[0]).toBe('November 2026')
    expect(notes).toContain('1 item left out of at least one dollar total, because of no cost (B-NONE).')
    expect(notes).toContain('1 item with stock or activity excluded from all dollar totals (C-EXCLUDED).')
    expect(notes).toContain('0 items with dollars not checked, because the first cost came during the period.')
  })

  it('gives the differences of a failed check', () => {
    const reports = reportsFor()
    const row = reports[1].movement.rows.find((r) => r.itemId === 'a-normal')!
    row.unitCheck = { status: 'failed', difference: 5 }
    row.dollarCheck = { status: 'failed', differenceInCents: -1200 }
    const errors = build(movementReport(reports)).rows.slice(5, 7).map((r) => valuesOf(r)[0])
    expect(errors[0]).toContain('ERROR: This report does not balance')
    expect(errors[1]).toBe('ERROR: December 2026: A-NORMAL (units +5, dollars -$12.00)')
  })
})

// ---- COGS by report line -----------------------------------------------------

describe('COGS by report line', () => {
  it('has a count of items with no cost for each period', () => {
    expect(headerOf(build(cogsReport()))).toEqual([
      'Section', 'Row type', 'Report line', 'SKU', 'Name',
      'November 2026 Units', 'November 2026 Unit cost', 'November 2026 Total cost', 'November 2026 Items with no cost',
      'December 2026 Units', 'December 2026 Unit cost', 'December 2026 Total cost', 'December 2026 Items with no cost',
    ])
  })

  it('has lines, items and section totals in the order of the page', () => {
    const [shipments, adjustments, costChange] = ['Shipments (cost of goods sold)', 'Adjustments', 'Cost change']
    expect(tableOf(build(cogsReport(reportsFor([DECEMBER]))))).toEqual([
      [shipments, 'Line', 'No cost kits', null, null, 1, null, 'No cost', 1],
      [shipments, 'Item', 'No cost kits', 'B-NONE', 'Item b-none', 1, 'No cost', 'No cost', null],
      [shipments, 'Line', 'Promo', null, null, 2, null, 'Excluded', 0],
      [shipments, 'Item', 'Promo', 'C-EXCLUDED', 'Item c-excluded', 2, 'Excluded', 'Excluded', null],
      // The known dollars, with one item missing from them
      [shipments, 'Line', 'STEM', null, null, 501, null, 750, 1],
      [shipments, 'Item', 'STEM', 'A-NORMAL', 'Item a-normal', 500, 1.5, 750, null],
      [shipments, 'Item', 'STEM', 'B-NONE', 'Item b-none', 1, 'No cost', 'No cost', null],
      [shipments, 'Section total', null, null, null, 504, null, 750, 1],
      [adjustments, 'Section total', null, null, null, 0, null, 0, 0],
      // A cost change moves no units
      [costChange, 'Line', 'Cost change', null, null, null, null, 750, 0],
      [costChange, 'Item', 'Cost change', 'A-NORMAL', 'Item a-normal', null, null, 750, null],
      [costChange, 'Section total', null, null, null, null, null, 750, 0],
    ])
  })

  it('leaves the unit cost empty where there are no units to divide by', () => {
    const line = tableOf(build(cogsReport())).find((row) => row[1] === 'Item' && row[3] === 'A-NORMAL')!
    expect(line.slice(5)).toEqual([0, null, 0, null, 500, 1.5, 750, null])
  })

  it('has the notes of the page', () => {
    expect(notesOf(build(cogsReport()))).toEqual([
      'The three sections are separate. No combined total is shown.',
      'Unclassified entries have no kit type or reason, and can be corrected on the Transactions page.',
      'December 2026: these items are not in the dollar totals',
      'Shipments: No cost: B-NONE. Excluded: C-EXCLUDED.',
    ])
  })

  it('gives the section and SKUs of a failed check', () => {
    const reports = reportsFor()
    Object.assign(reports[1].cogs.shipments.check, { units: 'failed', failedItemIds: ['b-none', 'a-normal'] })
    expect(build(cogsReport(reports)).rows.slice(5, 7).map(valuesOf)).toEqual([
      ['ERROR: This report does not match the Movement view. Do not rely on the numbers of these items.'],
      ['ERROR: December 2026, Shipments: A-NORMAL, B-NONE'],
    ])
  })
})

// ---- The files ---------------------------------------------------------------

describe('CSV file', () => {
  // One row with these cells, without the mark at the start and the line ending
  function line(...cells: ExportCell[]): string {
    const file = writeCsv({ title: '', nameColumns: 0, rows: [{ type: 'item', cells }] })
    expect(file.startsWith('\uFEFF')).toBe(true)
    expect(file.endsWith('\r\n')).toBe(true)
    return file.slice(1, -2)
  }
  const text = (value: string): ExportCell => ({ kind: 'text', value })

  it('puts quotes around commas, quotes and line breaks', () => {
    expect(line(text('Plain'), null, text('A, B'), text('5" prop'), text('two\nlines'))).toBe(
      'Plain,,"A, B","5"" prop","two\nlines"'
    )
  })

  it('never lets text run as a formula', () => {
    expect(line(text('=1+1'), text('+1'), text('-1'), text('@SUM'), text('\tx'))).toBe("'=1+1,'+1,'-1,'@SUM,'\tx")
    expect(line(text('\nx'), text('\rx'), text('=A1,"b"'))).toBe(`"'\nx","'\rx","'=A1,""b"""`)
    expect(line(text('a=b'), text('No cost'))).toBe('a=b,No cost')
  })

  it('writes plain numbers, also negative ones', () => {
    expect(line({ kind: 'units', value: -12345 }, { kind: 'dollars', value: -1234.5 }, { kind: 'dollars', value: 0 })).toBe(
      '-12345,-1234.50,0.00'
    )
    expect(line({ kind: 'unitCost', value: 9 }, { kind: 'unitCost', value: 2.12345 }, { kind: 'percent', value: 68.3456 })).toBe(
      '9.00,2.1235,68.35'
    )
    expect(line({ kind: 'date', value: '2026-11-01' })).toBe('2026-11-01')
  })

  it('writes a whole report', () => {
    const lines = writeCsv(build(valueReport())).split('\r\n')
    expect(lines.slice(1, 6)).toEqual([
      'Inventory value', 'Report run,"Dec 24, 2026, 3:15 PM, Eastern time"',
      'November 2026,2026-11-01,2026-11-30', 'December 2026,2026-12-01,2026-12-24,to date', '',
    ])
    expect(lines[10]).toBe('D-NEGATIVE,Item d-negative,-4,2.1235,-8.49,-4,2.1235,-8.49,0,0.00,n/a')
    expect(lines[12]).toBe('Total,,2006,,2991.51,1502,,2991.51,-504,0.00,0.00')
  })
})

describe('Excel file', () => {
  it.each([valueReport, movementReport, cogsReport])('is written for every view', async (report) => {
    const file = Buffer.from(await writeXlsx(build(report())))
    expect(file.subarray(0, 2).toString()).toBe('PK') // an Excel file is a zip file
  })
})

describe('file names', () => {
  it('has the view, and the first and last date', () => {
    expect(exportFileName(valueReport(), 'xlsx')).toBe('DL Inventory value 2026-11-01 to 2026-12-24.xlsx')
    expect(exportFileName(movementReport(), 'csv')).toBe('DL Movement 2026-11-01 to 2026-12-24.csv')
    expect(exportFileName(cogsReport(), 'csv')).toBe('DL COGS by report line 2026-11-01 to 2026-12-24.csv')
  })

  it('has one date for a single date', () => {
    expect(exportFileName(datesReport(['2026-12-24']), 'csv')).toBe('DL Inventory value 2026-12-24.csv')
  })

  it('finds the first date when a later period starts earlier', () => {
    const ranges = [{ start: '2026-11-10', end: '2026-11-20' }, { start: '2026-10-01', end: '2026-12-01' }]
    expect(exportFileName({ ...movementReport(), ranges }, 'csv')).toBe('DL Movement 2026-10-01 to 2026-12-01.csv')
  })
})
