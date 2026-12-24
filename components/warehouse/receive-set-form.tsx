'use client'

// -----------------------------------------------------------------------------
// Receive a Set Form (admins only)
// -----------------------------------------------------------------------------
// A set is a box bought at one price that holds several items. The admin picks
// a set, how many arrived and what was paid. The table shows the cost of every
// item before anything is saved.
//
// The costs shown here come from the shared calculation. The server calculates
// them again, and saves nothing if its result is different.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getReceivingSets, receiveSet } from '@/app/(protected)/warehouse/actions'
import { todayInEastern, isFutureInEastern } from '@/lib/dates'
import { costOfUnits, formatUnitCost, parseCostInput, totalValue } from '@/lib/costs'
import {
  priceOfOne,
  receiveErrorText,
  splitSetPrice,
  type PriceMode,
  type ReceiveErrorCode,
  type ReceivingSet,
} from '@/lib/receiving-sets'
import { saveErrorText } from '@/lib/period-lock'
import { PackagePlus } from 'lucide-react'
import ChoiceSwitch from './choice-switch'
import type { Language } from './warehouse-ui'

const TEXT = {
  en: {
    title: 'Receive a Set',
    subtitle: 'Pick the set. Type how many arrived and what you paid. Check the costs, then save.',
    setLabel: 'Set',
    setPick: 'Pick a set...',
    loading: 'Loading sets...',
    countLabel: 'How many sets arrived?',
    modeLabel: 'How will you enter the price?',
    modeUnit: 'Price per set',
    modeTotal: 'Total paid',
    totalHint: 'Include shipping, tax and card fees.',
    dateLabel: 'What day did it arrive?',
    dateHint: 'Today is filled in for you. Change it if this came in on an earlier day.',
    futureError: 'The date cannot be in the future.',
    noteLabel: 'Note',
    optional: 'optional',
    cols: ['SKU', 'Item', 'Units received', 'Cost per unit', 'Value'],
    totalValue: 'Total value',
    amountPaid: 'Amount paid',
    submit: 'Save Set',
    saving: 'Saving...',
    successMsg: (n: number, name: string) => `Saved! ${n}× ${name} received.`,
  },
  es: {
    title: 'Recibir un Juego',
    subtitle: 'Elija el juego. Escriba cuantos llegaron y cuanto pago. Revise los costos y guarde.',
    setLabel: 'Juego',
    setPick: 'Elija un juego...',
    loading: 'Cargando juegos...',
    countLabel: '¿Cuantos juegos llegaron?',
    modeLabel: '¿Como va a poner el precio?',
    modeUnit: 'Precio por juego',
    modeTotal: 'Total pagado',
    totalHint: 'Incluya envio, impuestos y cargos de tarjeta.',
    dateLabel: '¿Que dia llego?',
    dateHint: 'Hoy ya esta puesto. Cambielo si llego un dia antes.',
    futureError: 'La fecha no puede ser en el futuro.',
    noteLabel: 'Nota',
    optional: 'opcional',
    cols: ['SKU', 'Objeto', 'Unidades recibidas', 'Costo por unidad', 'Valor'],
    totalValue: 'Valor total',
    amountPaid: 'Total pagado',
    submit: 'Guardar Juego',
    saving: 'Guardando...',
    successMsg: (n: number, name: string) => `¡Guardado! Recibio ${n}× ${name}.`,
  },
}

const LABEL_CLASS = 'text-xs font-bold text-slate-700 uppercase tracking-wide'
const FIELD_CLASS = 'h-12 font-bold border-2 border-slate-300 focus:border-[#1B2A4A] rounded-xl'

// A set's default price as text for the price box ('' = none)
function defaultPriceText(set: ReceivingSet | undefined): string {
  if (!set || set.defaultPrice === null) return ''
  return set.defaultPrice.toLocaleString('en-US', {
    useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 6,
  })
}

export default function ReceiveSetForm({ lang }: { lang: Language }) {
  const [sets, setSets] = useState<ReceivingSet[] | null>(null) // null = not loaded yet
  const [setId, setSetId] = useState('')
  const [count, setCount] = useState('')
  const [priceMode, setPriceMode] = useState<PriceMode>('unit')
  const [price, setPrice] = useState('')
  // The day the set arrived. Defaults to today in Eastern time.
  const [txDate, setTxDate] = useState(todayInEastern())
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<ReceiveErrorCode | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const t = TEXT[lang]

  // Loaded when this form opens, and again whenever the costs may have changed
  const loadSets = useCallback(async () => {
    try {
      const result = await getReceivingSets()
      if (result.sets) setSets(result.sets)
      setLoadError(result.errorCode)
    } catch {
      setLoadError('sets_not_loaded')
    }
  }, [])
  useEffect(() => { loadSets() }, [loadSets])

  // Everything below is worked out from what is typed
  const selectedSet = sets?.find((s) => s.id === setId)
  const numSets = /^\d+$/.test(count.trim()) ? Number(count) : 0 // 0 = not valid
  const paid = parseCostInput(price).cost
  const split = selectedSet && numSets > 0 && paid !== null
    ? splitSetPrice({
        splitMethod: selectedSet.splitMethod,
        setPrice: priceOfOne(priceMode, paid, numSets),
        items: selectedSet.items,
      })
    : null
  const splitErrorText = split?.error
    ? receiveErrorText(split.error.code, lang, split.error.sku)
    : null

  // One table row per item. Empty until there is something to show.
  const unitCosts = split?.unitCosts ?? null
  const rows = selectedSet && unitCosts
    ? selectedSet.items.map((item, i) => {
        const units = item.quantityPerSet * numSets
        return { ...item, units, unitCost: unitCosts[i], value: costOfUnits(units, unitCosts[i]) }
      })
    : []
  const amountPaid = costOfUnits(priceMode === 'total' ? 1 : numSets, paid)

  function clearMessages() { setError(null); setSuccess(null) }

  function pickSet(id: string) {
    clearMessages()
    setSetId(id)
    // The default is the price of one set, so it does not fit "Total paid"
    setPrice(priceMode === 'unit' ? defaultPriceText(sets?.find((s) => s.id === id)) : '')
  }
  function changePriceMode(mode: PriceMode) {
    if (mode === priceMode) return
    clearMessages()
    setPriceMode(mode)
    setPrice(mode === 'unit' ? defaultPriceText(selectedSet) : '')
  }

  function handleSave() {
    clearMessages()
    // Quick checks in the browser; the server checks again
    if (!selectedSet) { setError(receiveErrorText('set_missing', lang)); return }
    if (numSets < 1) { setError(receiveErrorText('set_count_invalid', lang)); return }
    if (paid === null) { setError(receiveErrorText('price_invalid', lang)); return }
    if (isFutureInEastern(txDate)) { setError(t.futureError); return }
    if (!unitCosts) return // the reason is already shown in place of the table

    startTransition(async () => {
      const result = await receiveSet({
        setId, numSets, priceMode, price, note, transactionDate: txDate,
        shownCosts: rows.map((r) => ({ itemId: r.itemId, unitCost: r.unitCost })),
      })
      if (result.error) {
        setError(result.errorCode
          ? receiveErrorText(result.errorCode, lang, result.sku)
          : saveErrorText(result.error, lang))
      } else {
        setSuccess(t.successMsg(numSets, selectedSet.name))
        setSetId(''); setCount(''); setPrice(''); setNote('')
        setPriceMode('unit')
        setTxDate(todayInEastern())
      }
      // Costs may be different now, both after saving and after a refusal
      await loadSets()
    })
  }

  return (
    <div className="space-y-3">
      {success && (
        <div className="rounded-xl bg-green-50 border-2 border-green-200 px-4 py-3 text-green-800 font-bold text-sm">
          ✓ {success}
        </div>
      )}

      <div className="bg-white rounded-2xl border-2 border-[#1B2A4A] p-4 sm:p-5 space-y-4">
        <h3 className="text-lg font-black text-black">{t.title}</h3>
        <p className="text-sm text-slate-600 leading-snug">{t.subtitle}</p>

        {loadError && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-red-700 font-semibold text-sm">
            {receiveErrorText(loadError, lang)}
          </div>
        )}

        {/* Set */}
        <div className="space-y-1.5">
          <label htmlFor="set-pick" className={LABEL_CLASS}>{t.setLabel} *</label>
          <select
            id="set-pick"
            value={selectedSet ? setId : ''}
            onChange={(e) => pickSet(e.target.value)}
            disabled={isPending || !sets}
            className="w-full h-14 rounded-xl border-2 border-slate-300 focus:border-[#1B2A4A] bg-white px-3
                       text-base font-bold text-black outline-none"
          >
            <option value="">{sets || loadError ? t.setPick : t.loading}</option>
            {(sets ?? []).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>

        {/* Number of sets */}
        <div className="space-y-1.5">
          <label htmlFor="set-count" className={LABEL_CLASS}>{t.countLabel} *</label>
          <Input
            id="set-count" type="number" inputMode="numeric" min={1} step={1}
            value={count}
            onChange={(e) => { setCount(e.target.value); clearMessages() }}
            placeholder="10"
            disabled={isPending}
            className={FIELD_CLASS}
          />
        </div>

        {/* Price — per set, or the total paid for all of them */}
        <div className="space-y-1.5">
          <span className={LABEL_CLASS}>{t.modeLabel}</span>
          <ChoiceSwitch
            label={t.modeLabel}
            options={[
              { value: 'unit', label: t.modeUnit },
              { value: 'total', label: t.modeTotal },
            ]}
            value={priceMode}
            onChange={changePriceMode}
            disabled={isPending}
          />
          <Input
            type="text" inputMode="decimal"
            value={price}
            onChange={(e) => { setPrice(e.target.value); clearMessages() }}
            placeholder="$"
            aria-label={priceMode === 'total' ? t.modeTotal : t.modeUnit}
            disabled={isPending}
            className={FIELD_CLASS}
          />
          {priceMode === 'total' && (
            <p className="text-xs text-slate-500 leading-snug">{t.totalHint}</p>
          )}
        </div>

        {/* Date the set arrived — defaults to today (Eastern), no future dates */}
        <div className="space-y-1.5">
          <label htmlFor="set-date" className={LABEL_CLASS}>{t.dateLabel} *</label>
          <Input
            id="set-date" type="date"
            value={txDate}
            max={todayInEastern()}
            onChange={(e) => { setTxDate(e.target.value); clearMessages() }}
            disabled={isPending}
            className={FIELD_CLASS}
          />
          <p className="text-xs text-slate-500 leading-snug">{t.dateHint}</p>
        </div>

        {/* Note */}
        <div className="space-y-1.5">
          <label htmlFor="set-note" className={LABEL_CLASS}>
            {t.noteLabel} <span className="font-normal text-slate-400">({t.optional})</span>
          </label>
          <Input
            id="set-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={isPending}
            className={FIELD_CLASS}
          />
        </div>

        {/* Cost of every item, shown before saving */}
        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-300">
            <table className="w-full text-sm">
              <thead className="bg-[#1B2A4A] text-white text-xs uppercase">
                <tr>
                  {t.cols.map((label, i) => (
                    <th key={label} className={`px-3 py-2 ${i < 2 ? 'text-left' : 'text-right'}`}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.itemId} className="border-b border-slate-200">
                    <td className="px-3 py-2 font-mono text-xs text-slate-500 whitespace-nowrap">{r.sku}</td>
                    <td className="px-3 py-2 font-bold text-slate-900">{r.name}</td>
                    <td className="px-3 py-2 text-right">{r.units.toLocaleString('en-US')}</td>
                    <td className="px-3 py-2 text-right">{formatUnitCost(r.unitCost)}</td>
                    <td className="px-3 py-2 text-right">{formatUnitCost(r.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              <span>{t.totalValue}: <strong>{formatUnitCost(totalValue(rows.map((r) => r.value)).total)}</strong></span>
              <span>{t.amountPaid}: <strong>{formatUnitCost(amountPaid)}</strong></span>
            </div>
          </div>
        )}

        {/* Error — either from saving, or why this price cannot be split */}
        {(error || splitErrorText) && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-red-700 font-semibold text-sm">
            {error ?? splitErrorText}
          </div>
        )}

        {/* Save */}
        <Button
          onClick={handleSave}
          disabled={isPending || !sets}
          size="lg"
          className="w-full h-16 text-base font-black bg-[#1B2A4A] hover:bg-[#24375f]
                     text-white rounded-xl gap-2"
        >
          <PackagePlus className="h-5 w-5" />
          {isPending ? t.saving : t.submit}
        </Button>
      </div>
    </div>
  )
}
