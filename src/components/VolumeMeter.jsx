/**
 * Live volume bars. Purely visual: the bars grow with the microphone level so
 * the shopkeeper can see that the phone is hearing them (and see a noisy road
 * before recognition fails).
 */
const BARS = 12

export default function VolumeMeter({ level = 0, tooNoisy = false, label }) {
  const lit = Math.round(Math.min(1, Math.max(0, level)) * BARS)
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="flex h-10 items-end gap-1" role="img" aria-label={label} aria-hidden="true">
        {Array.from({ length: BARS }, (_, index) => {
          const height = 8 + index * 2
          const on = index < lit
          return (
            <span
              key={index}
              style={{ height }}
              className={
                on
                  ? `w-2 rounded-chip ${tooNoisy ? 'bg-credit' : 'bg-brand'}`
                  : 'w-2 rounded-chip bg-line'
              }
            />
          )
        })}
      </div>
      <span
        className={
          tooNoisy ? 'text-small font-bold text-credit' : 'text-small font-semibold text-ink-muted'
        }
      >
        {tooNoisy ? '🔊' : '🎤'}
      </span>
    </div>
  )
}
