/**
 * Every screen shares this frame: the same width, gutter, header and enough
 * bottom space for the fixed navigation (plus the iPhone home indicator).
 */
export default function Screen({
  title,
  subtitle,
  actions,
  children,
  className = '',
  contentClassName = '',
}) {
  return (
    <main
      className={`mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-[calc(8rem+env(safe-area-inset-bottom))] pt-5 ${className}`}
    >
      {(title || subtitle || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-48">
            {title && (
              <h1 className="text-title font-black leading-tight text-brand-dark">{title}</h1>
            )}
            {subtitle && <p className="text-small font-semibold text-ink-muted">{subtitle}</p>}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </header>
      )}
      <div className={`flex flex-col gap-5 ${contentClassName}`}>{children}</div>
    </main>
  )
}
