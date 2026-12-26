// -----------------------------------------------------------------------------
// Build a Report
// -----------------------------------------------------------------------------
// Puts the steps of a report in order: choose the items, calculate, arrange the
// view, hide empty items, sort, make the groups and find the links. Each step has
// its own file, and nothing is calculated here.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { buildCogsView } from './cogs-view'
import { buildValueView, columnsFromDates, columnsFromPeriods, type ValueRow } from './inventory-value'
import { buildMovementView } from './movement-view'
import { shownColumns } from './report-columns'
import type { ReportData, ReportItemInfo } from './report-data'
import type { FinishedReport } from './report-export'
import {
  checkFilters,
  chooseItems,
  countFilters,
  describeFilters,
  emptyInPeriods,
  emptyOnDates,
  optionOf,
  type FilterOptions,
} from './report-filters'
import { groupMovementRows, groupValueRows, type GroupPlan } from './report-groups'
import { buildReportLinks, type ReportLinks } from './report-links'
import type { ReportChoices } from './report-periods'
import { periodId, sortCogsView, sortMovementRows, sortValueRows } from './report-sort'
import { buildDateBalances, buildPeriodReports, type Period } from './reports'

type Input = {
  data: ReportData
  options: FilterOptions
  choices: ReportChoices // already checked by lib/report-periods.ts
  periods: Period[]
  dates: string[]
  today: string
}
type Built = { report: FinishedReport; error: null } | { report: null; error: string }

// The returned choices have the filters as they are really used
export function buildReport(input: Input):
  { choices: ReportChoices } & ((Built & { report: FinishedReport; links: ReportLinks }) | (Built & { report: null })) {
  const { data, options } = input
  const refuse = (error: string) => ({ report: null, error, choices: input.choices })

  const { filters, error } = checkFilters(input.choices.filters, options)
  if (error !== null) return refuse(error)
  const choices = { ...input.choices, filters }

  const items = chooseItems(data, filters, options)
  if (countFilters(filters) > 0 && items.length === 0) return { ...refuse('No items match these filters.'), choices }

  const built = buildForItems({ ...input, choices }, items)
  if (built.error !== null) return { ...built, choices }
  // The transactions behind the numbers, for the page
  const links = buildReportLinks({
    transactions: data.transactions, lists: data, itemIds: items.map((item) => item.id), ranges: built.report.ranges,
  })
  if (countFilters(filters) === 0) return { ...built, links, choices }

  // ---- The notice above the table ----
  const words = describeFilters(filters, options)
  let notice: string
  if (built.report.kind === 'cogs') {
    notice = `Filtered to ${items.length} of ${data.items.length} items. The totals cover only these items. ${words}`
  } else {
    // How many items the same report shows without filters
    const all = buildForItems({ ...input, choices }, data.items)
    if (all.error !== null) return { ...all, choices }
    notice = `Filtered: ${countRows(built.report)} of ${countRows(all.report)} items. The totals cover only these items. ${words}`
  }
  return { report: { ...built.report, notice }, links, error: null, choices }
}

const countRows = (report: FinishedReport) => (report.kind === 'cogs' ? 0 : report.view.rows.length)

function buildForItems({ data, options, choices, periods, dates, today }: Input, items: ReportItemInfo[]): Built {
  const refuse = (error: string): Built => ({ report: null, error })
  // Only the items are chosen. Every transaction and cost still goes along, and
  // lib/reports.ts ignores those of other items.
  const calculation = { ...data, items, today }

  // Leave out the empty items, and say how many there were
  function hide<View extends { rows: { itemId: string }[] }>(view: View, empty: Set<string>, where: string) {
    if (!choices.hideEmpty) return { view }
    const rows = view.rows.filter((row) => !empty.has(row.itemId))
    const count = view.rows.length - rows.length
    return {
      view: { ...view, rows },
      hiddenNote: `${count} ${count === 1 ? 'item' : 'items'} with ${where} ${count === 1 ? 'is' : 'are'} hidden. The totals stay the same.`,
    }
  }

  // The names of the periods or dates in the page address, in the same order as
  // the columns
  const periodIds = choices.mode === 'dates' ? dates : periods.map(periodId)
  const { group, show, sort } = choices
  const layout = { show, columns: shownColumns(choices.view, choices.columns, show, periodIds.length), periodIds }
  // Groups keep the order of the rows, so sorting comes first
  const sortValue = <View extends { rows: ValueRow[] }>(view: View) =>
    ({ ...view, rows: sortValueRows(view.rows, sort, periodIds) })

  let plan: GroupPlan | null = null
  if (group !== 'item') {
    const groups = new Map(items.map((item) => [item.id, optionOf(item, group, options)]))
    // Every row is one of these items, so each one is there
    plan = { options: options[group], groupOf: (itemId) => groups.get(itemId)! }
  }

  // ---- Balances on dates ----
  if (choices.mode === 'dates') {
    const { balances, error } = buildDateBalances({ ...calculation, dates })
    if (error !== null) return refuse(error)
    const columns = columnsFromDates(balances)
    const shown = hide(buildValueView(items, columns), emptyOnDates(balances), 'zero stock on every date shown')
    const view = sortValue(shown.view)
    return {
      report: {
        kind: 'value', columns, layout, ...shown, view,
        ranges: balances.map(({ date }) => ({ start: date, end: date })),
        ...(plan ? { grouped: groupValueRows(columns, view, plan) } : {}),
      },
      error: null,
    }
  }

  // ---- Periods ----
  const { reports, error } = buildPeriodReports({ ...calculation, periods })
  if (error !== null) return refuse(error)
  const ranges = reports.map(({ start, end }) => ({ start, end }))
  const nothing = 'zero stock and no activity'
  switch (choices.view) {
    case 'cogs':
      return {
        report: {
          kind: 'cogs', ranges, layout,
          view: sortCogsView(buildCogsView(items, reports, choices.type, choices.fiscal), sort, periodIds),
        },
        error: null,
      }
    case 'movement': {
      const shown = hide(buildMovementView(items, reports, choices.type, choices.fiscal), emptyInPeriods(reports), nothing)
      const view = { ...shown.view, rows: sortMovementRows(shown.view.rows, sort, periodIds, show) }
      return {
        report: {
          kind: 'movement', ranges, layout, ...shown, view,
          ...(plan ? { grouped: groupMovementRows(view, plan) } : {}),
        },
        error: null,
      }
    }
    case 'value': {
      const columns = columnsFromPeriods(reports, choices.type, choices.fiscal)
      const shown = hide(buildValueView(items, columns), emptyInPeriods(reports), nothing)
      const view = sortValue(shown.view)
      return {
        report: {
          kind: 'value', ranges, columns, layout, ...shown, view,
          ...(plan ? { grouped: groupValueRows(columns, view, plan) } : {}),
        },
        error: null,
      }
    }
  }
}
