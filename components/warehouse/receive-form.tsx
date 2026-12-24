'use client'

// -----------------------------------------------------------------------------
// Batch Receive Form — "Industrial Grid" Worksheet
// -----------------------------------------------------------------------------
// Uses CSS Grid with exact fractional widths: 1fr 3fr 1fr 1.5fr 2fr
// for SKU | Name | Unit | Qty | Notes — laser-aligned columns.
// Admins get one more column: Price paid per unit, or Total paid (optional).
//
// - White inputs with thin 1px border, bold dark text when filled
// - 60px rows with light-grey ledger lines between them
// - Fixed "Record All" bar at the very bottom of the viewport
// - Bilingual 4th-grade labels
// -----------------------------------------------------------------------------

import { useState, useTransition } from 'react'
import { batchReceiveInventory } from '@/app/(protected)/warehouse/actions'
import { todayInEastern, isFutureInEastern } from '@/lib/dates'
import { formatUnitCost, parseCostInput } from '@/lib/costs'
import { receiveErrorText, unitCostFromTotal, type PriceMode } from '@/lib/receiving-sets'
import { saveErrorText } from '@/lib/period-lock'
import ChoiceSwitch from './choice-switch'
import { PackagePlus, Search, RotateCcw } from 'lucide-react'
import type { Language } from './warehouse-ui'

type Item = { id: string; sku: string; name: string; unit_of_measure: string }
type Props = { items: Item[]; lang: Language; isAdmin: boolean }

// The exact grid template used for both headers and rows
const GRID = '1fr 3fr 1fr 1.5fr 2fr'
// Admins see an extra price column between Qty and Notes
const ADMIN_GRID = '1fr 2.5fr 1fr 1.3fr 1.5fr 1.7fr'

const TEXT = {
  en: {
    title: 'How many did you get?',
    subtitle: 'Type a number for each item you received. Then press the button at the bottom.',
    search: 'Search items...',
    noResults: 'No items match your search.',
    countLabel: (n: number) => `${n} item${n !== 1 ? 's' : ''} filled in`,
    submit: (n: number) => `Record All (${n})`,
    saving: 'Saving...',
    emptyError: 'Type a number next to at least one item.',
    dateLabel: 'What day did it arrive?',
    dateHint: 'Today is filled in for you. Change it if this came in on an earlier day.',
    futureError: 'The date cannot be in the future.',
    priceLabel: 'Price paid per unit',
    totalLabel: 'Total paid',
    modeLabel: 'How will you enter prices?',
    modeUnit: 'Price per unit',
    modeTotal: 'Total paid',
    totalHint: 'Include shipping, tax and card fees.',
    perUnit: (cost: string) => `${cost} per unit`,
    priceNoQty: (sku: string) => `${sku} has a price but no number. Type how many you got.`,
    successMsg: (c: number, t: number) => `Saved! ${c} item${c > 1 ? 's' : ''}, ${t} total received.`,
  },
  es: {
    title: '¿Cuantos recibio?',
    subtitle: 'Escriba un numero para cada objeto que recibio. Luego presione el boton de abajo.',
    search: 'Buscar objetos...',
    noResults: 'Ningun objeto coincide.',
    countLabel: (n: number) => `${n} objeto${n !== 1 ? 's' : ''} con cantidad`,
    submit: (n: number) => `Guardar Todo (${n})`,
    saving: 'Guardando...',
    emptyError: 'Escriba un numero junto a un objeto.',
    dateLabel: '¿Que dia llego?',
    dateHint: 'Hoy ya esta puesto. Cambielo si llego un dia antes.',
    futureError: 'La fecha no puede ser en el futuro.',
    priceLabel: 'Precio pagado por unidad',
    totalLabel: 'Total pagado',
    modeLabel: '¿Como va a poner los precios?',
    modeUnit: 'Precio por unidad',
    modeTotal: 'Total pagado',
    totalHint: 'Incluya envio, impuestos y cargos de tarjeta.',
    perUnit: (cost: string) => `${cost} por unidad`,
    priceNoQty: (sku: string) => `${sku} tiene precio pero no cantidad. Escriba cuantos recibio.`,
    successMsg: (c: number, t: number) => `¡Guardado! ${c} objeto${c > 1 ? 's' : ''}, ${t} piezas.`,
  },
}

const COLS = {
  en: ['SKU', 'Name', 'Unit', 'Qty', 'Notes'],
  es: ['SKU', 'Nombre', 'Unidad', 'Cant.', 'Notas'],
}

// Text alignment per column: left for SKU/Name, center for the rest
const COL_ALIGN: React.CSSProperties['textAlign'][] = ['left', 'left', 'center', 'center', 'center']

export default function ReceiveForm({ items, lang, isAdmin }: Props) {
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({})
  // Price typed for each item, by item id (admins only, optional)
  const [prices, setPrices] = useState<Record<string, string>>({})
  // What those prices mean: per unit, or the total paid. Applies to every item.
  const [priceMode, setPriceMode] = useState<PriceMode>('unit')
  const [search, setSearch] = useState('')
  // The day the stock physically arrived. Defaults to today in Eastern time —
  // not the server's or the browser's time zone.
  const [txDate, setTxDate] = useState(todayInEastern())
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const t = TEXT[lang]
  const priceLabel = priceMode === 'total' ? t.totalLabel : t.priceLabel
  // Admins get the price column, placed just before Notes
  const cols = isAdmin
    ? [...COLS[lang].slice(0, 4), priceLabel, ...COLS[lang].slice(4)]
    : COLS[lang]
  const filledCount = Object.values(quantities).filter((v) => v && parseInt(v) > 0).length

  const filtered = search.trim()
    ? items.filter((item) => {
        const q = search.toLowerCase()
        return item.sku.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)
      })
    : items

  function setQty(id: string, val: string) {
    setQuantities((p) => ({ ...p, [id]: val })); setError(null); setSuccess(null)
  }
  function setPrice(id: string, val: string) {
    setPrices((p) => ({ ...p, [id]: val })); setError(null); setSuccess(null)
  }
  // A price means something else after switching, so clear what was typed
  function changePriceMode(mode: PriceMode) {
    if (mode === priceMode) return
    setPriceMode(mode); setPrices({}); setError(null); setSuccess(null)
  }
  // Calculated price per unit for a total, or null until both boxes are valid.
  // Only shown to the admin; the server does its own division.
  function shownUnitCost(id: string): number | null {
    const quantity = parseInt(quantities[id] ?? '')
    const { cost } = parseCostInput(prices[id] ?? '')
    if (priceMode !== 'total' || cost === null || !(quantity > 0)) return null
    return unitCostFromTotal(cost, quantity)
  }
  function setNote(id: string, val: string) {
    setItemNotes((p) => ({ ...p, [id]: val }))
  }
  function handleReset() {
    setQuantities({}); setItemNotes({}); setPrices({}); setError(null); setSuccess(null)
    setTxDate(todayInEastern())
  }
  function handleSubmit() {
    setError(null); setSuccess(null)
    const entries = Object.entries(quantities)
      .map(([itemId, val]) => ({
        itemId,
        quantity: parseInt(val) || 0,
        // Left out completely when there is no price
        ...(isAdmin && prices[itemId]?.trim() ? { price: prices[itemId].trim() } : {}),
      }))
      .filter((e) => e.quantity > 0)
    if (entries.length === 0) { setError(t.emptyError); return }
    // Check prices here for fast feedback; the server checks again.
    if (entries.some((e) => e.price && parseCostInput(e.price).error)) {
      setError(receiveErrorText('price_invalid', lang)); return
    }
    const priceOnly = items.find((i) =>
      prices[i.id]?.trim() && !entries.some((e) => e.itemId === i.id))
    if (priceOnly) { setError(t.priceNoQty(priceOnly.sku)); return }
    // Block future dates here for fast feedback; the server checks again.
    if (isFutureInEastern(txDate)) { setError(t.futureError); return }
    const noteParts = entries.map((e) => {
      const note = itemNotes[e.itemId]?.trim()
      if (!note) return null
      const item = items.find((i) => i.id === e.itemId)
      return `${item?.sku ?? '?'}: ${note}`
    }).filter(Boolean)
    startTransition(async () => {
      const result = await batchReceiveInventory({
        entries, priceMode, notes: noteParts.join(' | '), transactionDate: txDate,
      })
      if (result.error) {
        setError(result.errorCode ? receiveErrorText(result.errorCode, lang) : saveErrorText(result.error, lang))
        return
      }
      const total = entries.reduce((s, e) => s + e.quantity, 0)
      setSuccess(t.successMsg(entries.length, total))
      setQuantities({}); setItemNotes({}); setPrices({})
      setTxDate(todayInEastern())
    })
  }

  // Shared row grid style
  const rowGrid: React.CSSProperties = {
    display: 'grid', gridTemplateColumns: isAdmin ? ADMIN_GRID : GRID, alignItems: 'center',
    minHeight: 60, borderBottom: '1px solid #e5e7eb',
  }

  return (
    // Extra bottom padding so the fixed footer doesn't cover the last rows
    <div style={{ paddingBottom: 100 }}>

      {/* Success */}
      {success && (
        <div style={{ display: 'flex', gap: 10, padding: '12px 16px', borderRadius: 12,
                       background: '#f0fdf4', border: '2px solid #bbf7d0', marginBottom: 12 }}>
          <span style={{ color: '#16a34a', fontSize: 18 }}>✓</span>
          <p style={{ color: '#166534', fontWeight: 700, fontSize: 14, margin: 0 }}>{success}</p>
        </div>
      )}

      {/* Error */}
      {error && (
        <div style={{ padding: '12px 16px', borderRadius: 12, background: '#fef2f2',
                       border: '1px solid #fecaca', color: '#b91c1c', fontWeight: 700,
                       fontSize: 14, marginBottom: 12 }}>
          {error}
        </div>
      )}

      {/* Header card */}
      <div style={{ background: '#fff', borderRadius: 16, border: '2px solid #1B2A4A',
                     padding: 16, marginBottom: 12 }}>
        <h3 style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', margin: '0 0 4px' }}>{t.title}</h3>
        <p style={{ fontSize: 14, color: '#475569', margin: '0 0 12px', lineHeight: 1.5 }}>{t.subtitle}</p>

        {/* Date the stock arrived — defaults to today (Eastern), no future dates */}
        <div style={{ marginBottom: 12 }}>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 800, color: '#475569',
                           textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
            {t.dateLabel}
          </label>
          <input
            type="date"
            value={txDate}
            max={todayInEastern()}
            onChange={(e) => { setTxDate(e.target.value); setError(null); setSuccess(null) }}
            disabled={isPending}
            style={{ width: '100%', height: 44, boxSizing: 'border-box', borderRadius: 12,
                     border: '1px solid #d1d5db', background: '#fff', padding: '0 14px',
                     fontSize: 15, fontWeight: 700, color: '#0f172a',
                     fontFamily: 'inherit', outline: 'none' }}
          />
          <p style={{ fontSize: 12, color: '#6b7280', margin: '4px 0 0', lineHeight: 1.4 }}>
            {t.dateHint}
          </p>
        </div>

        {/* What the typed prices mean — admins only, applies to the whole form */}
        {isAdmin && (
          <div style={{ marginBottom: 12 }}>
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
            {priceMode === 'total' && (
              <p style={{ fontSize: 12, color: '#6b7280', margin: '4px 0 0', lineHeight: 1.4 }}>
                {t.totalHint}
              </p>
            )}
          </div>
        )}

        <div style={{ position: 'relative' }}>
          <Search style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)',
                           width: 18, height: 18, color: '#94a3b8', pointerEvents: 'none' }} />
          <input
            type="text" value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={t.search}
            style={{ width: '100%', height: 44, paddingLeft: 40, paddingRight: 16,
                     borderRadius: 12, border: '1px solid #d1d5db', background: '#fff',
                     fontSize: 14, fontWeight: 500, color: '#0f172a', fontFamily: 'inherit',
                     outline: 'none', boxSizing: 'border-box' }}
          />
        </div>
      </div>

      {/* Worksheet grid */}
      <div style={{ background: '#fff', borderRadius: 16, border: '2px solid #1B2A4A', overflow: 'hidden' }}>

        {/* Dark header row */}
        <div style={{ ...rowGrid, minHeight: 40, background: '#1B2A4A', borderBottom: '2px solid #F5A623' }}>
          {cols.map((label, i) => (
            <span key={i} style={{
              padding: '0 10px', color: '#fff', fontSize: 11, fontWeight: 800,
              textTransform: 'uppercase', letterSpacing: '0.06em',
              textAlign: COL_ALIGN[i] ?? 'center',
            }}>
              {label}
            </span>
          ))}
        </div>

        {/* Scrollable rows */}
        <div style={{ maxHeight: 'calc(100vh - 340px)', overflowY: 'auto' }}>
          {filtered.map((item) => {
            const val = quantities[item.id] ?? ''
            const hasValue = val && parseInt(val) > 0
            const unitCost = shownUnitCost(item.id)

            return (
              <div key={item.id} style={{ ...rowGrid, background: hasValue ? '#f9fafb' : '#fff' }}>
                {/* SKU */}
                <span style={{ padding: '0 10px', fontSize: 12, fontFamily: 'monospace',
                                color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap' }}>
                  {item.sku}
                </span>

                {/* Name */}
                <span style={{ padding: '0 10px', fontSize: 14, fontWeight: 700, color: '#111827',
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.name}
                </span>

                {/* Unit */}
                <span style={{ padding: '0 6px', fontSize: 12, color: '#6b7280',
                                textAlign: 'center', whiteSpace: 'nowrap' }}>
                  {item.unit_of_measure}
                </span>

                {/* Qty input — white bg, thin border, bold when filled */}
                <div style={{ padding: '0 6px', display: 'flex', justifyContent: 'center' }}>
                  <input
                    type="number" inputMode="numeric" min={0}
                    value={val}
                    onChange={(e) => setQty(item.id, e.target.value)}
                    placeholder="0"
                    disabled={isPending}
                    style={{
                      width: '100%', maxWidth: 70, height: 42, boxSizing: 'border-box',
                      border: hasValue ? '2px solid #1B2A4A' : '1px solid #d1d5db',
                      borderRadius: 8, background: '#fff', textAlign: 'center',
                      fontSize: hasValue ? 18 : 16,
                      fontWeight: hasValue ? 900 : 400,
                      color: '#111827', fontFamily: 'inherit', outline: 'none',
                    }}
                  />
                </div>

                {/* Price per unit or total paid — admins only, optional */}
                {isAdmin && (
                  <div style={{ padding: '0 6px' }}>
                    <input
                      type="text" inputMode="decimal"
                      value={prices[item.id] ?? ''}
                      onChange={(e) => setPrice(item.id, e.target.value)}
                      placeholder="$"
                      aria-label={`${priceLabel}: ${item.name}`}
                      disabled={isPending}
                      style={{
                        width: '100%', height: 36, boxSizing: 'border-box',
                        border: '1px solid #d1d5db', borderRadius: 8,
                        background: '#fff', textAlign: 'center',
                        fontSize: 14, fontWeight: 600, color: '#111827',
                        fontFamily: 'inherit', outline: 'none',
                      }}
                    />
                    {unitCost !== null && (
                      <p style={{ fontSize: 11, color: '#475569', margin: '2px 0 4px', textAlign: 'center' }}>
                        {t.perUnit(formatUnitCost(unitCost))}
                      </p>
                    )}
                  </div>
                )}

                {/* Notes input — white bg, thin border */}
                <div style={{ padding: '0 6px' }}>
                  <input
                    type="text"
                    value={itemNotes[item.id] ?? ''}
                    onChange={(e) => setNote(item.id, e.target.value)}
                    placeholder="—"
                    disabled={isPending}
                    style={{
                      width: '100%', height: 36, boxSizing: 'border-box',
                      border: '1px solid #d1d5db', borderRadius: 8,
                      background: '#fff', textAlign: 'center',
                      fontSize: 12, fontWeight: 500, color: '#374151',
                      fontFamily: 'inherit', outline: 'none',
                    }}
                  />
                </div>
              </div>
            )
          })}
        </div>

        {/* Empty state */}
        {filtered.length === 0 && (
          <div style={{ padding: '40px 16px', textAlign: 'center', color: '#9ca3af', fontSize: 14 }}>
            {t.noResults}
          </div>
        )}
      </div>

      {/* Fixed footer bar — stuck to the bottom of the viewport */}
      <div style={{
        position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 50,
        background: '#fff', borderTop: '2px solid #1B2A4A',
        padding: '10px 16px', boxShadow: '0 -4px 20px rgba(0,0,0,0.1)',
      }}>
        <div style={{ maxWidth: 720, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12 }}>
          {/* Count */}
          <span style={{ fontSize: 14, fontWeight: 700, color: '#475569', whiteSpace: 'nowrap' }}>
            <span style={{ fontSize: 20, fontWeight: 900, color: '#111827' }}>{filledCount}</span>{' '}
            {t.countLabel(filledCount)}
          </span>

          <div style={{ flex: 1 }} />

          {/* Reset */}
          <button
            onClick={handleReset}
            disabled={isPending || filledCount === 0}
            style={{
              width: 48, height: 48, borderRadius: 10,
              border: '1px solid #d1d5db', background: '#fff',
              color: '#6b7280', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              opacity: filledCount === 0 ? 0.3 : 1,
            }}
          >
            <RotateCcw style={{ width: 18, height: 18 }} />
          </button>

          {/* Record All */}
          <button
            onClick={handleSubmit}
            disabled={isPending || filledCount === 0}
            style={{
              height: 48, borderRadius: 10, padding: '0 24px',
              border: 'none', background: '#1B2A4A', color: '#fff',
              fontSize: 15, fontWeight: 900, cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 8,
              opacity: filledCount === 0 ? 0.3 : 1,
              fontFamily: 'inherit', whiteSpace: 'nowrap',
            }}
          >
            <PackagePlus style={{ width: 18, height: 18 }} />
            {isPending ? t.saving : t.submit(filledCount)}
          </button>
        </div>
      </div>
    </div>
  )
}
