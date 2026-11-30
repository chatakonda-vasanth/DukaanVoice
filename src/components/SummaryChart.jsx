/**
 * The day's three money buckets as a small inline SVG chart. No chart library:
 * three bars, their values, and their labels. Colours match AmountText, and
 * every bar carries its number, so nothing depends on colour alone.
 */
export default function SummaryChart({ items, title, ariaLabel }) {
  const width = 320
  const height = 170
  const baseline = 124
  const barWidth = 56
  const slot = width / items.length
  const max = Math.max(1, ...items.map((item) => Math.max(0, item.value)))
  const money = (value) => `₹${Math.round(value).toLocaleString('en-IN')}`

  return (
    <figure className="flex flex-col gap-2">
      {title && <figcaption className="text-small font-bold text-ink-muted">{title}</figcaption>}
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} className="w-full">
        <line
          x1="8"
          y1={baseline}
          x2={width - 8}
          y2={baseline}
          stroke="var(--color-line)"
          strokeWidth="2"
        />
        {items.map((item, index) => {
          const center = slot * index + slot / 2
          const value = Math.max(0, item.value)
          const barHeight = value === 0 ? 0 : Math.max(8, Math.round((value / max) * 88))
          return (
            <g key={item.key}>
              {barHeight > 0 && (
                <rect
                  x={center - barWidth / 2}
                  y={baseline - barHeight}
                  width={barWidth}
                  height={barHeight}
                  rx="8"
                  style={{ fill: item.color }}
                />
              )}
              <text
                x={center}
                y={baseline - barHeight - 8}
                textAnchor="middle"
                style={{ fill: 'var(--color-ink)', fontSize: 18, fontWeight: 800 }}
              >
                {money(value)}
              </text>
              <text
                x={center}
                y={baseline + 24}
                textAnchor="middle"
                style={{ fill: 'var(--color-ink-muted)', fontSize: 14, fontWeight: 700 }}
              >
                {item.label}
              </text>
            </g>
          )
        })}
      </svg>
    </figure>
  )
}
