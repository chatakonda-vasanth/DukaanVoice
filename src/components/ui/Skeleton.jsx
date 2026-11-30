/**
 * Loading placeholder that mirrors the shape of the content it replaces.
 * The shimmer is CSS only and stops under prefers-reduced-motion.
 */
export default function Skeleton({ lines = 1, className = '', rounded = 'rounded-field' }) {
  const widths = ['w-full', 'w-4/5', 'w-2/3', 'w-3/4', 'w-1/2']

  return (
    <div className={`flex flex-col gap-2 ${className}`} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <span
          key={index}
          className={`skeleton block h-5 ${rounded} ${widths[index % widths.length]}`}
        />
      ))}
    </div>
  )
}
