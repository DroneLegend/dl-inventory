'use client'

// -----------------------------------------------------------------------------
// Choice Switch
// -----------------------------------------------------------------------------
// A small row of buttons where exactly one is selected. Used on the Receive tab
// for "Items / Receive a set" and "Price per unit / Total paid".
// -----------------------------------------------------------------------------

type Props<T extends string> = {
  label: string // read aloud by screen readers
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
}

export default function ChoiceSwitch<T extends string>({ label, options, value, onChange, disabled }: Props<T>) {
  return (
    <div role="group" aria-label={label}
         style={{ display: 'flex', borderRadius: 12, overflow: 'hidden', border: '2px solid #1B2A4A' }}>
      {options.map((option) => {
        const isSelected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onChange(option.value)}
            disabled={disabled}
            style={{
              flex: 1, minHeight: 44, padding: '0 8px', border: 'none',
              background: isSelected ? '#1B2A4A' : '#fff',
              color: isSelected ? '#fff' : '#1B2A4A',
              fontSize: 14, fontWeight: 800, fontFamily: 'inherit', cursor: 'pointer',
            }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
