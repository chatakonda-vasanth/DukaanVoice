import { cx } from './cx'
import Waveform from '../Waveform'

/**
 * The whole app in one control. 192px round, impossible to miss, with a calm
 * breathing halo and the live waveform inside while it listens.
 */
export default function BigMicButton({
  listening = false,
  disabled = false,
  onPress,
  label,
  level = 0,
}) {
  return (
    <div className="relative grid place-items-center py-2">
      {listening && (
        <>
          <span
            className="pulse-halo pointer-events-none absolute h-48 w-48 rounded-chip bg-brand/40"
            aria-hidden="true"
          />
          <span
            className="pulse-halo-late pointer-events-none absolute h-48 w-48 rounded-chip bg-brand/30"
            aria-hidden="true"
          />
        </>
      )}

      <button
        type="button"
        onClick={onPress}
        disabled={disabled}
        aria-label={label}
        aria-pressed={listening}
        className={cx(
          'relative grid h-48 w-48 place-items-center rounded-chip border-[6px] border-on-brand/30 text-on-brand transition-transform',
          listening ? 'bg-brand-dark' : 'bg-brand hover:bg-brand-dark',
          'active:translate-y-0.5 disabled:bg-ink-muted disabled:opacity-80',
        )}
      >
        {listening ? (
          <Waveform active level={level} tone="on-brand" bars={7} className="h-20" />
        ) : (
          <svg
            viewBox="0 0 24 24"
            className="h-24 w-24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <rect x="9" y="2.5" width="6" height="11.5" rx="3" fill="currentColor" stroke="none" />
            <path d="M5.5 11.5v1a6.5 6.5 0 0 0 13 0v-1" />
            <path d="M12 19v3M8.5 22h7" />
          </svg>
        )}
      </button>
    </div>
  )
}
