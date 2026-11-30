import { useCallback, useEffect, useState } from 'react'
import { hapticError } from '../lib/haptics'
import { MAX_ATTEMPTS, clearLockout, readLockout, recordFailure } from '../lib/lockout'
import { markUnlocked, savePin, verifyPin, verifyRecoveryCode } from '../lib/pin'
import { t } from '../lib/translations'
import PinPad, { PinDots } from './PinPad'
import SetPin from './SetPin'
import { Button, Card, Screen } from './ui'

/**
 * The lock screen. Four dots, a 3×4 keypad, and no password field.
 *
 * Five wrong tries lock the keypad for 30 seconds, then a minute, then longer.
 * "Forgot PIN?" accepts the one-time recovery code and then asks for a new PIN.
 */
export default function Lock({ lang, shop, onUnlocked }) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])
  const [phase, setPhase] = useState('pin')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [lock, setLock] = useState(() => readLockout())

  // Tick the countdown while the keypad is locked.
  useEffect(() => {
    if (!lock.locked) return undefined
    const timer = setInterval(() => setLock(readLockout()), 1000)
    return () => clearInterval(timer)
  }, [lock.locked])

  const remainingSeconds = Math.ceil(lock.remainingMs / 1000)
  const triesLeft = lock.locked
    ? 0
    : MAX_ATTEMPTS - (lock.fails % MAX_ATTEMPTS || 0) || MAX_ATTEMPTS

  const submitPin = useCallback(
    async (candidate) => {
      if (busy) return
      setBusy(true)
      const ok = await verifyPin(candidate)
      if (ok) {
        clearLockout()
        markUnlocked()
        setPin('')
        onUnlocked?.()
        return
      }
      const next = recordFailure()
      hapticError()
      setLock(next)
      setPin('')
      setError(tr('lockWrong'))
      setBusy(false)
    },
    [busy, onUnlocked, tr],
  )

  const handlePin = (next) => {
    if (lock.locked || busy) return
    setError('')
    setPin(next)
    if (next.length === 4) submitPin(next)
  }

  const submitRecovery = async () => {
    if (busy) return
    setBusy(true)
    const ok = await verifyRecoveryCode(code)
    setBusy(false)
    if (ok) {
      clearLockout()
      setLock(readLockout())
      setCode('')
      setError('')
      setPhase('reset')
      return
    }
    const next = recordFailure()
    hapticError()
    setLock(next)
    setCode('')
    setError(tr('recoveryWrong'))
  }

  if (phase === 'reset') {
    return (
      <SetPin
        lang={lang}
        titleKey="recoveryResetPin"
        bodyKey="pinCreateBody"
        onDone={async (newPin) => {
          await savePin(newPin)
          clearLockout()
          markUnlocked()
          onUnlocked?.()
        }}
      />
    )
  }

  if (phase === 'recovery') {
    return (
      <Screen title={tr('recoveryAskTitle')} subtitle={tr('recoveryAskBody')}>
        <Card>
          <label htmlFor="recovery-code" className="text-small font-bold text-ink">
            {tr('recoveryTitle')}
          </label>
          <input
            id="recovery-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            value={code}
            onChange={(event) => {
              setError('')
              setCode(event.target.value.replace(/\D/g, ''))
            }}
            className="mt-2 min-h-16 w-full rounded-field border-2 border-line-strong bg-cream px-4 py-3 text-center text-title font-black tabular-nums tracking-[0.3em] text-ink"
          />
          {lock.locked && (
            <p role="status" className="mt-3 text-small font-bold text-credit">
              {tr('lockLockedFor', { seconds: remainingSeconds })}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-3 text-small font-bold text-credit">
              {error}
            </p>
          )}
          <Button
            block
            size="lg"
            className="mt-4"
            disabled={busy || lock.locked || code.length !== 8}
            onClick={submitRecovery}
          >
            {tr('continueAction')}
          </Button>
          <Button
            variant="secondary"
            block
            className="mt-3"
            onClick={() => {
              setPhase('pin')
              setCode('')
              setError('')
            }}
          >
            {tr('back')}
          </Button>
        </Card>
      </Screen>
    )
  }

  return (
    <Screen title={shop?.name || tr('appName')} subtitle={tr('lockWelcome')}>
      <Card className="flex flex-col items-center gap-6">
        <span aria-hidden="true" className="text-title">
          🔒
        </span>
        <p className="text-body font-black text-ink">{tr('lockEnterPin')}</p>
        <p className="sr-only" aria-live="polite">
          {tr('pinDigits', { count: pin.length })}
        </p>
        <PinDots filled={pin.length} tone={error ? 'danger' : 'brand'} />

        {lock.locked ? (
          <p role="status" className="text-center text-small font-black text-credit">
            {tr('lockLockedFor', { seconds: remainingSeconds })}
          </p>
        ) : error ? (
          <p role="alert" className="text-center text-small font-black text-credit">
            {error}
          </p>
        ) : (
          <p className="text-center text-small font-semibold text-ink-muted">
            {tr('lockAttemptsLeft', { count: triesLeft })}
          </p>
        )}

        <PinPad
          value={pin}
          onChange={handlePin}
          maxLength={4}
          disabled={busy || lock.locked}
          clearLabel={tr('pinClear')}
          backspaceLabel={tr('pinBackspace')}
        />

        <Button
          variant="secondary"
          block
          onClick={() => {
            setPhase('recovery')
            setPin('')
            setError('')
          }}
        >
          {tr('forgotPin')}
        </Button>
      </Card>
    </Screen>
  )
}
