import { cx } from './cx'

const TONES = {
  plain: 'bg-surface border-line',
  brand: 'bg-surface border-brand/50',
  muted: 'bg-surface-muted border-line',
  warn: 'bg-warn-soft border-warn/40',
  danger: 'bg-credit-soft border-credit/40',
}

/** A raised surface grouping one idea. Tones carry meaning, never decoration. */
export default function Card({
  as: Tag = 'section',
  tone = 'plain',
  title,
  headingLevel: Heading = 'h2',
  className = '',
  children,
  ...props
}) {
  return (
    <Tag
      className={cx('rounded-card border-2 p-5 shadow-card', TONES[tone] || TONES.plain, className)}
      {...props}
    >
      {title && <Heading className="mb-3 text-lead font-black text-ink">{title}</Heading>}
      {children}
    </Tag>
  )
}
