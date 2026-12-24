// -----------------------------------------------------------------------------
// Shipment and Adjustment Reasons
// -----------------------------------------------------------------------------
// Shared rules for the reason and kit type saved on a stock movement. The forms
// use them for quick feedback, and the server actions use them again, where it
// counts. There is no database code here, so it can be tested on its own.
// -----------------------------------------------------------------------------

// A reason as shown in a form's list
export type Reason = {
  id: string
  name: string
  name_es: string
  needs_kit_type: boolean
}

export type MovementErrorCode =
  | 'reason_missing'
  | 'reason_invalid'
  | 'kit_type_missing'
  | 'kit_type_invalid'

// Error text in both form languages
export const MOVEMENT_ERRORS: Record<MovementErrorCode, { en: string; es: string }> = {
  reason_missing: {
    en: 'Pick a reason.',
    es: 'Elija una razon.',
  },
  reason_invalid: {
    en: 'That reason can no longer be used. Reload the page and pick another.',
    es: 'Esa razon ya no se puede usar. Recargue la pagina y elija otra.',
  },
  kit_type_missing: {
    en: 'Pick a kit type.',
    es: 'Elija un tipo de kit.',
  },
  kit_type_invalid: {
    en: 'That kit type can no longer be used. Reload the page and pick another.',
    es: 'Ese tipo de kit ya no se puede usar. Recargue la pagina y elija otro.',
  },
}

// Check a reason loaded from the database (null = it was not found)
export function checkReason(
  reason: { applies_to: string; is_active: boolean } | null,
  appliesTo: 'shipment' | 'adjustment'
): MovementErrorCode | null {
  if (!reason || !reason.is_active || reason.applies_to !== appliesTo) return 'reason_invalid'
  return null
}

// What to show in the Reason column of the transaction log.
// Individual shipments and adjustments need a reason, so without one they are
// "Unclassified". Kit shipments and receipts don't have reasons (null).
export function reasonLabel(tx: {
  transaction_type: string
  notes: string | null
  reasonName: string | null
  kitTypeName: string | null
}): string | null {
  if (tx.reasonName) return tx.reasonName
  const isKitShipment = tx.kitTypeName !== null || (tx.notes ?? '').startsWith('Kit shipment:')
  const needsReason =
    tx.transaction_type === 'adjust' || (tx.transaction_type === 'consume' && !isKitShipment)
  return needsReason ? 'Unclassified' : null
}
