import { useCallback, useState } from 'react'
import { t } from '../lib/translations'
import PinPad, { PinDots } from './PinPad'
import { Button, Card, Screen } from './ui'

/**
 * Choose a four-digit PIN: once, then again. The digits are compared in
 * memory only; the caller hashes the PIN and the plain value is dropped.
 */
export default function SetPin({
  lang,
  onDone,
  onCancel,
  titleKey = 'pinCreateTitle',
  bodyKey = 'pinCreateBody',
}) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])
  const [stage, setStage] = useState('new')
  const [first, setFirst] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')

  const handleChange = (next) => {
    setError('')
    setPin(next)
    if (next.length < 4) return
    if (stage === 'new') {
      setFirst(next)
      setPin('')
      setStage('confirm')
      return
    }
    if (next === first) {
      // Hand the PIN over and forget it here immediately.
      setPin('')
      setFirst('')
      onDone(next)
      return
    }
    setError(tr('pinMismatch'))
    setPin('')
    setFirst('')
    setStage('new')
  }

  return (
    <Screen
      title={stage === 'new' ? tr(titleKey) : tr('pinConfirmTitle')}
      subtitle={stage === 'new' ? tr(bodyKey) : tr('pinConfirmBody')}
    >
      <Card className="flex flex-col items-center gap-6">
        <p className="sr-only" aria-live="polite">
          {tr('pinDigits', { count: pin.length })}
        </p>
        <PinDots filled={pin.length} />
        {error && (
          <p role="alert" className="text-center text-small font-bold text-credit">
            {error}
          </p>
        )}
        <PinPad
          value={pin}
          onChange={handleChange}
          maxLength={4}
          clearLabel={tr('pinClear')}
          backspaceLabel={tr('pinBackspace')}
        />
        {onCancel && (
          <Button variant="secondary" block onClick={onCancel}>
            {tr('back')}
          </Button>
        )}
      </Card>
    </Screen>
  )
}
