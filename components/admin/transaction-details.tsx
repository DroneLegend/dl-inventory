'use client'

// -----------------------------------------------------------------------------
// Transaction Details: Price Paid and History
// -----------------------------------------------------------------------------
// Shown below the edit form of a transaction. Receipts get a section to enter,
// correct or remove the price paid. Every transaction gets its history.
//
// This is not part of the edit form: it has its own buttons, and saving a price
// leaves the form open with whatever was typed there.
// -----------------------------------------------------------------------------

import { useEffect, useState } from 'react'
import {
  getTransactionDetails,
  removeReceiptPrice,
  saveReceiptPrice,
  type TransactionDetails as Details,
} from '@/app/(protected)/transactions/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import ChoiceSwitch from '@/components/warehouse/choice-switch'
import { costOfUnits, formatUnitCost, parseCostInput } from '@/lib/costs'
import { priceOfOne, type PriceMode } from '@/lib/receiving-sets'

const HEADING_CLASS = 'text-sm font-semibold text-slate-800'

type Props = {
  transactionId: string
  isReceipt: boolean
  isSaving: boolean
  onSavingChange: (isSaving: boolean) => void
}

export default function TransactionDetails({ transactionId, isReceipt, isSaving, onSavingChange }: Props) {
  // null while loading, 'failed' if it could not be loaded
  const [details, setDetails] = useState<Details | 'failed' | null>(null)

  // Load the price and history when the form opens
  useEffect(() => {
    let isClosed = false // ignore the answer if the form was closed meanwhile
    loadDetails(transactionId).then((result) => {
      if (!isClosed) setDetails(result)
    })
    return () => { isClosed = true }
  }, [transactionId])

  // The result of the last price change
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  function clearMessages() {
    setMessage(null)
    setError(null)
  }

  // Run a price change, then load the price and history again. Returns whether
  // the change was saved.
  async function changePrice(
    action: () => Promise<{ error: string | null }>,
    successMessage: string
  ): Promise<boolean> {
    clearMessages()
    onSavingChange(true)
    try {
      const result = await action()
      if (result.error !== null) {
        setError(result.error)
        return false
      }
      setMessage(successMessage)
      setDetails(await loadDetails(transactionId))
      return true
    } catch {
      // No answer from the server, so we cannot know if it was saved
      setError('No answer from the server. Reload the page to see if the price was changed.')
      return false
    } finally {
      onSavingChange(false)
    }
  }

  return (
    <div className="mt-6 space-y-6 border-t border-slate-200 pt-4">
      {details === null && (
        <p className="text-sm text-slate-500">
          {isReceipt ? 'Loading the price and history…' : 'Loading the history…'}
        </p>
      )}

      {details !== null && details !== 'failed' && isReceipt && (
        <PriceSection
          price={details.price}
          quantity={details.quantity}
          isSaving={isSaving}
          onEdit={clearMessages}
          onSave={(mode, input) =>
            changePrice(() => saveReceiptPrice(transactionId, details.price, mode, input), 'Price saved.')
          }
          onRemove={() =>
            changePrice(() => removeReceiptPrice(transactionId, details.price), 'Price removed.')
          }
        />
      )}

      {/* Outside the price section, so it stays if loading again fails */}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {message && <p role="status" className="text-sm font-medium text-green-700">{message}</p>}

      {details === 'failed' && (
        <p className="text-sm text-red-600">
          {isReceipt ? 'The price and history could not be loaded.' : 'The history could not be loaded.'}
          {' '}You can still correct the fields above.
        </p>
      )}

      {details !== null && details !== 'failed' && (
        <section className="space-y-2">
          <h3 className={HEADING_CLASS}>History</h3>
          <ul className="space-y-2">
            {details.history.map((entry) => (
              <li key={entry.id} className="text-xs text-slate-500">
                <p className="font-medium text-slate-700">{entry.title}</p>
                {/* Each line starts with a different field name, so no two are the same */}
                {entry.lines.map((line) => (
                  <p key={line} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{line}</p>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

// Ask the server for the price and history. Any problem becomes 'failed'.
async function loadDetails(transactionId: string): Promise<Details | 'failed'> {
  try {
    const { details } = await getTransactionDetails(transactionId)
    return details ?? 'failed'
  } catch {
    return 'failed'
  }
}

// ---- Price paid --------------------------------------------------------------

function PriceSection({ price, quantity, isSaving, onEdit, onSave, onRemove }: {
  price: number | null // price per unit now
  quantity: number
  isSaving: boolean
  onEdit: () => void // something was typed
  onSave: (mode: PriceMode, input: string) => Promise<boolean>
  onRemove: () => Promise<boolean>
}) {
  const [mode, setMode] = useState<PriceMode>('unit')
  const [input, setInput] = useState('')

  // For "Total paid": the price per unit that will be saved
  const { cost: typed } = parseCostInput(input)
  const calculated =
    mode === 'total' && typed !== null && quantity > 0 ? priceOfOne(mode, typed, quantity) : null

  async function save() {
    if (await onSave(mode, input)) setInput('')
  }

  function remove() {
    if (!confirm(`Remove the price of ${formatUnitCost(price)} per unit? The removal will stay in the history.`)) return
    onRemove()
  }

  return (
    <section className="space-y-3">
      <h3 className={HEADING_CLASS}>Price paid</h3>
      <p className="text-sm text-slate-600">
        {price === null
          ? 'No price'
          : `${formatUnitCost(price)} per unit · ${formatUnitCost(costOfUnits(quantity, price))} total for ${quantity}`}
      </p>
      <p className="text-xs text-slate-500">
        The price changes the inventory value and cost of goods sold from the receipt date.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <ChoiceSwitch
          label="Price type"
          options={[
            { value: 'unit', label: 'Price per unit' },
            { value: 'total', label: 'Total paid' },
          ]}
          value={mode}
          onChange={(newMode) => {
            if (newMode === mode) return
            // The typed amount meant something else, so start again
            setMode(newMode)
            setInput('')
            onEdit()
          }}
          disabled={isSaving}
        />
        <div className="space-y-1.5">
          <Label htmlFor="edit-price">{mode === 'total' ? 'Total paid ($)' : 'Price per unit ($)'}</Label>
          <Input
            id="edit-price" type="text" inputMode="decimal" className="bg-white"
            value={input} disabled={isSaving}
            onChange={(e) => {
              setInput(e.target.value)
              onEdit()
            }}
          />
        </div>
      </div>

      {calculated !== null && (
        <p className="text-sm text-slate-600">{`= ${formatUnitCost(calculated)} per unit`}</p>
      )}

      <div className="flex gap-2">
        <Button type="button" disabled={isSaving} onClick={save}>Save price</Button>
        {price !== null && (
          <Button type="button" variant="outline" disabled={isSaving} onClick={remove}>Remove price</Button>
        )}
      </div>
    </section>
  )
}
