// -----------------------------------------------------------------------------
// COGS by Report Line View
// -----------------------------------------------------------------------------
// Arranges the results of lib/reports.ts as the "COGS by report line" table:
// three separate sections, one row for each report line, and below each line its
// items. All amounts come from lib/reports.ts. This file only puts them in order
// and collects the notes below the table.
//
// How to read the dollars of a line, a total or an item:
//   a number                     the known dollars. 0 really means $0.00.
//   null, isExcluded is false    "No cost": nothing in it has known dollars
//   null, isExcluded is true     everything in it is left out of inventory value
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { headingFromPeriod, type ColumnHeading } from './inventory-value'
import type { PeriodType } from './report-periods'
import { UNCLASSIFIED, type LineItem, type PeriodReport, type ReportSection } from './reports'

type Item = { id: string; sku: string; name: string }

// The three sections, in the order they are shown
export const COGS_SECTIONS = [
  { key: 'shipments', title: 'Shipments (cost of goods sold)', name: 'Shipments', totalLabel: 'Total shipments' },
  { key: 'adjustments', title: 'Adjustments', name: 'Adjustments', totalLabel: 'Total adjustments' },
  { key: 'costChange', title: 'Cost change', name: 'Cost change', totalLabel: 'Total cost change' },
] as const satisfies readonly { key: keyof PeriodReport['cogs']; title: string; name: string; totalLabel: string }[]
export type SectionKey = (typeof COGS_SECTIONS)[number]['key']

// One line or total in one period
export type LineCell = {
  units: number
  dollars: number | null
  isExcluded: boolean
  noCostItems: number // items missing from the dollars, because they have no cost
}
// One item of a line in one period
export type ItemCell = Pick<LineItem, 'units' | 'dollars' | 'isExcluded' | 'averageUnitCost'>

// Every `cells` list has one entry for each period, in the same order
export type CogsItem = { itemId: string; sku: string; name: string; cells: ItemCell[] }
export type CogsLine = {
  key: string // also different from the same line in another section
  name: string
  isUnclassified: boolean
  cells: LineCell[]
  items: CogsItem[]
}
export type CogsSection = {
  key: SectionKey
  title: string
  totalLabel: string
  lines: CogsLine[]
  totals: LineCell[]
}

// SKUs of one section in one period
type SectionSkus = { key: SectionKey; name: string }
export type CogsPeriod = ColumnHeading & {
  failures: (SectionSkus & { skus: string[] })[]
  // Only sections that leave something out
  leftOut: (SectionSkus & { noCostSkus: string[]; excludedSkus: string[] })[]
}

export type CogsView = {
  periods: CogsPeriod[]
  sections: CogsSection[]
  hasFailures: boolean
  hasUnclassified: boolean
}

// ---- Cells -------------------------------------------------------------------

// A line or section total. It holds known dollars only, so without any it would
// say $0.00 for something that is not worth nothing.
function lineCell(
  { units, dollars, noCostItems }: { units: number; dollars: number; noCostItems: number },
  items: LineItem[]
): LineCell {
  const isUnknown = items.length > 0 && items.every((item) => item.dollars === null)
  return {
    units,
    dollars: isUnknown ? null : dollars,
    isExcluded: isUnknown && noCostItems === 0,
    noCostItems,
  }
}

// A line without any entries in a period
const EMPTY_LINE = { units: 0, dollars: 0, noCostItems: 0 }

// Unclassified always comes last, because it is work that is left to do
function compareLines(a: string, b: string): number {
  if (a === b) return 0
  if (a === UNCLASSIFIED) return 1
  if (b === UNCLASSIFIED) return -1
  return a.localeCompare(b)
}

// ---- The table ---------------------------------------------------------------

// The periods must already be oldest first, as lib/report-periods.ts gives them
// `fiscal` is the first month of the fiscal year
export function buildCogsView(items: Item[], reports: PeriodReport[], type: PeriodType, fiscal = 1): CogsView {
  const sorted = [...items].sort((a, b) => a.sku.localeCompare(b.sku))

  // The SKUs of these items, each once and in the order of the table
  function skusOf(itemIds: string[]): string[] {
    const wanted = new Set(itemIds)
    return sorted.filter((item) => wanted.has(item.id)).map((item) => item.sku)
  }

  function buildLine(sectionKey: SectionKey, name: string, perPeriod: ReportSection[]): CogsLine {
    // This line in each period, or undefined where it has no entries
    const found = perPeriod.map((section) => section.lines.find((line) => line.reportLine === name))
    const byItem = found.map((line) => new Map(line?.items.map((item) => [item.itemId, item])))

    return {
      key: `${sectionKey}:${name}`,
      name,
      isUnclassified: name === UNCLASSIFIED,
      cells: found.map((line) => lineCell(line ?? EMPTY_LINE, line?.items ?? [])),
      items: sorted.flatMap((item): CogsItem[] => {
        const entries = byItem.map((entriesById) => entriesById.get(item.id))
        const known = entries.find((entry) => entry !== undefined)
        if (!known) return [] // not on this line in any period
        return [{
          itemId: item.id,
          sku: item.sku,
          name: item.name,
          cells: entries.map((entry) =>
            entry ?? { units: 0, dollars: known.isExcluded ? null : 0, isExcluded: known.isExcluded, averageUnitCost: null }
          ),
        }]
      }),
    }
  }

  const sections = COGS_SECTIONS.map(({ key, title, totalLabel }): CogsSection => {
    const perPeriod = reports.map((report) => report.cogs[key])
    // Every line that exists in any period, once
    const names = Array.from(
      new Set(perPeriod.flatMap((section) => section.lines.map((line) => line.reportLine)))
    ).sort(compareLines)
    return {
      key,
      title,
      totalLabel,
      lines: names.map((name) => buildLine(key, name, perPeriod)),
      totals: perPeriod.map((section) => lineCell(section, section.lines.flatMap((line) => line.items))),
    }
  })

  const periods = reports.map((report): CogsPeriod => ({
    ...headingFromPeriod(report, type, fiscal),
    failures: COGS_SECTIONS.flatMap(({ key, name }) => {
      const { units, dollars, failedItemIds } = report.cogs[key].check
      if (units !== 'failed' && dollars !== 'failed') return []
      return [{ key, name, skus: skusOf(failedItemIds) }]
    }),
    leftOut: COGS_SECTIONS.flatMap(({ key, name }) => {
      const entries = report.cogs[key].lines.flatMap((line) => line.items)
      const idsWhere = (matches: (entry: LineItem) => boolean) =>
        entries.filter(matches).map((entry) => entry.itemId)
      const noCostSkus = skusOf(idsWhere((entry) => !entry.isExcluded && entry.dollars === null))
      const excludedSkus = skusOf(idsWhere((entry) => entry.isExcluded))
      if (noCostSkus.length === 0 && excludedSkus.length === 0) return []
      return [{ key, name, noCostSkus, excludedSkus }]
    }),
  }))

  return {
    periods,
    sections,
    hasFailures: periods.some((period) => period.failures.length > 0),
    hasUnclassified: sections.some((section) => section.lines.some((line) => line.isUnclassified)),
  }
}
