/**
 * Animated listening waveform. Purely visual: CSS drives the breathing, the
 * microphone level drives the height. Respects prefers-reduced-motion (the
 * animation stops; heights still move with the voice).
 */
const BASES = [28, 44, 58, 36, 52, 66, 42, 56, 30]

export default function Waveform({
  active = true,
  level = 0,
  tone = 'brand',
  bars = BASES.length,
  className = '',
}) {
  const shape = BASES.slice(0, bars)
  const lift = active ? 0.45 + Math.min(1, Math.max(0, level)) * 0.55 : 0.35
  const colour = tone === 'on-brand' ? 'bg-on-brand' : 'bg-brand'
  const quietColour = tone === 'on-brand' ? 'bg-on-brand/40' : 'bg-brand/40'

  return (
    <div className={`flex h-16 items-center justify-center gap-2 ${className}`} aria-hidden="true">
      {shape.map((height, index) => (
        <span
          key={index}
          className={
            active ? `wave-bar w-2 rounded-chip ${colour}` : `w-2 rounded-chip ${quietColour}`
          }
          style={{
            height: `${Math.round(height * lift)}px`,
            animationDelay: `${index * 90}ms`,
            transition: 'height 140ms linear',
          }}
        />
      ))}
    </div>
  )
}
