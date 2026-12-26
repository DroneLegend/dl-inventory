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
  groupStart,
  ItemCells,
  ItemSubHeadings,
  NUMBER_CELL,
  ReportTitle,
  SubHeading,
  TableBox,
  WideCell,
  WideHeading,
} from '@/components/reports/table-parts'
import type { CogsPeriod, CogsView, ItemCell, LineCell, SectionKey } from '@/lib/cogs-view'
import { formatUnitCost } from '@/lib/costs'
import { formatDollars, formatUnits } from '@/lib/inventory-value'
import { cn } from '@/lib/utils'

// Adjustments and cost changes can go either way, so they show a plus or minus sign
const showsSign = (section: SectionKey) => section !== 'shipments'
// A cost change moves no units
const hasUnits = (section: SectionKey) => section !== 'costChange'

export default function CogsTable({ view, runAt }: {
  view: CogsView
  runAt: string // for example "Dec 24, 2026, 3:15 PM"
}) {
  const { periods, sections, hasFailures, hasUnclassified } = view
  const periodKeys = periods.map((period) => period.key)

  return (
    <section className="space-y-4">
      <ReportTitle title="COGS by report line" runAt={runAt} />

      {hasFailures ? (
        <FailureBox>
          <p className="font-semibold">
            This report does not match the Movement view. Do not rely on the numbers of these items.
          </p>
          {periods.map((period) => (
            <Fragment key={period.key}>
              {period.failures.map(({ key, name, skus }) => (
                <p key={key}>{`${period.name}, ${name}: ${skus.join(', ')}`}</p>
              ))}
            </Fragment>
          ))}
        </FailureBox>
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
              <WideHeading>Report line</WideHeading>
              <ColumnHeadings columns={periods} span={3} />
            </tr>
            <tr>
              <ItemSubHeadings />
              {periods.map((period, i) => (
                <Fragment key={period.key}>
                  <SubHeading className={cn(groupStart(i), 'bg-slate-50')}>Units</SubHeading>
                  <SubHeading className="bg-slate-50">Unit cost</SubHeading>
                  <SubHeading className="bg-slate-50">Total cost</SubHeading>
                </Fragment>
              ))}
            </tr>
          </thead>

          {sections.map((section) => (
            <tbody key={section.key}>
              <tr className="bg-slate-200">
                <WideCell scope="rowgroup" className="bg-slate-200 font-semibold text-slate-800">
                  {section.title}
                </WideCell>
                <td colSpan={periods.length * 3} />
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
                    <LineCells cells={line.cells} section={section.key} periodKeys={periodKeys} />
                  </tr>
                  <LineItems lineKey={line.key}>
                    {line.items.map((item) => (
                      <tr key={item.itemId} className="text-slate-600 [&>*]:border-b [&>*]:border-slate-100">
                        <ItemCells sku={item.sku} name={item.name} />
                        <ItemNumberCells cells={item.cells} section={section.key} periodKeys={periodKeys} />
                      </tr>
                    ))}
                  </LineItems>
                </Fragment>
              ))}

              <tr className="bg-slate-50 font-semibold text-slate-800 [&>*]:border-t [&>*]:border-t-slate-300">
                <WideCell scope="row" className="bg-slate-50">{section.totalLabel}</WideCell>
                <LineCells cells={section.totals} section={section.key} periodKeys={periodKeys} />
              </tr>
            </tbody>
          ))}
        </TableBox>
      </OpenLinesProvider>

      <div className="space-y-3 text-sm text-slate-600">
        <p>The three sections are separate. No combined total is shown.</p>
        {hasUnclassified && (
          <p className="text-amber-700">
            Unclassified entries have no kit type or reason, and can be corrected on the Transactions page.
          </p>
        )}
        {periods.map((period) => period.leftOut.length > 0 && (
          <LeftOutNotes key={period.key} period={period} />
        ))}
      </div>
    </section>
  )
}

// ---- Pieces ------------------------------------------------------------------

type CellsProps<T> = { cells: T[]; section: SectionKey; periodKeys: string[] }

// The numbers of a report line or a total, for every period. The unit cost stays
// empty, because a line mixes different items.
function LineCells({ cells, section, periodKeys }: CellsProps<LineCell>) {
  return (
    <>
      {cells.map(({ units, dollars, isExcluded, noCostItems }, i) => (
        <Fragment key={periodKeys[i]}>
          <td className={cn(NUMBER_CELL, groupStart(i))}>
            {hasUnits(section) && formatUnits(units, showsSign(section))}
          </td>
          <td className={NUMBER_CELL} />
          <td className={NUMBER_CELL}>
            <Dollars amount={dollars} isExcluded={isExcluded} section={section} />
            {/* The dollars shown are not everything, so say what is missing */}
            {dollars !== null && noCostItems > 0 && (
              <div className="text-xs font-normal text-amber-700">
                {noCostItems === 1 ? '1 item has no cost' : `${noCostItems} items have no cost`}
              </div>
            )}
          </td>
        </Fragment>
      ))}
    </>
  )
}

// The numbers of one item, for every period
function ItemNumberCells({ cells, section, periodKeys }: CellsProps<ItemCell>) {
  return (
    <>
      {cells.map((cell, i) => (
        <Fragment key={periodKeys[i]}>
          <td className={cn(NUMBER_CELL, groupStart(i))}>
            {hasUnits(section) && formatUnits(cell.units, showsSign(section))}
          </td>
          <td className={NUMBER_CELL}>{hasUnits(section) && <UnitCost cell={cell} />}</td>
          <td className={NUMBER_CELL}>
            <Dollars amount={cell.dollars} isExcluded={cell.isExcluded} section={section} />
          </td>
        </Fragment>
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

function Dollars({ amount, isExcluded, section }: {
  amount: number | null
  isExcluded: boolean
  section: SectionKey
}) {
  return (
    <Amount amount={amount} isExcluded={isExcluded}
            format={(dollars) => formatDollars(dollars, showsSign(section))} />
  )
}

// What the totals of one period leave out, by section
function LeftOutNotes({ period }: { period: CogsPeriod }) {
  return (
    <div className="space-y-1">
      <p className="font-medium text-slate-800">{`${period.name}: these items are not in the dollar totals`}</p>
      {period.leftOut.map(({ key, name, noCostSkus, excludedSkus }) => (
        <p key={key}>
          {`${name}: ${[
            ...(noCostSkus.length > 0 ? [`No cost: ${noCostSkus.join(', ')}.`] : []),
            ...(excludedSkus.length > 0 ? [`Excluded: ${excludedSkus.join(', ')}.`] : []),
          ].join(' ')}`}
        </p>
      ))}
    </div>
  )
}
