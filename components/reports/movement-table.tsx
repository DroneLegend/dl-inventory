// -----------------------------------------------------------------------------
// Movement Table
// -----------------------------------------------------------------------------
// One row for each item, and for each period: opening, received, used,
// adjustments, cost change and closing, in units with the dollars below them.
// Everything is worked out in lib/movement-view.ts. This file only shows it.
// -----------------------------------------------------------------------------

import {
  Amount,
  ColumnHeadings,
  FailureBox,
  GroupHeadingRow,
  ItemCells,
  ItemHeadings,
  NoCostNote,
  NoItemsRow,
  PeriodCells,
  PeriodSubHeadings,
  ReportTitle,
  SubtotalRow,
  TableBox,
  TotalCells,
  TransactionsLink,
  Units,
  type FormatAmount,
  type SortLink,
} from '@/components/reports/table-parts'
import { formatUnits, type DollarDecimals } from '@/lib/inventory-value'
import {
  type MovementPeriod,
  type MovementView,
  type MovementViewRow,
} from '@/lib/movement-view'
import { columnLabel, isColumn, type ColumnKey, type Layout, type Show } from '@/lib/report-columns'
import type { Grouped, MovementGroup, Subtotal } from '@/lib/report-groups'
import type { ReportLinks } from '@/lib/report-links'
import { groupFailures, movementFailures, movementNotes } from '@/lib/report-notes'
import { cn } from '@/lib/utils'

export default function MovementTable({ view, layout, grouped, links, sortLink, runAt, formatAmount, decimals }: {
  view: MovementView
  layout: Layout
  grouped?: Grouped<MovementGroup> // only when the rows are in groups
  links: ReportLinks
  sortLink: SortLink
  runAt: string // for example "Dec 24, 2026, 3:15 PM"
  formatAmount: FormatAmount
  decimals: DollarDecimals // for amounts inside a sentence
}) {
  const { periods, rows, totals, hasFailures } = view
  const { show } = layout
  const keys = layout.columns.filter(isMovementColumn)
  const groupProblems = groupFailures(grouped?.problems ?? [], decimals)
  const numberColumns = periods.length * keys.length
  const totalsFailed = periods.some((period) => period.failedTotals !== null)

  const itemRow = (row: MovementViewRow) => (
    <ItemRow key={row.itemId} row={row} periods={periods} keys={keys} show={show} links={links} formatAmount={formatAmount} />
  )

  return (
    <section className="space-y-4">
      <ReportTitle title="Movement" runAt={runAt} />

      <p className="text-sm text-slate-700">
        Opening + Received - Used + Adjustments + Cost change = Closing
      </p>

      {hasFailures ? (
        <FailureBox lines={movementFailures(view, decimals)} />
      ) : (
        <p className="text-sm text-green-700">Every item that could be checked balances.</p>
      )}

      {groupProblems.length > 0 && <FailureBox lines={groupProblems} />}

      <TableBox label="Movement table">
        <thead className="sticky top-0 z-20">
          <tr>
            <ItemHeadings sortLink={sortLink} />
            <ColumnHeadings columns={periods} span={keys.length} />
          </tr>
          <tr>
            <PeriodSubHeadings periods={periods} keys={keys} sortLink={sortLink}
                               labelOf={(key) => columnLabel('movement', key)} />
          </tr>
        </thead>

        {grouped && rows.length > 0 ? (
          grouped.groups.map((group) => (
            <tbody key={group.key}>
              <GroupHeadingRow name={group.name} span={numberColumns} />
              {group.rows.map(itemRow)}
              <SubtotalRow name={group.name}>
                {group.cells.map((cells, i) => (
                  <PeriodCells key={periods[i].key} keys={keys} periodIndex={i}>
                    {(key) => <MovementCell column={key} show={show} {...cells[key]} isExcluded={group.isExcluded}
                                            formatAmount={formatAmount} />}
                  </PeriodCells>
                ))}
              </SubtotalRow>
            </tbody>
          ))
        ) : (
          <tbody>
            {rows.map(itemRow)}
            {rows.length === 0 && <NoItemsRow span={2 + numberColumns} />}
          </tbody>
        )}

        <tfoot className={cn('font-semibold', totalsFailed ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-800')}>
          <tr className="[&>*]:border-t-2 [&>*]:border-t-slate-300">
            <TotalCells isFailed={totalsFailed} />
            {periods.map((period, i) => (
              <PeriodCells key={period.key} keys={keys} periodIndex={i}>
                {(key) => (
                  <MovementCell column={key} show={show} units={period.totals.units[key]} {...totals[i][key]} noCostItems={0}
                                formatAmount={formatAmount} />
                )}
              </PeriodCells>
            ))}
          </tr>
        </tfoot>
      </TableBox>

      {/* What the dollar totals leave out, and what could not be checked */}
      <div className="space-y-3 text-sm text-slate-600">
        {periods.map((period) => <PeriodNotes key={period.key} period={period} decimals={decimals} />)}
      </div>
    </section>
  )
}

// ---- Pieces ------------------------------------------------------------------

type MovementColumn = keyof MovementView['totals'][number]
const isMovementColumn = (key: ColumnKey): key is MovementColumn & ColumnKey<'movement'> =>
  isColumn('movement', key)

// One item, with every period
function ItemRow({ row, periods, keys, show, links, formatAmount }: {
  row: MovementViewRow
  periods: MovementPeriod[]
  keys: MovementColumn[]
  show: Show
  links: ReportLinks
  formatAmount: FormatAmount
}) {
  return (
    <tr className={cn('[&>*]:border-b [&>*]:border-slate-100', row.isFailed && 'bg-red-50 text-red-700')}>
      <ItemCells sku={row.sku} name={row.name} isFailed={row.isFailed} />
      {row.cells.map((cell, i) => (
        <PeriodCells key={periods[i].key} keys={keys} periodIndex={i}>
          {(key) => (
            <MovementCell
              column={key} show={show} units={cell.units[key]} dollars={cell.dollars[key]}
              isExcluded={cell.isExcluded} noCostItems={0} formatAmount={formatAmount}
              link={{
                href: links.movement(row.itemId, key, i),
                about: `${row.sku}, ${columnLabel('movement', key).toLowerCase()}, ${periods[i].name}`,
              }}
            />
          )}
        </PeriodCells>
      ))}
    </tr>
  )
}

// One cell: units, with the dollars below them, or only one of the two. Only an
// item has a link, and only the subtotals of groups say how many items have no
// cost.
function MovementCell({ column, show, units, dollars, isExcluded, noCostItems, link, formatAmount }: Subtotal & {
  column: MovementColumn
  show: Show
  isExcluded: boolean
  link?: { href: string | null; about: string }
  formatAmount: FormatAmount
}) {
  const isBalance = column === 'opening' || column === 'closing'
  // These two can go either way, so they always show a plus or minus sign
  const showSign = column === 'adjustments' || column === 'costChange'
  const linked = (value: string, content: React.ReactNode) =>
    link ? <TransactionsLink {...link} value={value}>{content}</TransactionsLink> : content

  const amount = (
    <Amount amount={dollars} isExcluded={isExcluded} format={(value) => formatAmount(value, showSign)} />
  )
  return (
    <>
      {show !== 'dollars' && (
        <div>
          {/* A cost change moves no units. The space keeps its dollars in line. */}
          {column === 'costChange' ? '\u00a0' : linked(
            formatUnits(units, showSign),
            isBalance ? <Units units={units} /> : formatUnits(units, showSign)
          )}
        </div>
      )}
      {show !== 'units' && (
        // Small below the units, but not on its own
        <div className={show === 'both' ? 'text-xs font-normal' : undefined}>
          {/* "No cost" and "Excluded" are not links */}
          {dollars === null || isExcluded ? amount : linked(formatAmount(dollars, showSign), amount)}
        </div>
      )}
      {show !== 'units' && <NoCostNote dollars={dollars} noCostItems={noCostItems} />}
    </>
  )
}

function PeriodNotes({ period, decimals }: { period: MovementPeriod; decimals: DollarDecimals }) {
  const { lines, warning } = movementNotes(period, decimals)
  return (
    <div className="space-y-1">
      <p className="font-medium text-slate-800">{period.name}</p>
      {lines.map((line, i) => <p key={i}>{line}</p>)}
      {warning !== null && <p className="text-amber-700">{warning}</p>}
    </div>
  )
}
