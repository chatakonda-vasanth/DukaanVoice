import { t } from '../lib/translations'
import { Button, Card, Screen } from './ui'

/**
 * Shown when the browser reports the microphone as blocked. It replaces the
 * voice screen entirely: three big numbered steps, then either try the mic
 * again (permission may have changed) or type the sale.
 */
export default function MicHelp({ lang, onRetry, onType }) {
  const tr = (key) => t(lang, key)
  const steps = [tr('micHelpStep1'), tr('micHelpStep2'), tr('micHelpStep3')]

  return (
    <Screen title={tr('micHelpTitle')}>
      <Card tone="danger">
        <p className="text-title leading-none" aria-hidden="true">
          🎙️
        </p>
        <ol className="mt-4 flex list-none flex-col gap-4">
          {steps.map((step, index) => (
            <li key={step} className="flex items-start gap-3">
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-chip bg-brand text-lead font-black text-on-brand">
                {index + 1}
              </span>
              <span className="pt-1 text-body font-semibold leading-snug text-ink">{step}</span>
            </li>
          ))}
        </ol>
      </Card>

      <Button block size="lg" onClick={onRetry}>
        {tr('micHelpRetry')}
      </Button>
      <Button block size="lg" variant="secondary" onClick={onType}>
        {tr('micHelpType')}
      </Button>
    </Screen>
  )
}
