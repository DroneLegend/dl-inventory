// Tests for the print layout. Run with: npm test

import { describe, expect, it } from 'vitest'
import { buildReport } from './report-build'
import type { ReportData } from './report-data'
import { buildReportExport, exportFileName, exportTitle, type ExportCell } from './report-export'
import { buildFilterOptions } from './report-filters'
import { buildPrintHref, defaultChoices, parseReportSearch, type RawSearchParams } from './report-periods'
import {
  buildPrintLayout, PAGE_WIDTH, printText, readShowItems, type PrintLayout, type PrintPart,
} from './report-print'

// ---- Made-up data ------------------------------------------------------------

const TODAY = '2026-12-26'
const item = (id: string, name: string, line: string | null, exclude_from_value = false) => ({
  id, sku: id.toUpperCase(), name, product_line_id: line, source: '', is_active: true, exclude_from_value,
})
let nextId = 0
const move = (item_id: string, date: string, quantity: number, transaction_type: string) => ({
  id: `t${nextId++}`, item_id, quantity, transaction_date: date, transaction_type,
  created_at: `${date}T12:00:00Z`, kit_type_id: null, reason_id: null,
})
const DATA: ReportData = {
  items: [
    item('stm-005', 'Drone with a rather long name, for a STEM kit', 'p1'), item('llg-001', 'Book', 'p1'),
    item('mkt-002', 'Stickers', null, true), item('stm-009', 'Without a cost', null),
  ],
  transactions: [
    move('stm-005', '2025-11-05', 25000, 'receive'), move('stm-005', '2026-12-05', -25, 'consume'),
    move('llg-001', '2026-11-06', -4, 'adjust'), move('mkt-002', '2026-11-06', 70, 'receive'),
    move('stm-009', '2026-11-06', 5, 'receive'), move('stm-009', '2026-12-06', -1, 'consume'),
  ],
  costChanges: [['stm-005', 125], ['llg-001', 3.14159]].map(([id, unit_cost]) => ({
    id: `c-${id}`, item_id: id as string, effective_date: '2025-01-01', unit_cost: unit_cost as number,
    created_at: '2025-01-01T12:00:00Z',
  })),
  receiptCosts: [], reasons: [], kitTypes: [], bomItems: [],
  productLines: [{ id: 'p1', name: 'Drones', is_active: true, sort_order: 0 }],
}

function print(params: RawSearchParams, decimals: 0 | 2 = 2, showItems = false) {
  const { choices, periods, dates, errors } = parseReportSearch(params, TODAY)
  expect(errors).toEqual([])
  const { report } = buildReport({ data: DATA, options: buildFilterOptions(DATA), choices, periods, dates, today: TODAY })
  if (report === null) throw new Error('No report')
  const content = buildReportExport(report, 'now', null, decimals)
  return { report, content, layout: buildPrintLayout(content, decimals, showItems) }
}

const widthOf = ({ names, groups }: PrintPart) =>
  [...names, ...groups.flatMap((group) => group.columns)].reduce((total, { width }) => total + width, 0)
const positions = (part: PrintPart) => part.groups.flatMap((group) => group.columns.map(({ position }) => position))

// ---- Parts -------------------------------------------------------------------

describe('dividing the columns into parts', () => {
  const REPORTS: [string, RawSearchParams][] = ['value', 'movement', 'cogs'].flatMap((view) =>
    ['1', '2', '12'].flatMap((count): [string, RawSearchParams][] => [
      [`${view}, ${count}`, { view, count }],
      [`${view}, ${count}, units`, { view, count, show: 'units' }],
      [`${view}, ${count}, one column`, { view, count, column: { value: 'value', movement: 'closing', cogs: 'units' }[view] }],
      ...(view === 'cogs' ? [] : [[`${view}, ${count}, groups`, { view, count, group: 'line' }] as [string, RawSearchParams]]),
    ]))

  it.each(REPORTS)('has every column once and the names in every part: %s', (_, params) => {
    const { content, layout } = print(params, 2, true) // COGS: all columns, only Section is a heading row
    const { parts } = layout
    const firstName = params.view === 'cogs' ? 1 : 0
    const header = content.rows.find(({ type }) => type === 'header')!.cells
    // Every column after Name, once and in the same order
    expect(parts.flatMap(positions)).toEqual(header.map((_, i) => i).slice(content.nameColumns))
    parts.forEach((part, i) => {
      expect(part.names.map(({ position }) => position)).toEqual(header.map((_, j) => j).slice(firstName, content.nameColumns))
      expect(part.names.at(-1)!.label).toBe('Name')
      expect(widthOf(part)).toBeLessThanOrEqual(PAGE_WIDTH)
      expect(part.label).toBe(parts.length === 1 ? null : `Part ${i + 1} of ${parts.length}`)
    })
    // A period is only divided if it does not fit on one page
    const names = parts.flatMap((part) => part.groups.map((group) => group.name))
    for (const name of names.filter((other, i) => names.indexOf(other) !== i)) {
      const width = parts.flatMap((part) => part.groups).filter((group) => group.name === name)
        .flatMap((group) => group.columns).reduce((total, column) => total + column.width, 0)
      const nameWidth = parts[0].names.reduce((total, column) => total + column.width, 0)
      expect(width + nameWidth).toBeGreaterThan(PAGE_WIDTH)
    }
    // The header of the export is the name of the group and that of the column
    for (const { name, columns } of parts.flatMap((part) => part.groups)) {
      for (const { label, position } of columns) {
        expect(header[position]).toEqual({ kind: 'text', value: `${name} ${label}` })
      }
    }
  })

  it('uses one page for few columns and several for many', () => {
    expect(print({ count: '1' }).layout.parts).toHaveLength(1)
    expect(print({ count: '2' }).layout.parts).toHaveLength(1)
    expect(print({ count: '12' }).layout.parts.length).toBeGreaterThan(2)
    expect(print({ count: '12', show: 'units', column: 'units' }).layout.parts).toHaveLength(1)
  })

  it('divides a period that is wider than a page, and gives it parts of its own', () => {
    const { content } = print({ view: 'movement', count: '2' })
    // Make the numbers of the first period very wide
    const wide = {
      ...content,
      rows: content.rows.map((row) => row.type !== 'item' ? row : {
        ...row, cells: row.cells.map((cell, i) => (i >= 2 && i < 13 ? { kind: 'dollars' as const, value: 123456789012.34 } : cell)),
      }),
    }
    const { parts } = buildPrintLayout(wide, 2)
    expect(parts.flatMap(positions)).toEqual(Array.from({ length: 22 }, (_, i) => i + 2))
    for (const part of parts) {
      expect(part.groups).toHaveLength(1)
      expect(widthOf(part)).toBeLessThanOrEqual(PAGE_WIDTH)
    }
    expect(parts.filter((part) => part.groups[0].name === 'November 2026').length).toBeGreaterThan(1)
    expect(parts.filter((part) => part.groups[0].name === 'December 2026')).toHaveLength(1)
  })
})

// ---- Rows and text -----------------------------------------------------------

describe('rows and text', () => {
  it('has the same rows as the export, and keeps each total with the row above it', () => {
    for (const params of [{}, { group: 'line' }, { view: 'movement', group: 'line' }] as RawSearchParams[]) {
      const { content, layout } = print(params)
      expect(layout.blocks.flat()).toEqual(content.rows.filter(({ type }) => type === 'item' || type === 'total'))
      expect(layout.blocks.slice(1).every(([first]) => first.type === 'item')).toBe(true)
    }
  })

  it('has every text of the export, and marks the headings', () => {
    const { content, layout } = print({ view: 'movement' })
    expect(layout.above).toEqual([
      { type: 'brand', text: 'Drone Legends' },
      { type: 'title', text: 'Movement' },
      { type: 'text', text: 'Report run: now, Eastern time' },
      { type: 'text', text: 'November 2026: Nov 1, 2026 to Nov 30, 2026' },
      { type: 'text', text: 'December 2026: Dec 1, 2026 to Dec 26, 2026, to date' },
    ])
    const last = content.rows.slice(content.rows.findIndex(({ type }) => type === 'header'))
      .filter(({ type }) => type === 'text').map(({ cells }) => printText(cells[0], 2))
    expect(layout.below.map(({ text }) => text)).toEqual(last)
    expect(layout.below.filter(({ type }) => type === 'heading').map(({ text }) => text)).toEqual(['November 2026', 'December 2026'])
  })

  it('says a single date once', () => {
    expect(print({ mode: 'dates', date: ['2026-12-01', '2026-11-01'] }).layout.above.slice(3).map(({ text }) => text))
      .toEqual(['Nov 1, 2026', 'Dec 1, 2026'])
  })

  it('knows which columns hold units in stock', () => {
    const stock = (params: RawSearchParams) => print(params).layout.parts
      .flatMap((part) => part.groups.flatMap((group) => group.columns))
      .filter(({ isStock }) => isStock).map(({ label }) => label)
    expect(stock({})).toEqual(['Units', 'Units'])
    expect(stock({ group: 'line' })).toEqual(['Units', 'Units'])
    expect(stock({ view: 'movement', count: '1' })).toEqual(['Opening units', 'Closing units'])
    expect(stock({ view: 'cogs' })).toEqual([])
  })

  it('writes the cells', () => {
    expect(printText({ kind: 'dollars', value: 1234.56 }, 2)).toBe('$1,234.56')
    expect(printText({ kind: 'dollars', value: -1234.56 }, 0)).toBe('-$1,235')
    expect(printText({ kind: 'dollars', value: 0.4 }, 0)).toBe('<$1')
    expect(printText({ kind: 'unitCost', value: 3.14159 }, 0)).toBe('$3.1416')
    expect(printText({ kind: 'units', value: -1200 }, 2)).toBe('-1,200')
    expect(printText({ kind: 'percent', value: 25 }, 2)).toBe('25.00%')
    expect(printText({ kind: 'text', value: 'No cost' }, 2)).toBe('No cost')
    expect(printText(null, 2)).toBe('')
  })

  it('keeps the exact amounts in the export, whatever the decimals are', () => {
    expect(print({}, 0).content.rows).toEqual(print({}, 2).content.rows)
  })
})

it('uses the file name as the title, and the same choices in the address', () => {
  const { report } = print({})
  expect(exportTitle(report)).toBe('DL Inventory value 2026-11-01 to 2026-12-26')
  expect(exportFileName(report, 'xlsx')).toBe(`${exportTitle(report)}.xlsx`)
  expect(buildPrintHref(defaultChoices(TODAY), 'r1'))
    .toBe('/reports/print?view=value&mode=periods&type=month&compare=previous&count=2&period=2026-12&saved=r1')
})

// ---- COGS with and without items ---------------------------------------------

describe('the items of the COGS view', () => {
  const SECTIONS = ['Shipments (cost of goods sold)', 'Adjustments', 'Cost change']
  const wordOf = (cells: ExportCell[], position: number) => printText(cells[position] ?? null, 2)
  // Column names of the first period, and the names before them
  const labels = ({ parts }: PrintLayout) =>
    [...parts[0].names, ...parts[0].groups[0].columns].map(({ label }) => label)

  it('prints only the lines and totals, without the columns of the items', () => {
    const { content, layout } = print({ view: 'cogs' })
    expect(layout.items).toBe('hidden')
    expect(labels(layout)).toEqual(['Report line', 'Units', 'Total cost', 'Items with no cost'])
    const rows = layout.blocks.flat()
    expect(rows.some(({ type }) => type === 'line')).toBe(false)
    expect(rows.filter(({ type }) => type === 'item').map(({ cells }) => cells))
      .toEqual(content.rows.filter(({ cells }) => wordOf(cells, 1) === 'Line').map(({ cells }) => cells))
    expect(rows.filter(({ type }) => type === 'total').map(({ cells }) => wordOf(cells, 2)))
      .toEqual(SECTIONS.map(() => 'Section total'))
  })

  it('prints every row with the items, and marks the lines', () => {
    const { content, layout } = print({ view: 'cogs' }, 2, true)
    expect(layout.items).toBe('shown')
    expect(labels(layout)).toEqual([
      'Row type', 'Report line', 'SKU', 'Name', 'Units', 'Unit cost', 'Total cost', 'Items with no cost',
    ])
    const rows = layout.blocks.flat().filter(({ type }) => type !== 'section')
    expect(rows.map(({ cells }) => cells))
      .toEqual(content.rows.filter(({ type }) => type === 'item' || type === 'total').map(({ cells }) => cells))
    expect(rows.filter(({ type }) => type === 'line').length).toBeGreaterThan(0)
    expect(rows.every(({ type, cells }) => (type === 'line') === (wordOf(cells, 1) === 'Line'))).toBe(true)
  })

  it.each([false, true])('has every section once, with its first row and its total (items: %s)', (showItems) => {
    const { blocks } = print({ view: 'cogs' }, 2, showItems).layout
    const rows = blocks.flat()
    expect(rows.filter(({ type }) => type === 'section').map(({ cells }) => wordOf(cells, 0))).toEqual(SECTIONS)
    expect(rows.filter(({ type }) => type === 'total').map(({ cells }) => wordOf(cells, 0))).toEqual(SECTIONS)
    for (const block of blocks) {
      // A title starts a block and is never alone. A total never starts one.
      expect(block.slice(1).some(({ type }) => type === 'section')).toBe(false)
      if (block[0].type === 'section') expect(block.length).toBeGreaterThan(1)
      expect(block[0].type).not.toBe('total')
    }
  })

  it('has the same amounts in both', () => {
    const amounts = (showItems: boolean) => {
      const { layout } = print({ view: 'cogs' }, 2, showItems)
      const { parts, blocks } = print({ view: 'cogs' }).layout
      const shown = parts.flatMap(positions) // the columns that both have
      expect(blocks.length).toBeGreaterThan(0)
      return layout.blocks.flat()
        .filter(({ type, cells }) => type !== 'section' && wordOf(cells, 1) !== 'Item')
        .map(({ cells }) => shown.map((position) => cells[position]))
    }
    expect(amounts(false)).toEqual(amounts(true))
    expect(amounts(false).flat().some((cell) => cell?.kind === 'dollars' && cell.value !== 0)).toBe(true)
  })

  it('shows the items if nothing is left without them', () => {
    const { layout } = print({ view: 'cogs', column: 'unitCost' })
    expect(layout).toEqual(print({ view: 'cogs', column: 'unitCost' }, 2, true).layout)
    expect(layout.items).toBeNull()
    expect(labels(layout)).toContain('Unit cost')
    expect(layout.blocks.flat().some(({ cells }) => wordOf(cells, 1) === 'Item')).toBe(true)
  })

  it('fits on the page and has every period with 12 periods', () => {
    const { parts } = print({ view: 'cogs', count: '12' }).layout
    expect(parts.flatMap(({ groups }) => groups)).toHaveLength(12)
    for (const part of parts) {
      expect(widthOf(part)).toBeLessThanOrEqual(PAGE_WIDTH)
      expect(part.names.map(({ label }) => label)).toEqual(['Report line'])
    }
  })

  it('changes nothing in the other views', () => {
    for (const view of ['value', 'movement']) {
      expect(print({ view }, 2, true).layout).toEqual(print({ view }).layout)
      expect(print({ view }).layout.items).toBeNull()
    }
  })

  it('checks the value in the address', () => {
    expect(readShowItems({ view: 'cogs' })).toEqual({ showItems: false, errors: [] })
    expect(readShowItems({ view: 'cogs', items: 'yes' })).toEqual({ showItems: true, errors: [] })
    for (const items of ['no', '', 'YES', 'yes ', '1', ['yes', 'yes']]) {
      const { showItems, errors } = readShowItems({ view: 'cogs', items })
      expect([items, showItems, errors.length]).toEqual([items, false, 1])
    }
    for (const view of ['value', 'movement', undefined]) {
      expect(readShowItems({ view, items: 'yes' }).errors).toHaveLength(1)
    }
  })

  it('is not part of the choices of a report', () => {
    const { choices, errors } = parseReportSearch({ view: 'cogs', items: 'yes' }, TODAY)
    expect(errors).toEqual([])
    expect(buildPrintHref(choices)).not.toContain('items')
  })
})
