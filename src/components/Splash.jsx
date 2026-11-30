import { useEffect } from 'react'
import { t } from '../lib/translations'

/** First thing on a fresh install: the brand, then straight to the language. */
export default function Splash({ lang = 'en', onDone }) {
  const tr = (key) => t(lang, key)

  useEffect(() => {
    const timer = setTimeout(() => onDone?.(), 1100)
    return () => clearTimeout(timer)
  }, [onDone])

  return (
    <button
      type="button"
      onClick={() => onDone?.()}
      className="flex min-h-dvh w-full flex-col items-center justify-center gap-5 bg-brand px-6 text-center text-on-brand"
    >
      <span
        className="grid h-32 w-32 place-items-center rounded-chip bg-on-brand/15"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-20 w-20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 9h16l-1.2 11H5.2L4 9Z" />
          <path d="M3 9 5.5 4h13L21 9" />
          <path d="M9 13.5h6" />
        </svg>
      </span>
      <h1 className="text-display font-black leading-tight">{tr('appName')}</h1>
      <p className="text-lead font-semibold text-on-brand/85">{tr('tagline')}</p>
    </button>
  )
}
