// -----------------------------------------------------------------------------
// Report Links
// -----------------------------------------------------------------------------
// The addresses of the Transaction Log behind the numbers of a report. The units
// of the transactions found there add up to the number that was clicked. (Stock
// that is used is negative there and positive in the report.)
//
// A function returns null when the number must not be a link: nothing is behind
// it, or the Transaction Log would show more than the number holds.
//
// Nothing is calculated here. There is no database code either, so it can be
// tested on its own.
// -----------------------------------------------------------------------------

import type { SectionKey } from './cogs-view'
import { addDays } from './report-periods'
import type { Period, ReportTransaction } from './reports'
import {
  buildTransactionsHref,
  EMPTY_FILTERS,
  reportLineOf,
  type ReportLineLists,
  type TransactionFilters,
} from './transaction-search'

type LinkTransaction = Pick<
  ReportTransaction, 'item_id' | 'transaction_type' | 'transaction_date' | 'kit_type_id' | 'reason_id'
>

// The last value is always the position of the period or date in the report
export type ReportLinks = {
  // A balance at the end of a period or date
  balance: (itemId: string, periodIndex: number) => string | null
  // A column of the Movement view
  movement: (itemId: string, column: string, periodIndex: number) => string | null
  // An item of a report line, or the line itself without an item
  cogs: (section: SectionKey, line: string, itemId: string | null, periodIndex: number) => string | null
}

// For a user who cannot open the Transaction Log: no number is a link
export const NO_REPORT_LINKS: ReportLinks = {
  balance: () => null,
  movement: () => null,
  cogs: () => null,
}

const COGS_TYPES = { shipments: 'consume', adjustments: 'adjust' } as const

export function buildReportLinks({ transactions, lists, itemIds, ranges }: {
  transactions: LinkTransaction[] // every one, also of items that the filters left out
  lists: ReportLineLists
  itemIds: string[] // the items of the report
  ranges: Period[] // the first and last day of each period, never after today
}): ReportLinks {
  const byItem = new Map<string, LinkTransaction[]>()
  for (const transaction of transactions) {
    const others = byItem.get(transaction.item_id)
    if (others) others.push(transaction)
    else byItem.set(transaction.item_id, [transaction])
  }

  const linkFor = (filters: Partial<TransactionFilters>) => buildTransactionsHref({ ...EMPTY_FILTERS, ...filters })

  // Everything of an item from the first transaction through a day
  function through(item: string, to: string): string | null {
    const isEmpty = !byItem.get(item)?.some((t) => t.transaction_date <= to)
    return isEmpty ? null : linkFor({ item, to })
  }

  // What an item did in a period
  function inPeriod(item: string, type: TransactionFilters['type'], types: string[], { start, end }: Period) {
    const isEmpty = !byItem.get(item)?.some((t) =>
      types.includes(t.transaction_type) && t.transaction_date >= start && t.transaction_date <= end)
    return isEmpty ? null : linkFor({ item, type, from: start, to: end })
  }

  // The items on each report line in each period, by section and line
  const reported = new Set(itemIds)
  const lineKey = (type: string, line: string) => JSON.stringify([type, line])
  const itemsOnLines = ranges.map(({ start, end }) => {
    const onLines = new Map<string, Set<string>>()
    for (const t of transactions) {
      if (t.transaction_date < start || t.transaction_date > end) continue
      const line = reportLineOf(t, lists)
      if (line === null) continue
      const key = lineKey(t.transaction_type, line)
      onLines.set(key, (onLines.get(key) ?? new Set()).add(t.item_id))
    }
    return onLines
  })

  return {
    balance: (itemId, i) => through(itemId, ranges[i].end),
    movement: (itemId, column, i) => {
      switch (column) {
        case 'opening': return through(itemId, addDays(ranges[i].start, -1))
        case 'received': return inPeriod(itemId, 'received', ['receive', 'return'], ranges[i])
        case 'used': return inPeriod(itemId, 'consume', ['consume'], ranges[i])
        case 'adjustments': return inPeriod(itemId, 'adjust', ['adjust'], ranges[i])
        case 'closing': return through(itemId, ranges[i].end)
        default: return null // a cost change is not a transaction
      }
    },
    cogs: (section, line, itemId, i) => {
      if (section === 'costChange') return null
      const type = COGS_TYPES[section]
      const onLine = itemsOnLines[i].get(lineKey(type, line))
      if (!onLine) return null
      const search = { type, line, from: ranges[i].start, to: ranges[i].end }
      if (itemId !== null) return onLine.has(itemId) ? linkFor({ ...search, item: itemId }) : null
      // The log would also show items that the filters left out of this line
      return Array.from(onLine).every((id) => reported.has(id)) ? linkFor(search) : null
    },
  }
}
