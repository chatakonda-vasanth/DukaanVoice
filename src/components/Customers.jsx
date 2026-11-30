import { useCallback, useEffect, useMemo, useState } from 'react'
import { getCustomers } from '../lib/db'
import { t } from '../lib/translations'
import { AmountText, Button, Card, EmptyState, Screen, Skeleton, fieldClass } from './ui'

/** Everyone who buys on udhar, biggest dues first, searchable by name or phone. */
export default function Customers({ lang, onSelect, onAdd, version = 0 }) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])
  const [customers, setCustomers] = useState([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    getCustomers()
      .then((list) => {
        if (cancelled) return
        setCustomers(
          [...list].sort(
            (a, b) => (b.balance || 0) - (a.balance || 0) || a.name.localeCompare(b.name),
          ),
        )
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [version])

  const totalDue = customers.reduce((sum, customer) => sum + Math.max(0, customer.balance || 0), 0)

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return customers
    return customers.filter(
      (customer) =>
        String(customer.name || '')
          .toLowerCase()
          .includes(needle) ||
        String(customer.phone || '')
          .replace(/\s/g, '')
          .includes(needle.replace(/\s/g, '')),
    )
  }, [customers, query])

  return (
    <Screen title={tr('customersTitle')} subtitle={tr('customersSubtitle')}>
      {loading ? (
        <Card>
          <Skeleton lines={2} />
        </Card>
      ) : customers.length === 0 ? (
        <EmptyState icon="👥" title={tr('noCustomersTitle')} body={tr('noCustomersBody')} />
      ) : (
        <>
          <Card tone="brand" className="flex items-center justify-between gap-3">
            <p className="text-small font-bold text-ink-muted">{tr('owesYou')}</p>
            <AmountText amount={totalDue} type="credit" size="md" label={tr('creditLabel')} />
          </Card>

          <Button block onClick={onAdd}>
            + {tr('addCustomer')}
          </Button>

          <div>
            <label htmlFor="customer-search" className="sr-only">
              {tr('searchCustomers')}
            </label>
            <input
              id="customer-search"
              type="search"
              inputMode="search"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tr('searchCustomers')}
              className={fieldClass}
            />
          </div>

          {matches.length === 0 ? (
            <EmptyState icon="🔍" title={tr('noSearchResults')} />
          ) : (
            <ul className="flex flex-col gap-3">
              {matches.map((customer) => (
                <li key={customer.id}>
                  <Card
                    as="button"
                    type="button"
                    onClick={() => onSelect?.(customer.id)}
                    className="flex w-full items-center justify-between gap-3 text-left transition-transform active:translate-y-px"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-body font-black text-ink">
                        {customer.name}
                      </span>
                      {customer.phone && (
                        <span className="block text-small font-semibold tabular-nums text-ink-muted">
                          {customer.phone}
                        </span>
                      )}
                    </span>
                    {customer.balance > 0 ? (
                      <AmountText
                        amount={customer.balance}
                        type="credit"
                        size="sm"
                        label={tr('creditLabel')}
                        className="shrink-0"
                      />
                    ) : (
                      <span className="shrink-0 rounded-chip bg-brand-soft px-3 py-2 text-small font-bold text-brand-dark">
                        {tr('noDues')}
                      </span>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Screen>
  )
}
