'use client'

// -----------------------------------------------------------------------------
// Ship Individual Items Form
// -----------------------------------------------------------------------------
// Used when single items ship out — not a full kit.
// Red accent styling to match the "Ship" color language.
// Bilingual, 60px+ touch targets, high-contrast text.
// -----------------------------------------------------------------------------

import { useState, useTransition, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ItemSearch, { type SearchableItem } from './item-search'
import SuccessToast from './success-toast'
import { shipIndividualItem, undoTransaction } from '@/app/(protected)/warehouse/actions'
import { todayInEastern, isFutureInEastern } from '@/lib/dates'
import { MOVEMENT_ERRORS, type Reason } from '@/lib/reasons'
import { saveErrorText } from '@/lib/period-lock'
import { Send } from 'lucide-react'
import type { Language } from './warehouse-ui'

type Props = {
  items: SearchableItem[]
  inventory: { item_id: string; quantity_on_hand: number }[]
  reasons: Reason[] // active shipment reasons, in order
  kitTypes: { id: string; name: string }[]
  lang: Language
}

const TEXT = {
  en: {
    title: 'Ship One Item',
    subtitle: 'Pick the item that is leaving. Type how many. Pick why. Press save.',
    itemLabel: 'Item',
    stockLabel: 'In stock now:',
    qtyLabel: 'How many are leaving?',
    reasonLabel: 'Reason',
    reasonPick: 'Pick a reason...',
    kitLabel: 'Kit Type',
    kitPick: 'Pick a kit type...',
    refLabel: 'Reference',
    notesLabel: 'Notes',
    optional: 'optional',
    search: 'Search items...',
    negWarn: (n: number) => `Not enough in stock (only ${n}). You can still save.`,
    submit: 'Save Shipment',
    saving: 'Saving...',
    itemError: 'Pick an item first.',
    qtyError: 'Type how many are leaving.',
    dateLabel: 'What day did it leave?',
    dateHint: 'Today is filled in. Change it if this went out on an earlier day.',
    futureError: 'The date cannot be in the future.',
    undoFailed: 'Undo failed:',
  },
  es: {
    title: 'Enviar un Objeto',
    subtitle: 'Elija el objeto que sale. Escriba cuantos. Elija por que. Presione guardar.',
    itemLabel: 'Objeto',
    stockLabel: 'En inventario:',
    qtyLabel: '¿Cuantos salen?',
    reasonLabel: 'Razon',
    reasonPick: 'Elija una razon...',
    kitLabel: 'Tipo de Kit',
    kitPick: 'Elija un tipo de kit...',
    refLabel: 'Referencia',
    notesLabel: 'Notas',
    optional: 'opcional',
    search: 'Buscar objetos...',
    negWarn: (n: number) => `No hay suficiente (solo ${n}). Puede guardar si es necesario.`,
    submit: 'Guardar Envio',
    saving: 'Guardando...',
    itemError: 'Elija un objeto primero.',
    qtyError: 'Escriba cuantos salen.',
    dateLabel: '¿Que dia salio?',
    dateHint: 'Hoy ya esta puesto. Cambielo si salio un dia antes.',
    futureError: 'La fecha no puede ser en el futuro.',
    undoFailed: 'No se pudo deshacer:',
  },
}

const UNDO_WINDOW = 30

export default function ShipItemsForm({ items, inventory, reasons, kitTypes, lang }: Props) {
  const [selectedItem, setSelectedItem] = useState<SearchableItem | null>(null)
  const [quantity, setQuantity] = useState('')
  const [reasonId, setReasonId] = useState('')
  const [kitTypeId, setKitTypeId] = useState('')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  // The day the item actually left. Defaults to today in Eastern time.
  const [txDate, setTxDate] = useState(todayInEastern())
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{
    message: string; transactionId: string; secondsLeft: number
  } | null>(null)
  const [isPending, startTransition] = useTransition()

  const t = TEXT[lang]
  const inventoryMap = new Map(inventory.map((i) => [i.item_id, i.quantity_on_hand]))

  useEffect(() => {
    if (!toast || toast.secondsLeft <= 0) return
    const timer = setTimeout(() => {
      setToast((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null))
    }, 1000)
    return () => clearTimeout(timer)
  }, [toast])

  const onHand = selectedItem ? (inventoryMap.get(selectedItem.id) ?? 0) : null
  const qty = parseInt(quantity)
  // Some reasons (like "Part of a kit order") also ask for the kit type
  const needsKitType = reasons.find((r) => r.id === reasonId)?.needs_kit_type ?? false
  const wouldGoNegative = onHand !== null && !isNaN(qty) && qty > 0 && qty > onHand

  function handleSubmit() {
    if (!selectedItem) { setError(t.itemError); return }
    if (isNaN(qty) || qty < 1) { setError(t.qtyError); return }
    if (!reasonId) { setError(MOVEMENT_ERRORS.reason_missing[lang]); return }
    if (needsKitType && !kitTypeId) { setError(MOVEMENT_ERRORS.kit_type_missing[lang]); return }
    // Block future dates here for fast feedback; the server checks again.
    if (isFutureInEastern(txDate)) { setError(t.futureError); return }
    setError(null)

    startTransition(async () => {
      const result = await shipIndividualItem({
        itemId: selectedItem.id, quantity: qty, reasonId, kitTypeId, reference, notes,
        transactionDate: txDate,
      })
      if (result.error) {
        setError(result.errorCode ? MOVEMENT_ERRORS[result.errorCode][lang] : saveErrorText(result.error, lang))
        return
      }

      setToast({
        message: `Shipped ${qty} × ${selectedItem.name}`,
        transactionId: result.transactionId!,
        secondsLeft: UNDO_WINDOW,
      })
      setSelectedItem(null)
      setQuantity('')
      setReasonId('')
      setKitTypeId('')
      setReference('')
      setNotes('')
      setTxDate(todayInEastern())
    })
  }

  function handleUndo() {
    if (!toast) return
    const id = toast.transactionId
    setToast(null)
    startTransition(async () => {
      const result = await undoTransaction(id)
      if (result.error) setError(`${t.undoFailed} ${saveErrorText(result.error, lang)}`)
    })
  }

  return (
    <div className="space-y-3">
      {toast && (
        <SuccessToast
          message={toast.message}
          secondsLeft={toast.secondsLeft}
          onUndo={handleUndo}
          onDismiss={() => setToast(null)}
        />
      )}

      <div className="bg-white rounded-2xl border-2 border-red-500 p-4 sm:p-5 space-y-4">
        <h3 className="text-lg font-black text-black">{t.title}</h3>
        <p className="text-sm text-slate-600 leading-snug">{t.subtitle}</p>

        {/* Item selector */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
            {t.itemLabel} *
          </label>
          <ItemSearch
            items={items}
            value={selectedItem}
            onChange={(item) => { setSelectedItem(item); setError(null) }}
            placeholder={t.search}
            disabled={isPending}
          />
          {selectedItem && onHand !== null && (
            <p className="text-sm text-slate-600 font-medium">
              {t.stockLabel}{' '}
              <strong className={onHand === 0 ? 'text-red-600' : 'text-black'}>
                {onHand} {selectedItem.unit_of_measure}
              </strong>
            </p>
          )}
        </div>

        {/* Quantity */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
            {t.qtyLabel} *
          </label>
          <Input
            type="number" inputMode="numeric" min={1}
            value={quantity}
            onChange={(e) => { setQuantity(e.target.value); setError(null) }}
            placeholder="10"
            disabled={isPending}
            className="h-14 text-lg font-bold border-2 border-red-200 focus:border-red-500 rounded-xl"
            onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit() }}
          />
          {wouldGoNegative && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-amber-800 text-sm font-medium">
              ⚠ {t.negWarn(onHand!)}
            </div>
          )}
        </div>

        {/* Reason — why the item is leaving */}
        <div className="space-y-1.5">
          <label htmlFor="ship-reason" className="text-xs font-bold text-slate-700 uppercase tracking-wide">
            {t.reasonLabel} *
          </label>
          <select
            id="ship-reason"
            value={reasonId}
            onChange={(e) => { setReasonId(e.target.value); setKitTypeId(''); setError(null) }}
            disabled={isPending}
            className="w-full h-14 rounded-xl border-2 border-red-200 focus:border-red-500 bg-white px-3
                       text-base font-bold text-black outline-none"
          >
            <option value="">{t.reasonPick}</option>
            {reasons.map((r) => (
              <option key={r.id} value={r.id}>{lang === 'es' ? r.name_es : r.name}</option>
            ))}
          </select>
        </div>

        {/* Kit type — only when the reason needs one */}
        {needsKitType && (
          <div className="space-y-1.5">
            <label htmlFor="ship-kit-type" className="text-xs font-bold text-slate-700 uppercase tracking-wide">
              {t.kitLabel} *
            </label>
            <select
              id="ship-kit-type"
              value={kitTypeId}
              onChange={(e) => { setKitTypeId(e.target.value); setError(null) }}
              disabled={isPending}
              className="w-full h-14 rounded-xl border-2 border-red-200 focus:border-red-500 bg-white px-3
                       text-base font-bold text-black outline-none"
            >
              <option value="">{t.kitPick}</option>
              {kitTypes.map((k) => (
                <option key={k.id} value={k.id}>{k.name}</option>
              ))}
            </select>
          </div>
        )}

        {/* Ship date — defaults to today (Eastern), no future dates */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
            {t.dateLabel} *
          </label>
          <Input
            type="date"
            value={txDate}
            max={todayInEastern()}
            onChange={(e) => { setTxDate(e.target.value); setError(null) }}
            disabled={isPending}
            className="h-12 font-bold border-2 border-red-200 focus:border-red-500 rounded-xl"
          />
          <p className="text-xs text-slate-500 leading-snug">{t.dateHint}</p>
        </div>

        {/* Reference */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
            {t.refLabel} <span className="font-normal text-slate-400">({t.optional})</span>
          </label>
          <Input
            value={reference} onChange={(e) => setReference(e.target.value)}
            placeholder="Order #5678"
            disabled={isPending}
            className="h-12 border-2 border-red-200 focus:border-red-500 rounded-xl"
          />
        </div>

        {/* Notes */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
            {t.notesLabel} <span className="font-normal text-slate-400">({t.optional})</span>
          </label>
          <Input
            value={notes} onChange={(e) => setNotes(e.target.value)}
            placeholder="Replacement parts"
            disabled={isPending}
            className="h-12 border-2 border-red-200 focus:border-red-500 rounded-xl"
          />
        </div>

        {/* Error */}
        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-red-700 font-semibold text-sm">
            {error}
          </div>
        )}

        {/* Submit */}
        <Button
          onClick={handleSubmit}
          disabled={isPending}
          size="lg"
          className="w-full h-16 text-base font-black bg-red-600 hover:bg-red-700
                     text-white rounded-xl gap-2"
        >
          <Send className="h-5 w-5" />
          {isPending ? t.saving : t.submit}
        </Button>
      </div>
    </div>
  )
}
