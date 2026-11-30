import { formatQty, totalsOf } from '../lib/bill'
import { t } from '../lib/translations'
import { buttonClass, Button } from './ui'

/**
 * The bill, on screen, in the same shape it is spoken.
 *
 * Left: item name and quantity. Right: the line price, right-aligned. Then
 * Subtotal, Discount (a negative line) and the big final total. The whole
 * panel is an aria-live region, so every spoken item and the new total are
 * announced without the shopkeeper touching the phone.
 *
 * Money arrives here already rounded to whole rupees by bill.js; nothing in
 * this component does arithmetic that could produce a fraction.
 */
export default function BillPanel({
  bill,
  lang,
  onDone = null,
  doneLabel = '',
  shareUrl = null,
  shareLabel = '',
  noPhoneLabel = '',
}) {
  const items = Array.isArray(bill?.items) ? bill.items : []
  const totals = totalsOf(bill)

  return (
    <section aria-live="polite" aria-atomic="false" aria-label={t(lang, 'billTitle')}>
      {bill?.customerName && (
        <p className="mb-2 text-body font-black text-brand-dark">{bill.customerName}</p>
      )}

      {items.length === 0 ? (
        <p className="rounded-field bg-cream px-4 py-3 text-body font-semibold text-ink-muted">
          {t(lang, 'billEmpty')}
        </p>
      ) : (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li
              key={item.id || `${item.name}-${item.qty}-${item.lineTotal}`}
              className="flex items-baseline justify-between gap-3 border-b border-line py-3 last:border-b-0"
            >
              {/* LEFT: the item and how much of it. */}
              <span className="min-w-0 break-words text-body font-bold text-ink">
                {item.label || item.name}
                <span className="ml-2 whitespace-nowrap text-small font-semibold text-ink-muted">
                  {formatQty(item.qty)} {item.unit}
                </span>
              </span>
              {/* RIGHT: the line price, right-aligned. */}
              <span className="shrink-0 whitespace-nowrap text-right text-body font-black tabular-nums text-ink">
                ₹{item.lineTotal}
              </span>
            </li>
          ))}
        </ul>
      )}

      <dl className="mt-2 flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-body font-semibold text-ink-muted">{t(lang, 'billSubtotal')}</dt>
          <dd className="shrink-0 whitespace-nowrap text-body font-black tabular-nums text-ink">
            ₹{totals.subtotal}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-body font-semibold text-ink-muted">{t(lang, 'billDiscountLabel')}</dt>
          <dd className="shrink-0 whitespace-nowrap text-body font-black tabular-nums text-credit">
            -₹{totals.discount}
          </dd>
        </div>
        <div className="mt-1 flex items-center justify-between gap-3 border-t-2 border-ink/15 pt-3">
          <dt className="text-lead font-black text-ink">{t(lang, 'billTotal')}</dt>
          <dd className="shrink-0 whitespace-nowrap text-title font-black tabular-nums text-brand-dark">
            ₹{totals.total}
          </dd>
        </div>
      </dl>

      {shareUrl && (
        <a
          href={shareUrl}
          target="_blank"
          rel="noreferrer"
          className={buttonClass({ variant: 'primary', block: true, className: 'mt-4' })}
        >
          {shareLabel}
        </a>
      )}
      {!shareUrl && noPhoneLabel && (
        <p className="mt-3 text-small font-bold text-credit">{noPhoneLabel}</p>
      )}

      {onDone && (
        <Button block className="mt-4" onClick={onDone}>
          {doneLabel}
        </Button>
      )}
    </section>
  )
}
