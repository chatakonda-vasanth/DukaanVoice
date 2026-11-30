import { useCallback, useEffect, useMemo, useState } from 'react'
import { buildCsv, downloadCsv } from '../lib/csv'
import { getTopDues, getTotalsForDay, getTransactionsForDay } from '../lib/db'
import { speak } from '../lib/speech'
import { localeFor, t, typeLabel } from '../lib/translations'
import { AmountText, Button, Card, EmptyState, Screen, Skeleton } from './ui'
import SummaryChart from './SummaryChart'

const pad = (n) => String(n).padStart(2, '0')
const dateKeyOf = (day) => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`

/** Parse a YYYY-MM-DD input value as local midnight (never UTC). */
function dayStartOf(key) {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day).getTime()
}

export default function DailySummary({ lang }) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])
  const todayKey = dateKeyOf(new Date())
  const [dateKey, setDateKey] = useState(todayKey)
  const [totals, setTotals] = useState({ total: 0, cash: 0, upi: 0, credit: 0, count: 0 })
  const [rows, setRows] = useState([])
  const [dues, setDues] = useState([])
  const [loading, setLoading] = useState(true)
  const [exported, setExported] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const dayStart = dayStartOf(dateKey)
    Promise.all([getTotalsForDay(dayStart), getTransactionsForDay(dayStart), getTopDues(3)])
      .then(([summary, entries, top]) => {
        if (cancelled) return
        setTotals(summary)
        setRows(entries)
        setDues(top)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [dateKey])

  const handleExport = () => {
    downloadCsv(`dukaan-sales-${dateKey}.csv`, buildCsv(rows))
    setExported(tr('exportCsv'))
  }

  const dateText = new Date(dayStartOf(dateKey)).toLocaleDateString(localeFor(lang), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })

  const cards = useMemo(
    () => [
      { key: 'cash', label: 'cashTotal', value: totals.cash, type: 'cash' },
      { key: 'upi', label: 'upiTotal', value: totals.upi, type: 'upi' },
      { key: 'credit', label: 'creditTotal', value: totals.credit, type: 'credit' },
    ],
    [totals],
  )

  const chartItems = [
    { key: 'cash', label: tr('cashTotal'), value: totals.cash, color: 'var(--color-brand)' },
    { key: 'upi', label: tr('upiTotal'), value: totals.upi, color: 'var(--color-upi)' },
    { key: 'credit', label: tr('creditTotal'), value: totals.credit, color: 'var(--color-credit)' },
  ]

  return (
    <Screen
      title={tr('summaryTitle')}
      subtitle={dateKey === todayKey ? dateText : `${tr('summaryFor')} · ${dateText}`}
    >
      <div className="flex flex-col gap-2">
        <label htmlFor="summary-date" className="text-small font-bold text-ink">
          {tr('pickDate')}
        </label>
        <input
          id="summary-date"
          type="date"
          value={dateKey}
          max={todayKey}
          onChange={(event) => {
            if (event.target.value) {
              setDateKey(event.target.value)
              setExported('')
            }
          }}
          className="w-full rounded-field border-2 border-line-strong bg-surface px-4 py-3 text-body font-semibold text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
        />
      </div>

      <Card tone="brand" title={tr('totalSales')}>
        <AmountText amount={totals.total} size="lg" />
        <p className="mt-2 text-small font-semibold text-ink-muted">
          {tr(totals.count === 1 ? 'entriesOne' : 'entries', { count: totals.count })}
        </p>
      </Card>

      <div className="flex flex-col gap-3">
        {cards.map((card) => (
          <Card key={card.key} className="flex items-center justify-between gap-3">
            <p className="text-body font-bold text-ink">{tr(card.label)}</p>
            <AmountText
              amount={card.value}
              type={card.type}
              size="sm"
              label={card.type === 'credit' ? tr('creditLabel') : undefined}
              className="shrink-0"
            />
          </Card>
        ))}
      </div>

      <Card title={tr('chartTitle')}>
        {totals.count === 0 ? (
          <p className="text-small font-semibold text-ink-muted">{tr('noDataDay')}</p>
        ) : (
          <SummaryChart
            items={chartItems}
            ariaLabel={`${tr('chartTitle')}: ${chartItems
              .map((item) => `${item.label} ₹${item.value}`)
              .join(', ')}`}
          />
        )}
      </Card>

      <section className="flex flex-col gap-3">
        <h2 className="text-lead font-black text-ink">{tr('topDuesTitle')}</h2>
        {dues.length === 0 ? (
          <EmptyState icon="✅" title={tr('noDues')} />
        ) : (
          <ul className="flex flex-col gap-3">
            {dues.map((customer) => (
              <li key={customer.id}>
                <Card className="flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate text-body font-black text-ink">{customer.name}</p>
                  <AmountText
                    amount={customer.balance}
                    type="credit"
                    size="sm"
                    label={tr('creditLabel')}
                    className="shrink-0"
                  />
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Button block disabled={rows.length === 0 || loading} onClick={handleExport}>
        {tr('exportCsv')}
      </Button>
      {exported && (
        <p role="status" className="text-center text-small font-semibold text-brand">
          {exported}
        </p>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-lead font-black text-ink">{tr('todayEntries')}</h2>
        {loading ? (
          <Card>
            <Skeleton lines={3} />
          </Card>
        ) : rows.length === 0 ? (
          <EmptyState icon="🧾" title={tr('noDataDay')} />
        ) : (
          <ul className="flex flex-col gap-3">
            {rows.map((entry) => {
              const isCredit = entry.type === 'credit'
              return (
                <li key={entry.id}>
                  <Card className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-body font-black text-ink">{entry.customerName}</p>
                      <p className="truncate text-small text-ink-muted">
                        {new Date(entry.timestamp).toLocaleTimeString(localeFor(lang), {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {entry.items && entry.items.length ? ` · ${entry.items.join(', ')}` : ''}
                      </p>
                    </div>
                    <AmountText
                      amount={entry.amount}
                      type={isCredit ? 'credit' : entry.type}
                      size="sm"
                      label={isCredit ? tr('creditLabel') : typeLabel(lang, entry.type)}
                      className="shrink-0"
                    />
                  </Card>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <Button
        variant="secondary"
        block
        onClick={() => {
          speak(
            tr('todayTotalSpoken', {
              amount: totals.total,
              cash: totals.cash,
              upi: totals.upi,
              credit: totals.credit,
            }),
            lang,
          )
        }}
      >
        {tr('todayTotal')} 🔊
      </Button>
    </Screen>
  )
}
