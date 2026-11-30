import { t } from '../../lib/translations'
import { cx } from './cx'
import Button from './Button'

/**
 * A short-lived message that sits above the bottom navigation, with one
 * optional action (the 10-second undo). Announced politely to screen readers.
 */
export default function Toast({
  open,
  message,
  actionLabel,
  onAction,
  onClose,
  closeLabel = t('en', 'close'),
  tone = 'neutral',
  className = '',
}) {
  if (!open) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className={cx(
        'toast-in fixed inset-x-0 bottom-[calc(6.5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex w-[calc(100%-2rem)] max-w-md items-center justify-between gap-3 rounded-card px-4 py-3 shadow-sheet',
        tone === 'danger' ? 'bg-credit text-on-brand' : 'bg-ink text-on-brand',
        className,
      )}
    >
      <p className="text-small font-bold leading-snug">{message}</p>
      {actionLabel && onAction && (
        <Button
          variant="secondary"
          size="md"
          onClick={onAction}
          className="shrink-0 border-0 bg-surface px-3 text-body text-ink hover:bg-surface-muted"
        >
          {actionLabel}
        </Button>
      )}
      {!actionLabel && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="grid h-14 w-14 shrink-0 place-items-center rounded-chip text-title font-black text-on-brand"
        >
          ×
        </button>
      )}
    </div>
  )
}
