import { useCallback, useState } from 'react'
import { t } from '../lib/translations'
import { Button, Card, Screen } from './ui'

/**
 * One-time recovery code. It is generated from secure random numbers, shown
 * once here, and then only its PBKDF2 hash is stored. The checkbox is the
 * shopkeeper confirming they wrote it down; setup cannot finish without it.
 */
export default function RecoveryCode({ lang, code, saving = false, error, onDone }) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])
  const [saved, setSaved] = useState(false)
  const [warn, setWarn] = useState(false)

  const groups = [code.slice(0, 4), code.slice(4, 8)]

  return (
    <Screen title={tr('recoveryTitle')} subtitle={tr('recoveryBody')}>
      <Card tone="warn" className="flex flex-col items-center gap-4">
        <div
          className="flex flex-wrap items-center justify-center gap-3"
          aria-label={code.split('').join(' ')}
        >
          {groups.map((group, index) => (
            <span
              key={index}
              data-recovery-group
              className="rounded-field bg-surface px-3 py-3 text-lead font-black tabular-nums tracking-[0.12em] text-ink shadow-card"
            >
              {group}
            </span>
          ))}
        </div>
      </Card>

      <label
        htmlFor="recovery-saved"
        className="flex min-h-16 cursor-pointer items-center gap-4 rounded-card border-2 border-line bg-surface px-4 py-3"
      >
        <input
          id="recovery-saved"
          type="checkbox"
          checked={saved}
          onChange={(event) => {
            setSaved(event.target.checked)
            setWarn(false)
          }}
          className="h-7 w-7 shrink-0 accent-[var(--color-brand)]"
        />
        <span className="text-body font-bold text-ink">{tr('recoverySaved')}</span>
      </label>

      {(warn || error) && (
        <p role="alert" className="text-small font-bold text-credit">
          {error || tr('recoveryMissing')}
        </p>
      )}

      <Button
        block
        size="lg"
        disabled={saving}
        onClick={() => {
          if (!saved) {
            setWarn(true)
            return
          }
          onDone()
        }}
      >
        {tr('recoveryConfirm')}
      </Button>
    </Screen>
  )
}
