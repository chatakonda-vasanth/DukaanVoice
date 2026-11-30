import { cx } from './cx'

/**
 * Pill-shaped quick choice (examples, filters, language). A chip is a touch
 * target, so it is at least 56px tall even when its text is short.
 */
export default function Chip({
  selected = false,
  className = '',
  type = 'button',
  children,
  ...props
}) {
  return (
    <button
      type={type}
      aria-pressed={props['aria-pressed'] ?? selected}
      className={cx(
        'inline-flex min-h-14 items-center justify-center gap-1 rounded-chip border-2 px-4 py-2 text-small font-bold transition-colors',
        selected
          ? 'border-brand bg-brand text-on-brand'
          : 'border-brand/40 bg-surface text-brand-dark hover:bg-brand-soft',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}
