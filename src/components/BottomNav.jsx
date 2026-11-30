import { t } from '../lib/translations'

const ICONS = {
  home: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
      <path d="M9.5 21v-6h5v6" />
    </>
  ),
  customers: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5" />
      <path d="M16.5 4.5a3.5 3.5 0 0 1 0 7" />
      <path d="M18 13.8c2.1.8 3.5 2.8 3.5 5.2" />
    </>
  ),
  summary: (
    <>
      <path d="M4 20V4" />
      <path d="M4 20h16" />
      <path d="M8 16v-5M13 16V7M18 16v-8" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" />
    </>
  ),
}

const LABELS = {
  home: 'navHome',
  customers: 'navCustomers',
  summary: 'navSummary',
  settings: 'navSettings',
}

const TABS = ['home', 'customers', 'summary', 'settings']

/** Four big icon + label tabs, always in the shopkeeper's language. */
export default function BottomNav({ lang, active, onChange }) {
  return (
    <nav
      aria-label={t(lang, 'appName')}
      className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-line bg-surface shadow-nav"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <ul className="mx-auto grid w-full max-w-xl grid-cols-4 gap-0 px-1 py-2">
        {TABS.map((tab) => {
          const selected = tab === active
          return (
            <li key={tab}>
              <button
                type="button"
                onClick={() => onChange(tab)}
                aria-current={selected ? 'page' : undefined}
                className={
                  selected
                    ? 'flex min-h-16 w-full flex-col items-center justify-center gap-1 rounded-field bg-brand-soft px-1 py-1 text-brand-dark'
                    : 'flex min-h-16 w-full flex-col items-center justify-center gap-1 rounded-field px-1 py-1 text-ink-muted hover:bg-surface-muted'
                }
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-7 w-7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={selected ? '2.4' : '2'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {ICONS[tab]}
                </svg>
                <span className="w-full text-center text-micro font-bold leading-tight [overflow-wrap:anywhere]">
                  {t(lang, LABELS[tab])}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
