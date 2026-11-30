import { useCallback, useEffect, useState } from 'react'
import { setTourSeen } from '../lib/prefs'
import { speak, stopSpeaking } from '../lib/speech'
import { t } from '../lib/translations'
import { Button, Card, Screen } from './ui'

const STEPS = [
  { title: 'tourStep1Title', body: 'tourStep1Body', icon: '🎙️' },
  { title: 'tourStep2Title', body: 'tourStep2Body', icon: '👂' },
  { title: 'tourStep3Title', body: 'tourStep3Body', icon: '✅' },
]

/**
 * Three spoken and visual steps on first use: say a sale, hear it back, say
 * haan. Skipping or finishing marks the tour as seen; Settings can replay it.
 */
export default function Tour({ lang, onDone }) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])
  const [index, setIndex] = useState(0)
  const step = STEPS[index]
  const last = index === STEPS.length - 1

  useEffect(() => {
    const timer = setTimeout(() => {
      speak(`${tr(step.title)}. ${tr(step.body)}`, lang)
    }, 450)
    return () => {
      clearTimeout(timer)
      stopSpeaking()
    }
  }, [index, lang, step, tr])

  const finish = () => {
    setTourSeen()
    stopSpeaking()
    onDone?.()
  }

  return (
    <Screen title={tr('tourTitle')}>
      <Card tone="brand" className="flex flex-col items-center gap-4 py-8 text-center">
        <span aria-hidden="true" className="text-display">
          {step.icon}
        </span>
        <div>
          <p className="text-small font-bold text-ink-muted">
            {index + 1} / {STEPS.length}
          </p>
          <h2 className="mt-1 text-title font-black leading-tight text-brand-dark">
            {tr(step.title)}
          </h2>
          <p className="mt-2 text-body font-semibold leading-snug text-ink">{tr(step.body)}</p>
        </div>
      </Card>

      <div className="flex justify-center gap-2" aria-hidden="true">
        {STEPS.map((entry, dot) => (
          <span
            key={entry.title}
            className={`h-3 w-3 rounded-chip ${dot === index ? 'bg-brand' : 'bg-line'}`}
          />
        ))}
      </div>

      <Button block onClick={() => (last ? finish() : setIndex((value) => value + 1))}>
        {last ? tr('tourStart') : tr('tourNext')}
      </Button>
      <Button variant="secondary" block onClick={finish}>
        {tr('tourSkip')}
      </Button>
    </Screen>
  )
}
