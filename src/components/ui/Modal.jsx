import { useEffect, useId, useRef } from 'react'
import { t } from '../../lib/translations'
import { cx } from './cx'

/**
 * A bottom sheet. Used for anything that needs an answer before the screen
 * changes (confirmations, forms). Escape and the backdrop close it; focus
 * moves into the sheet and returns to the trigger afterwards.
 */
export default function Modal({
  open,
  title,
  onClose,
  closeLabel = t('en', 'close'),
  children,
  tone = 'plain',
  className = '',
}) {
  const headingId = useId()
  const sheetRef = useRef(null)
  const lastFocus = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    lastFocus.current = document.activeElement
    const timer = setTimeout(() => sheetRef.current?.focus(), 30)
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose?.()
        return
      }
      if (event.key !== 'Tab') return
      // Keep focus inside the sheet: Tab from the last control wraps to the
      // first, and Shift+Tab from the sheet itself wraps to the last.
      const focusables = sheetRef.current?.querySelectorAll(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      if (!focusables || focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      // The sheet itself gets initial focus. If focus is anywhere else in the
      // page, bring it back instead of letting Tab roam the background.
      if (!sheetRef.current?.contains(document.activeElement)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
        return
      }
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === sheetRef.current)
      ) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKeyDown)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      lastFocus.current?.focus?.()
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        type="button"
        aria-label={closeLabel}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 bg-ink/50"
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className={cx(
          'sheet-in relative w-full max-w-xl rounded-t-sheet border-t-4 p-5 pb-[calc(2rem+env(safe-area-inset-bottom))] shadow-sheet',
          tone === 'danger' ? 'border-credit bg-credit-soft' : 'border-brand bg-surface',
          className,
        )}
      >
        <div className="mx-auto mb-4 h-1 w-16 rounded-chip bg-ink/20" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <h2 id={headingId} className="text-lead font-black leading-tight text-ink">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="grid h-14 w-14 shrink-0 place-items-center rounded-chip border-2 border-line bg-surface text-title font-black text-ink"
          >
            ×
          </button>
        </div>
        <div className="mt-4 flex flex-col gap-3">{children}</div>
      </div>
    </div>
  )
}
