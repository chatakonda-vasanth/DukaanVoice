import { useEffect } from 'react'
import { speak } from '../lib/speech'
import { languageOptions, t } from '../lib/translations'
import { Button, Screen } from './ui'

const LABEL_KEYS = { te: 'langTe', hi: 'langHi', en: 'langEn' }

/** Big, spoken first-launch language picker. */
export default function LanguageChoice({ lang, onPick }) {
  const tr = (key, vars) => t(lang, key, vars)

  // Greet by voice as soon as the screen opens (best effort; needs a gesture
  // on most mobile browsers, which the tap below provides anyway).
  useEffect(() => {
    const timer = setTimeout(() => {
      speak(tr('chooseLanguageHint'), lang)
    }, 400)
    return () => clearTimeout(timer)
    // tr is rebuilt every render but only reads `lang`, which is already a dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang])

  const choose = (code) => {
    // Say the language in its own language, then move on.
    speak(t(code, LABEL_KEYS[code]), code)
    setTimeout(() => onPick(code), 750)
  }

  return (
    <Screen title={tr('appName')} subtitle={tr('chooseLanguage')}>
      <p className="text-body text-ink-muted">{tr('chooseLanguageHint')}</p>

      <div className="flex flex-col gap-4">
        {languageOptions.map((code) => (
          <Button
            key={code}
            variant="secondary"
            size="lg"
            block
            onClick={() => choose(code)}
            className="justify-between px-5 text-left"
          >
            <span className="text-title leading-tight text-ink">{tr(LABEL_KEYS[code])}</span>
            <span className="rounded-chip bg-brand px-3 py-1 text-small font-bold text-on-brand">
              {code.toUpperCase()}
            </span>
          </Button>
        ))}
      </div>

      <p className="text-center text-small font-semibold text-ink-muted">{tr('tagline')}</p>
    </Screen>
  )
}
