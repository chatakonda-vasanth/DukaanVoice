import { hapticTap } from '../lib/haptics'
import { Button } from './ui'

/** Four large dots showing how many digits are entered. */
export function PinDots({ length = 4, filled = 0, tone = 'brand' }) {
  return (
    <div className="flex items-center justify-center gap-4" aria-hidden="true">
      {Array.from({ length }, (_, index) => (
        <span
          key={index}
          className={
            index < filled
              ? `h-5 w-5 rounded-chip ${tone === 'danger' ? 'bg-credit' : 'bg-brand'}`
              : 'h-5 w-5 rounded-chip border-[3px] border-line bg-surface'
          }
        />
      ))}
    </div>
  )
}

/**
 * The 3×4 keypad used for the PIN at onboarding and on the lock screen.
 * 56px+ keys, a haptic tick on every press, and no typing keyboard.
 */
export default function PinPad({
  value = '',
  onChange,
  maxLength = 4,
  disabled = false,
  clearLabel,
  backspaceLabel,
}) {
  const press = (digit) => {
    if (disabled || value.length >= maxLength) return
    hapticTap()
    onChange(value + digit)
  }

  const clear = () => {
    if (disabled) return
    hapticTap()
    onChange('')
  }

  const backspace = () => {
    if (disabled) return
    hapticTap()
    onChange(value.slice(0, -1))
  }

  return (
    <div className="grid grid-cols-3 gap-3">
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => (
        <Button
          key={digit}
          size="lg"
          disabled={disabled}
          onClick={() => press(String(digit))}
          aria-label={String(digit)}
        >
          {digit}
        </Button>
      ))}
      <Button
        size="lg"
        variant="secondary"
        disabled={disabled}
        onClick={clear}
        aria-label={clearLabel}
      >
        C
      </Button>
      <Button size="lg" disabled={disabled} onClick={() => press('0')} aria-label="0">
        0
      </Button>
      <Button
        size="lg"
        variant="secondary"
        disabled={disabled}
        onClick={backspace}
        aria-label={backspaceLabel}
      >
        ⌫
      </Button>
    </div>
  )
}
