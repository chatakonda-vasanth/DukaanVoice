import { cx } from './cx'

/**
 * The one button every screen uses.
 *
 * variant: primary (do it) | secondary (go back / choose) | danger (delete)
 * size:    md (56px tall)  | lg (64px tall, for the most important action)
 *
 * Touch targets are never smaller than 56px, and the pressed state moves the
 * button down onto its shadow so it feels like a physical key.
 */
const VARIANTS = {
  primary:
    'bg-brand text-on-brand shadow-press hover:bg-brand-dark active:translate-y-0.5 active:shadow-none',
  secondary:
    'bg-surface text-brand-dark border-[3px] border-brand/50 hover:bg-brand-soft active:translate-y-0.5',
  danger:
    'bg-credit text-on-brand shadow-press-credit hover:bg-credit-dark active:translate-y-0.5 active:shadow-none',
}

const SIZES = {
  md: 'min-h-14 px-5 py-3 text-lead',
  lg: 'min-h-16 px-7 py-4 text-lead',
}

/** Shared button styling, so links can look exactly like buttons. */
export function buttonClass({
  variant = 'primary',
  size = 'md',
  block = false,
  className = '',
} = {}) {
  return cx(
    'inline-flex items-center justify-center gap-2 rounded-field font-black leading-tight transition-transform',
    VARIANTS[variant] || VARIANTS.primary,
    SIZES[size] || SIZES.md,
    block && 'w-full',
    'disabled:translate-y-0 disabled:border-line disabled:bg-surface-muted disabled:text-ink-muted disabled:shadow-none',
    className,
  )
}

export default function Button({
  variant = 'primary',
  size = 'md',
  block = false,
  type = 'button',
  className = '',
  children,
  ...props
}) {
  return (
    <button type={type} className={buttonClass({ variant, size, block, className })} {...props}>
      {children}
    </button>
  )
}
