// -----------------------------------------------------------------------------
// COGS by Report Line Table
// -----------------------------------------------------------------------------
// Three separate sections: shipments, adjustments and cost change. Each has one
// row for each report line, which opens to show its items, and its own total.
// Everything is worked out in lib/cogs-view.ts. This file only shows it, and
// cogs-lines.tsx opens and closes the lines.
// -----------------------------------------------------------------------------

import { Fragment } from 'react'
import { LineButton, LineItems, OpenCloseAllButtons, OpenLinesProvider } from '@/components/reports/cogs-lines'
import {
  Amount,
  ColumnHeadings,
  FailureBox,
  ItemCells,
  ItemSubHeadings,
  LineHeading,
  NoCostNote,
  PeriodCells,
  PeriodSubHeadings,
  ReportTitle,
  TableBox,
  TransactionsLink,
  WideCell,
  type FormatAmount,
  type SortLink,
} from '@/components/reports/table-parts'
import type { CogsPeriod, CogsView, ItemCell, LineCell, SectionKey } from '@/lib/cogs-view'
import { formatUnitCost } from '@/lib/costs'
import { formatUnits } from '@/lib/inventory-value'
import { columnLabel, type ColumnKey, type Layout } from '@/lib/report-columns'
import type { ReportLinks } from '@/lib/report-links'
import { cogsFailures, cogsLeftOutNotes, SEPARATE_SECTIONS_NOTE, unclassifiedNote } from '@/lib/report-notes'
import { cn } from '@/lib/utils'

// Adjustments and cost changes can go either way, so they show a plus or minus sign
const showsSign = (section: SectionKey) => section !== 'shipments'
// A cost change moves no units
const hasUnits = (section: SectionKey) => section !== 'costChange'

export default function CogsTable({ view, layout, links, sortLink, runAt, formatAmount }: {
  view: CogsView
  layout: Layout
  links: ReportLinks
  sortLink: SortLink
  runAt: string // for example "Dec 24, 2026, 3:15 PM"
  formatAmount: FormatAmount
}) {
  const { periods, sections, hasFailures } = view
  const unclassified = unclassifiedNote(view)
  const keys = layout.columns

  return (
    <section className="space-y-4">
      <ReportTitle title="COGS by report line" runAt={runAt} />

      {hasFailures ? (
        <FailureBox lines={cogsFailures(view)} />
      ) : (
        <p className="text-sm text-green-700">
          The shipments, adjustments and cost changes that could be checked match the Movement view.
        </p>
      )}

      <OpenLinesProvider>
        <OpenCloseAllButtons lineKeys={sections.flatMap((section) => section.lines.map((line) => line.key))} />

        <TableBox label="COGS by report line table">
          <thead className="sticky top-0 z-20">
            <tr>
              <LineHeading sortLink={sortLink} />
              <ColumnHeadings columns={periods} span={keys.length} />
            </tr>
            <tr>
              <ItemSubHeadings sortLink={sortLink} />
              <PeriodSubHeadings periods={periods} keys={keys} sortLink={sortLink}
                                 labelOf={(key) => columnLabel('cogs', key)} />
            </tr>
          </thead>

          {sections.map((section) => (
            <tbody key={section.key}>
              <tr className="bg-slate-200">
                <WideCell scope="rowgroup" className="bg-slate-200 font-semibold text-slate-800">
                  {section.title}
                </WideCell>
                <td colSpan={periods.length * keys.length} />
              </tr>

              {section.lines.map((line) => (
                <Fragment key={line.key}>
                  <tr className={cn(
                    '[&>*]:border-b [&>*]:border-slate-100 font-medium',
                    line.isUnclassified ? 'bg-amber-100 text-amber-900' : 'text-slate-800'
                  )}>
                    <WideCell scope="row" className={line.isUnclassified ? 'bg-amber-100' : 'bg-white'}>
                      <LineButton lineKey={line.key}>{line.name}</LineButton>
                    </WideCell>
                    <LineCells cells={line.cells} section={section.key} periods={periods} keys={keys} formatAmount={formatAmount}
                               link={{ name: line.name, hrefOf: (i) => links.cogs(section.key, line.name, null, i) }} />
                  </tr>
                  <LineItems lineKey={line.key}>
                    {line.items.map((item) => (
                      <tr key={item.itemId} className="text-slate-600 [&>*]:border-b [&>*]:border-slate-100">
                        <ItemCells sku={item.sku} name={item.name} />
                        <ItemNumberCells cells={item.cells} section={section.key} periods={periods} keys={keys} formatAmount={formatAmount}
                                         link={{
                                           name: `${item.sku}, ${line.name}`,
                                           hrefOf: (i) => links.cogs(section.key, line.name, item.itemId, i),
                                         }} />
                      </tr>
                    ))}
                  </LineItems>
                </Fragment>
              ))}

              <tr className="bg-slate-50 font-semibold text-slate-800 [&>*]:border-t [&>*]:border-t-slate-300">
                <WideCell scope="row" className="bg-slate-50">{section.totalLabel}</WideCell>
                <LineCells cells={section.totals} section={section.key} periods={periods} keys={keys} formatAmount={formatAmount} />
              </tr>
            </tbody>
          ))}
        </TableBox>
      </OpenLinesProvider>

      <div className="space-y-3 text-sm text-slate-600">
        <p>{SEPARATE_SECTIONS_NOTE}</p>
        {unclassified !== null && <p className="text-amber-700">{unclassified}</p>}
        {/* What the totals of each period leave out, by section */}
        {cogsLeftOutNotes(view).map(({ key, heading, lines }) => (
          <div key={key} className="space-y-1">
            <p className="font-medium text-slate-800">{heading}</p>
            {lines.map((line, i) => <p key={i}>{line}</p>)}
          </div>
        ))}
      </div>
    </section>
  )
}

// ---- Pieces ------------------------------------------------------------------

type CellsProps<T> = {
  cells: T[]
  section: SectionKey
  periods: CogsPeriod[]
  keys: ColumnKey[]
  formatAmount: FormatAmount
  // Where the numbers of each period go. A total has no links.
  link?: { name: string; hrefOf: (periodIndex: number) => string | null }
}

// The numbers of a report line or a total, for every period. The unit cost stays
// empty, because a line mixes different items.
function LineCells({ cells, keys, ...props }: CellsProps<LineCell>) {
  return (
    <>
      {cells.map((cell, i) => (
        <PeriodCells key={props.periods[i].key} keys={keys} periodIndex={i}>
          {(key) => {
            if (key === 'unitCost') return null
            if (key === 'units') return <SectionUnits cell={cell} periodIndex={i} {...props} />
            return (
              <>
                <Dollars cell={cell} periodIndex={i} {...props} />
                <NoCostNote dollars={cell.dollars} noCostItems={cell.noCostItems} />
              </>
            )
          }}
        </PeriodCells>
      ))}
    </>
  )
}

// The numbers of one item, for every period
function ItemNumberCells({ cells, keys, ...props }: CellsProps<ItemCell>) {
  return (
    <>
      {cells.map((cell, i) => (
        <PeriodCells key={props.periods[i].key} keys={keys} periodIndex={i}>
          {(key) => {
            if (key === 'unitCost') return hasUnits(props.section) && <UnitCost cell={cell} />
            if (key === 'units') return <SectionUnits cell={cell} periodIndex={i} {...props} />
            return <Dollars cell={cell} periodIndex={i} {...props} />
          }}
        </PeriodCells>
      ))}
    </>
  )
}

// The average unit cost. It is empty when the dollars are known but there are no
// units to divide them by, which is not the same as "No cost".
function UnitCost({ cell: { dollars, isExcluded, averageUnitCost } }: { cell: ItemCell }) {
  if (dollars !== null && averageUnitCost === null) return null
  return <Amount amount={averageUnitCost} isExcluded={isExcluded} format={formatUnitCost} />
}

type CellProps = Omit<CellsProps<never>, 'cells' | 'keys'> & {
  cell: { units: number; dollars: number | null; isExcluded: boolean }
  periodIndex: number
}

// What a link is about, for example "STEM Fundamentals, shipments, December 2026"
const aboutOf = (name: string, { section, periods, periodIndex }: CellProps) =>
  `${name}, ${section}, ${periods[periodIndex].name}`

function SectionUnits(props: CellProps) {
  const { cell, section, periodIndex, link } = props
  if (!hasUnits(section)) return null
  const units = formatUnits(cell.units, showsSign(section))
  if (!link) return <>{units}</>
  return (
    <TransactionsLink href={link.hrefOf(periodIndex)} value={units} about={aboutOf(link.name, props)}>
      {units}
    </TransactionsLink>
  )
}

function Dollars(props: CellProps) {
  const { cell: { dollars, isExcluded }, section, periodIndex, link, formatAmount } = props
  const format = (amount: number) => formatAmount(amount, showsSign(section))
  const amount = <Amount amount={dollars} isExcluded={isExcluded} format={format} />
  // "No cost" and "Excluded" are not links
  if (!link || dollars === null || isExcluded) return amount
  return (
    <TransactionsLink href={link.hrefOf(periodIndex)} value={format(dollars)} about={aboutOf(link.name, props)}>
      {amount}
    </TransactionsLink>
  )
}
