// -----------------------------------------------------------------------------
// Report Table Parts
// -----------------------------------------------------------------------------
// The pieces that the report tables share, so they all look and behave the same.
//
// How a missing dollar value looks:
//   $0.00      a known value of zero
//   No cost    there are units without a known cost
//   Excluded   the item is left out of inventory value
// -----------------------------------------------------------------------------

import { Fragment } from 'react'
import SortButton from '@/components/reports/sort-button'
import { formatUnits, type ColumnHeading } from '@/lib/inventory-value'
import type { SortDirection, SortKey } from '@/lib/report-sort'
import { cn } from '@/lib/utils'

// SKU and name stay in view while the table scrolls sideways. The name starts
// where the SKU ends, so both have a fixed width (w-28 and left-28 match).
// Each fixed cell needs its own solid background, or numbers would show through.
// On a phone they scroll along, because they would cover the whole table.
const SKU_CELL = 'md:sticky left-0 z-10 p-0 text-left'
const NAME_CELL = 'md:sticky left-28 z-10 p-0 text-left border-r border-slate-200'
const SKU_BOX = 'w-28 px-3 break-words'
const NAME_BOX = 'w-52 px-3 break-words'
// One fixed cell across both of them (w-80 is w-28 plus w-52)
const WIDE_CELL = 'md:sticky left-0 z-10 p-0 text-left border-r border-slate-200'
const WIDE_BOX = 'w-80 px-3 break-words'

const HEAD_TEXT = 'text-xs font-semibold uppercase tracking-wide text-slate-500'
export const NUMBER_CELL = 'px-3 py-2 text-right tabular-nums whitespace-nowrap'
// The line on the left of each period. The first one already has the line on the
// right of the name.
export const GROUP_START = 'border-l border-slate-200'
export const groupStart = (index: number) => (index === 0 ? '' : GROUP_START)

// ---- Around the table --------------------------------------------------------

// The name of the view and when it was run, for example "Dec 24, 2026, 3:15 PM"
export function ReportTitle({ title, runAt }: { title: string; runAt: string }) {
  return (
    <div>
      <h3 className="text-lg font-semibold text-slate-800">{title}</h3>
      <p className="text-sm text-slate-500">{`Report run ${runAt}, Eastern time.`}</p>
    </div>
  )
}

// Numbers that do not add up must never go unnoticed. The first line is the
// message, and the others say where the problem is (see lib/report-notes.ts).
export function FailureBox({ lines }: { lines: string[] }) {
  return (
    <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 space-y-1 text-sm text-red-700">
      {lines.map((line, i) => <p key={i} className={i === 0 ? 'font-semibold' : undefined}>{line}</p>)}
    </div>
  )
}

export function TableBox({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      {/* The table scrolls in its own box, so the headings stay in view too */}
      <div role="region" aria-label={label} tabIndex={0} className="max-h-[75vh] overflow-auto">
        {/* Separate borders, because shared ones do not move with fixed cells */}
        <table className="min-w-full w-max border-separate border-spacing-0 text-sm">
          {children}
        </table>
      </div>
    </div>
  )
}

// ---- Headings ----------------------------------------------------------------

// Where a click on a heading goes, and how that column is sorted now.
// `periodIndex` is null for a column that is there once.
export type SortLink = (key: SortKey, periodIndex: number | null) => { href: string; direction: SortDirection | null }

const ariaSort = (direction: SortDirection | null) =>
  direction === null ? undefined : direction === 'asc' ? 'ascending' as const : 'descending' as const

export function ItemHeadings({ sortLink }: { sortLink: SortLink }) {
  const sku = sortLink('sku', null)
  const name = sortLink('name', null)
  return (
    <>
      <th rowSpan={2} scope="col" aria-sort={ariaSort(sku.direction)} className={cn(SKU_CELL, HEAD_TEXT, 'bg-slate-50 border-b border-slate-200 align-bottom')}>
        <div className={cn(SKU_BOX, 'py-2')}><SortButton label="SKU" period={null} {...sku} /></div>
      </th>
      <th rowSpan={2} scope="col" aria-sort={ariaSort(name.direction)} className={cn(NAME_CELL, HEAD_TEXT, 'bg-slate-50 border-b align-bottom')}>
        <div className={cn(NAME_BOX, 'py-2')}><SortButton label="Name" period={null} {...name} /></div>
      </th>
    </>
  )
}

// The same two headings one row lower, with a wide heading above them
export function ItemSubHeadings({ sortLink }: { sortLink: SortLink }) {
  const sku = sortLink('sku', null)
  const name = sortLink('name', null)
  return (
    <>
      <th scope="col" aria-sort={ariaSort(sku.direction)} className={cn(SKU_CELL, HEAD_TEXT, 'bg-slate-50 border-b border-slate-200')}>
        <div className={cn(SKU_BOX, 'py-2')}><SortButton label="SKU" period={null} {...sku} /></div>
      </th>
      <th scope="col" aria-sort={ariaSort(name.direction)} className={cn(NAME_CELL, HEAD_TEXT, 'bg-slate-50 border-b')}>
        <div className={cn(NAME_BOX, 'py-2')}><SortButton label="Name" period={null} {...name} /></div>
      </th>
    </>
  )
}

export function LineHeading({ sortLink }: { sortLink: SortLink }) {
  const line = sortLink('line', null)
  return (
    <th colSpan={2} scope="col" aria-sort={ariaSort(line.direction)} className={cn(WIDE_CELL, HEAD_TEXT, 'bg-slate-50')}>
      <div className={cn(WIDE_BOX, 'pt-2')}><SortButton label="Report line" period={null} {...line} /></div>
    </th>
  )
}

// The name and dates of each period or date, above its own `span` columns
export function ColumnHeadings({ columns, span }: { columns: ColumnHeading[]; span: number }) {
  if (span === 0) return null // only the change columns are shown
  return (
    <>
      {columns.map((column, i) => (
        <th key={column.key} colSpan={span} scope="colgroup"
            className={cn(groupStart(i), 'bg-slate-50 px-3 pt-2 text-center font-normal whitespace-nowrap')}>
          <span className="font-semibold text-slate-800">{column.name}</span>
          <span className="text-slate-500">
            {`${column.dates ? `, ${column.dates}` : ''}${column.isToDate ? ', to date' : ''}`}
          </span>
        </th>
      ))}
    </>
  )
}

export function SubHeading({ label, period, className, href, direction }: {
  label: string
  period: string | null // its name, for a column that is repeated for each period
  className: string
} & ReturnType<SortLink>) {
  return (
    <th scope="col" aria-sort={ariaSort(direction)}
        className={cn(HEAD_TEXT, 'border-b border-b-slate-200 px-3 py-2 text-right whitespace-nowrap', className)}>
      <SortButton label={label} period={period} href={href} direction={direction} />
    </th>
  )
}

// The headings of the columns that are repeated for each period or date
export function PeriodSubHeadings<Key extends SortKey>({ periods, keys, labelOf, sortLink }: {
  periods: ColumnHeading[]
  keys: Key[]
  labelOf: (key: Key) => string
  sortLink: SortLink
}) {
  return (
    <>
      {periods.map((period, i) => (
        <Fragment key={period.key}>
          {keys.map((key, j) => (
            <SubHeading key={key} label={labelOf(key)} period={period.name} {...sortLink(key, i)}
                        className={cn(j === 0 && groupStart(i), 'bg-slate-50')} />
          ))}
        </Fragment>
      ))}
    </>
  )
}

// ---- Rows --------------------------------------------------------------------

// The fixed SKU and name of one item. A failed row is red.
export function ItemCells({ sku, name, isFailed = false }: { sku: string; name: string; isFailed?: boolean }) {
  return (
    <>
      <td className={cn(SKU_CELL, isFailed ? 'bg-red-50' : 'bg-white')}>
        <div className={cn(SKU_BOX, 'py-2 font-mono text-xs', isFailed ? 'text-red-700' : 'text-slate-500')}>{sku}</div>
      </td>
      <th scope="row" className={cn(NAME_CELL, isFailed ? 'bg-red-50 font-medium text-red-700' : 'bg-white font-medium text-slate-800')}>
        <div className={cn(NAME_BOX, 'py-2')}>{name}</div>
      </th>
    </>
  )
}

// One fixed cell in place of the SKU and name. `className` must set a solid
// background.
export function WideCell({ scope, className, children }: {
  scope: 'row' | 'rowgroup'
  className: string
  children: React.ReactNode
}) {
  return (
    <th colSpan={2} scope={scope} className={cn(WIDE_CELL, className)}>
      <div className={cn(WIDE_BOX, 'py-2')}>{children}</div>
    </th>
  )
}

// The fixed cells at the start of the totals row
export function TotalCells({ isFailed = false }: { isFailed?: boolean }) {
  return (
    <>
      <th scope="row" className={cn(SKU_CELL, isFailed ? 'bg-red-50 text-red-700' : 'bg-slate-50')}>
        <div className={cn(SKU_BOX, 'py-3')}>Total</div>
      </th>
      <td className={cn(NAME_CELL, isFailed ? 'bg-red-50' : 'bg-slate-50')}><div className={NAME_BOX} /></td>
    </>
  )
}

export function NoItemsRow({ span }: { span: number }) {
  return (
    <tr>
      <td colSpan={span} className="px-3 py-8 text-center text-slate-400">
        There are no items to show.
      </td>
    </tr>
  )
}

// The heading above the rows of a group. `span` is the number of number columns.
export function GroupHeadingRow({ name, span }: { name: string; span: number }) {
  return (
    <tr className="bg-slate-200">
      <WideCell scope="rowgroup" className="bg-slate-200 font-semibold text-slate-800">{name}</WideCell>
      <td colSpan={span} />
    </tr>
  )
}

// The subtotal below the rows of a group
export function SubtotalRow({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <tr className="bg-slate-50 font-semibold text-slate-800 [&>*]:border-t [&>*]:border-t-slate-300">
      <WideCell scope="row" className="bg-slate-50">{`Subtotal: ${name}`}</WideCell>
      {children}
    </tr>
  )
}

// ---- Numbers -----------------------------------------------------------------

// A number of units in stock. Stock below zero is red and says so in words.
export function Units({ units }: { units: number }) {
  if (units >= 0) return <>{formatUnits(units)}</>
  return (
    <span className="font-semibold text-red-600">
      <span className="mr-1.5 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium">Negative stock</span>
      {formatUnits(units)}
    </span>
  )
}

// The cells of one period, one for each column that is shown
export function PeriodCells<Key extends string>({ keys, periodIndex, className, children }: {
  keys: Key[]
  periodIndex: number
  className?: string
  children: (key: Key) => React.ReactNode
}) {
  return (
    <>
      {keys.map((key, i) => (
        <td key={key} className={cn(NUMBER_CELL, i === 0 && groupStart(periodIndex), className)}>
          {children(key)}
        </td>
      ))}
    </>
  )
}

// A number as a link to the transactions behind it, in a new tab. Without an
// address it is only the number. It is read out as, for example, "25.
// Transactions of STM-005, used, December 2026".
export function TransactionsLink({ href, value, about, children }: {
  href: string | null
  value: string // the number as text, because the label replaces what is inside
  about: string // for example "STM-005, used, December 2026"
  children: React.ReactNode
}) {
  if (href === null) return <>{children}</>
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`${value}. Transactions of ${about}`}
       className="rounded outline-none hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </a>
  )
}

// Writes a dollar amount with the decimals from the report settings. With
// showSign, an increase gets a plus sign.
export type FormatAmount = (amount: number, showSign?: boolean) => string

// A dollar amount, or why there is none
export function Amount({ amount, isExcluded, format }: {
  amount: number | null
  isExcluded: boolean
  format: (amount: number) => string
}) {
  if (isExcluded) return <span className="italic text-slate-400">Excluded</span>
  if (amount === null) return <span className="font-medium text-amber-700">No cost</span>
  return <>{format(amount)}</>
}

// Below the dollars of several items: they are not everything, so say what is
// missing. Without known dollars, "No cost" above it already says so.
export function NoCostNote({ dollars, noCostItems }: { dollars: number | null; noCostItems: number }) {
  if (dollars === null || noCostItems === 0) return null
  return (
    <div className="text-xs font-normal text-amber-700">
      {noCostItems === 1 ? '1 item has no cost' : `${noCostItems} items have no cost`}
    </div>
  )
}
