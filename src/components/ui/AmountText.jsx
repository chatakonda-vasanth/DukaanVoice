import { cx } from './cx'

const SIZES = {
  sm: 'text-lead',
  md: 'text-title',
  lg: 'text-display',
}

/**
 * Money, always in whole rupees. A credit (udhar) is red AND carries a visible
 * "Credit" label, so the meaning never depends on colour alone.
 */
export default function AmountText({
  amount,
  type = 'cash',
  size = 'md',
  label,
  showLabel = true,
  className = '',
}) {
  const credit = type === 'credit'
  const value = Number.isFinite(Number(amount)) ? Math.round(Number(amount)) : 0
  const tone = credit ? 'text-credit' : type === 'upi' ? 'text-upi' : 'text-ink'

  return (
    <span className={cx('inline-flex flex-col items-end leading-none', className)}>
      <span className={cx('font-black tabular-nums', SIZES[size] || SIZES.md, tone)}>₹{value}</span>
      {credit && showLabel && label && (
        <span className="mt-1 rounded-chip bg-credit-soft px-2 py-1 text-micro font-black uppercase tracking-wide text-credit">
          {label}
        </span>
      )}
      {!credit && label && (
        <span className="mt-1 text-micro font-semibold text-ink-muted">{label}</span>
      )}
    </span>
  )
}
