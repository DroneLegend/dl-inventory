// -----------------------------------------------------------------------------
// Transaction History
// -----------------------------------------------------------------------------
// Turns what the database recorded about one transaction into a readable list:
// who entered it, every correction, and every price entered, corrected or
// removed. Newest first.
//
// There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

import { formatUnitCost } from './costs'
import { formatDateOnly, formatTimestamp } from './dates'
import { getTransactionKind } from './transaction-edit'
import { personName } from './utils'

// ---- What the database holds -------------------------------------------------

// One row of transaction_change_log or cost_change_log. The values are a full
// copy of the changed row; only the parts used here are listed.
type LogRow<Values> = {
  id: string
  action: 'corrected' | 'removed'
  old_values: Values
  new_values: Values | null // null when the row was removed
  changed_by: string | null
  changed_at: string
}
export type TransactionLogRow = LogRow<{
  transaction_date: string
  notes: string | null
  reason_id: string | null
  kit_type_id: string | null
}>
export type PriceRow = { unit_cost: number; created_by: string | null; created_at: string }
export type PriceLogRow = LogRow<PriceRow>

export type HistoryInput = {
  transaction: { transaction_type: string; created_by: string | null; created_at: string }
  transactionLog: TransactionLogRow[]
  price: PriceRow | null // the price now
  priceLog: PriceLogRow[]
  // Names for the ids above, including retired reasons and kit types
  reasons: { id: string; name: string }[]
  kitTypes: { id: string; name: string }[]
  people: { id: string; full_name: string | null; email: string }[]
}

// ---- What is shown -----------------------------------------------------------

export type HistoryEntry = {
  id: string // different for every entry
  title: string // "Corrected by Scott, Jan 5, 2027, 3:10 PM"
  lines: string[] // "Date: Jan 4, 2027 → Jan 5, 2027"
}

// ---- Helpers -----------------------------------------------------------------

// The name for an id, or what to show if there is no id
function nameOf(list: { id: string; name: string }[], id: string | null, empty: string): string {
  if (id === null) return empty
  return list.find((entry) => entry.id === id)?.name ?? 'Unknown'
}

// Everyone whose name the history needs, each id once
export function peopleInHistory(
  input: Pick<HistoryInput, 'transaction' | 'transactionLog' | 'price' | 'priceLog'>
): string[] {
  const ids = [
    input.transaction.created_by,
    input.price?.created_by,
    ...input.transactionLog.map((row) => row.changed_by),
    ...input.priceLog.flatMap((row) => [row.changed_by, row.old_values.created_by]),
  ]
  return Array.from(new Set(ids.filter((id): id is string => typeof id === 'string')))
}

// Every time a price was entered. Adding a price is not logged, but each price
// row stores who added it and when, and the log keeps a copy of old rows. Rows
// with the same created_at are one price that was corrected along the way.
function findEnteredPrices(price: PriceRow | null, priceLog: PriceLogRow[]): PriceRow[] {
  const oldestFirst = [...priceLog].sort((a, b) => compareTimes(a.changed_at, b.changed_at))
  const entered = new Map<number, PriceRow>()
  // The oldest copy holds the first amount. The current row comes last, so it
  // only counts for a price that was never corrected.
  for (const row of [...oldestFirst.map((log) => log.old_values), ...(price ? [price] : [])]) {
    const time = Date.parse(row.created_at)
    if (!entered.has(time)) entered.set(time, row)
  }
  return Array.from(entered.values())
}

// Sorts oldest first. JavaScript dates drop the microseconds, so the text
// decides between two moments in the same millisecond.
function compareTimes(a: string, b: string): number {
  return Date.parse(a) - Date.parse(b) || (a < b ? -1 : a > b ? 1 : 0)
}

// ---- Building the list -------------------------------------------------------

export function buildTransactionHistory(input: HistoryInput): HistoryEntry[] {
  const { transaction, transactionLog, price, priceLog, reasons, kitTypes, people } = input

  // "Corrected by Scott, Jan 5, 2027, 3:10 PM". Changes made without a
  // signed-in user, such as in the SQL Editor, have nobody to name.
  function title(what: string, personId: string | null, time: string): string {
    if (personId === null) {
      const start = what === 'Corrected' ? '' : `${what}. `
      return `${start}Changed outside the app, ${formatTimestamp(time)}`
    }
    const person = people.find((p) => p.id === personId)
    return `${what} by ${person ? personName(person) : 'Unknown'}, ${formatTimestamp(time)}`
  }

  // The four values of a transaction as text, in the order they are shown
  function describe(values: TransactionLogRow['old_values']): [label: string, text: string][] {
    const kind = getTransactionKind(transaction.transaction_type, {
      reasonId: values.reason_id, kitTypeId: values.kit_type_id,
    })
    const needsReason = kind === 'shipment' || kind === 'adjustment'
    return [
      ['Date', formatDateOnly(values.transaction_date)],
      ['Reason', nameOf(reasons, values.reason_id, needsReason ? 'Unclassified' : 'None')],
      ['Kit type', nameOf(kitTypes, values.kit_type_id, 'None')],
      ['Note', values.notes || 'None'],
    ]
  }

  const events: (HistoryEntry & { time: string })[] = []

  // Corrections of the date, reason, kit type and note
  for (const row of transactionLog) {
    if (row.new_values === null) continue // only for a deleted transaction
    const { old_values: before, new_values: after } = row
    // Compare the stored values, not the text: two reasons could share a name
    const changed = [
      before.transaction_date !== after.transaction_date,
      before.reason_id !== after.reason_id,
      before.kit_type_id !== after.kit_type_id,
      before.notes !== after.notes,
    ]
    const newTexts = describe(after)
    events.push({
      id: `correction-${row.id}`,
      time: row.changed_at,
      title: title('Corrected', row.changed_by, row.changed_at),
      lines: describe(before)
        .map(([label, text], i) => `${label}: ${text} → ${newTexts[i][1]}`)
        .filter((_, i) => changed[i]),
    })
  }

  // Prices corrected and removed
  for (const row of priceLog) {
    const oldPrice = formatUnitCost(row.old_values.unit_cost)
    events.push({
      id: `price-change-${row.id}`,
      time: row.changed_at,
      title: title(row.new_values ? 'Price corrected' : 'Price removed', row.changed_by, row.changed_at),
      lines: [
        row.new_values
          ? `Price per unit: ${oldPrice} → ${formatUnitCost(row.new_values.unit_cost)}`
          : `Price per unit: ${oldPrice} → None`,
      ],
    })
  }

  // Prices entered
  for (const row of findEnteredPrices(price, priceLog)) {
    events.push({
      id: `price-entered-${row.created_at}`,
      time: row.created_at,
      title: title('Price entered', row.created_by, row.created_at),
      lines: [`Price per unit: ${formatUnitCost(row.unit_cost)}`],
    })
  }

  // Newest first. Entering the transaction always came before everything else.
  events.sort((a, b) => compareTimes(b.time, a.time))
  return [
    ...events.map(({ id, title, lines }) => ({ id, title, lines })),
    {
      id: 'entered',
      title: title('Entered', transaction.created_by, transaction.created_at),
      lines: [],
    },
  ]
}
