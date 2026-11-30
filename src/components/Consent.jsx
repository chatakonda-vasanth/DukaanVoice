import { t } from '../lib/translations'
import { Button, Card, Screen } from './ui'

/**
 * First-launch consent screen.
 *
 * Shown once, before the language picker, and written to localStorage only
 * when the shopkeeper taps through. It says plainly what the app does with the
 * microphone and the ledger, because both are things a first-time user should
 * not have to guess.
 */
export default function Consent({ lang, onAccept }) {
  const tr = (key) => t(lang, key)
  const points = ['consentPoint1', 'consentPoint2', 'consentPoint3', 'consentPoint4']

  return (
    <Screen title={tr('consentTitle')} subtitle={tr('consentBody')}>
      <ul className="flex flex-col gap-3">
        {points.map((key) => (
          <li key={key}>
            <Card as="div" className="flex gap-3">
              <span aria-hidden="true" className="text-lead font-black text-brand">
                ✓
              </span>
              <span className="text-small font-semibold leading-snug text-ink">{tr(key)}</span>
            </Card>
          </li>
        ))}
      </ul>

      <Button block size="lg" onClick={onAccept}>
        {tr('consentAccept')}
      </Button>
    </Screen>
  )
}
