/** A calm placeholder that says what is missing and what to do next. */
export default function EmptyState({ icon = '🪙', title, body, action, className = '' }) {
  return (
    <div
      className={`flex flex-col items-center gap-2 rounded-card border-2 border-dashed border-line bg-surface/70 px-4 py-7 text-center ${className}`}
    >
      <span className="text-title" aria-hidden="true">
        {icon}
      </span>
      {title && <p className="text-body font-black text-ink">{title}</p>}
      {body && <p className="max-w-sm text-small font-semibold text-ink-muted">{body}</p>}
      {action && <div className="mt-2 w-full">{action}</div>}
    </div>
  )
}
