import { useCallback, useEffect, useState } from 'react'
import {
  addCustomer,
  getCustomer,
  getCustomerHistory,
  getShop,
  savePayment,
  updateCustomer,
} from '../lib/db'
import { buildReminderMessage, buildWhatsAppUrl, normalisePhone } from '../lib/reminder'
import { localeFor, t, typeLabel } from '../lib/translations'
import {
  AmountText,
  Button,
  Card,
  EmptyState,
  Modal,
  Screen,
  Skeleton,
  buttonClass,
  fieldClass,
} from './ui'

const EMPTY = { total: 0, cash: 0, upi: 0, credit: 0 }

/**
 * One customer's whole account: balance, every entry, and the four things a
 * shopkeeper does next — remind, call, take a payment, or fix their details.
 * A `customerId` of null means "add a new customer" (used by the Add button
 * and by the voice command "Ramesh ka account dikhao").
 */
export default function CustomerDetail({ lang, customerId, onBack, onSaved, onChanged }) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])
  const adding = !customerId
  const [customer, setCustomer] = useState(null)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(!adding)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const closePayment = useCallback(() => {
    setPaymentOpen(false)
    setError('')
  }, [])
  const closeEdit = useCallback(() => {
    setEditOpen(false)
    setError('')
  }, [])

  const load = useCallback(async () => {
    if (!customerId) {
      setLoading(false)
      return
    }
    const [found, history] = await Promise.all([
      getCustomer(customerId),
      getCustomerHistory(customerId),
    ])
    setCustomer(found || null)
    setRows(history)
    setLoading(false)
  }, [customerId])

  useEffect(() => {
    let cancelled = false
    load().catch(() => {
      if (!cancelled) setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [load])

  const shopName = getShop()?.name || tr('appName')
  const reminderUrl = customer
    ? buildWhatsAppUrl({
        phone: customer.phone,
        message: buildReminderMessage({
          lang,
          customerName: customer.name,
          amount: customer.balance,
          shopName,
        }),
      })
    : null
  const telHref =
    customer && normalisePhone(customer.phone) ? `tel:+${normalisePhone(customer.phone)}` : null

  const handleAdd = async (event) => {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const created = await addCustomer({ name, phone })
      onChanged?.()
      onSaved?.(created.id)
    } catch {
      setError(tr('customerSaved'))
    } finally {
      setBusy(false)
    }
  }

  const handlePayment = async (event) => {
    event.preventDefault()
    const rupees = Math.round(Number(amount))
    if (!Number.isFinite(rupees) || rupees <= 0 || busy) return
    setBusy(true)
    setError('')
    try {
      await savePayment({ customerId: customer.id, amount: rupees })
      setPaymentOpen(false)
      setAmount('')
      setNotice(tr('paymentRecorded'))
      await load()
      onChanged?.()
    } catch {
      setError(tr('saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  const openEdit = () => {
    setName(customer?.name || '')
    setPhone(customer?.phone || '')
    setError('')
    setEditOpen(true)
  }

  const handleEdit = async (event) => {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const next = await updateCustomer(customer.id, { name, phone })
      setCustomer(next)
      setEditOpen(false)
      setNotice(tr('customerSaved'))
      onChanged?.()
    } catch {
      setError(tr('saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  if (adding) {
    return (
      <Screen
        title={tr('addCustomerTitle')}
        actions={
          <Button variant="secondary" size="sm" onClick={onBack}>
            {tr('backToCustomers')}
          </Button>
        }
      >
        <Card>
          <form onSubmit={handleAdd} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <label htmlFor="customer-name" className="text-small font-bold text-ink">
                {tr('customerNameLabel')}
              </label>
              <input
                id="customer-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                autoComplete="off"
                className={fieldClass}
              />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="customer-phone" className="text-small font-bold text-ink">
                {tr('customerPhoneLabel')}
              </label>
              <input
                id="customer-phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                autoComplete="off"
                className={fieldClass}
              />
            </div>
            {error && (
              <p role="alert" className="text-small font-bold text-credit">
                {error}
              </p>
            )}
            <Button type="submit" block disabled={busy || !name.trim()}>
              {tr('saveCustomer')}
            </Button>
          </form>
        </Card>
      </Screen>
    )
  }

  const totals = rows.reduce(
    (sum, row) => {
      if (row.type !== 'payment') {
        sum.total += row.amount
        if (row.type === 'cash') sum.cash += row.amount
        else if (row.type === 'upi') sum.upi += row.amount
        else sum.credit += row.amount
      }
      return sum
    },
    { ...EMPTY },
  )

  return (
    <Screen
      title={customer?.name || tr('customersTitle')}
      subtitle={customer?.phone || undefined}
      actions={
        <Button variant="secondary" size="sm" onClick={onBack}>
          {tr('backToCustomers')}
        </Button>
      }
    >
      {loading ? (
        <Card>
          <Skeleton lines={3} />
        </Card>
      ) : !customer ? (
        <EmptyState icon="👥" title={tr('noCustomersTitle')} body={tr('noCustomersBody')} />
      ) : (
        <>
          <Card tone={customer.balance > 0 ? 'danger' : 'brand'}>
            <p className="text-small font-bold text-ink-muted">{tr('balanceLabel')}</p>
            <div className="mt-1 flex items-end justify-between gap-3">
              {customer.balance > 0 ? (
                <AmountText
                  amount={customer.balance}
                  type="credit"
                  size="lg"
                  label={tr('creditLabel')}
                />
              ) : (
                <p className="text-title font-black text-brand-dark">{tr('noDues')}</p>
              )}
              <p className="text-small font-semibold text-ink-muted">
                {tr(rows.length === 1 ? 'entriesOne' : 'entries', { count: rows.length })}
              </p>
            </div>
          </Card>

          {notice && (
            <p role="status" className="text-center text-small font-bold text-brand">
              {notice}
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            {reminderUrl ? (
              <a
                href={reminderUrl}
                target="_blank"
                rel="noreferrer"
                className={buttonClass({ variant: 'primary', block: true })}
              >
                {tr('sendReminder')}
              </a>
            ) : (
              <Button disabled block>
                {tr('sendReminder')}
              </Button>
            )}
            {telHref ? (
              <a href={telHref} className={buttonClass({ variant: 'secondary', block: true })}>
                {tr('callCustomer')}
              </a>
            ) : (
              <Button variant="secondary" disabled block>
                {tr('callCustomer')}
              </Button>
            )}
            <Button
              variant="secondary"
              block
              onClick={() => {
                setAmount('')
                setError('')
                setPaymentOpen(true)
              }}
            >
              {tr('recordPayment')}
            </Button>
            <Button variant="secondary" block onClick={openEdit}>
              {tr('editCustomer')}
            </Button>
          </div>

          {!customer.phone && (
            <p className="text-center text-small font-semibold text-ink-muted">
              {tr('addPhoneForReminder')}
            </p>
          )}

          <div className="flex flex-col gap-2">
            {[
              { key: 'cash', label: 'cashTotal', value: totals.cash, type: 'cash' },
              { key: 'upi', label: 'upiTotal', value: totals.upi, type: 'upi' },
              { key: 'credit', label: 'creditTotal', value: totals.credit, type: 'credit' },
            ].map((item) => (
              <Card key={item.key} className="flex items-center justify-between gap-3 p-3">
                <span className="text-small font-bold text-ink-muted">{tr(item.label)}</span>
                <AmountText amount={item.value} type={item.type} size="sm" showLabel={false} />
              </Card>
            ))}
          </div>

          <section className="flex flex-col gap-3">
            <h2 className="text-lead font-black text-ink">{tr('historyTitle')}</h2>
            {rows.length === 0 ? (
              <EmptyState icon="🧾" title={tr('noHistory')} />
            ) : (
              <ul className="flex flex-col gap-3">
                {rows.map((row) => {
                  const isCredit = row.type === 'credit'
                  return (
                    <li key={row.id}>
                      <Card className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-small font-bold text-ink">
                            {new Date(row.timestamp).toLocaleString(localeFor(lang), {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                          <p className="truncate text-small text-ink-muted">
                            {row.type === 'payment' ? tr('recordPayment') : tr('sale')}
                            {row.items && row.items.length ? ` · ${row.items.join(', ')}` : ''}
                          </p>
                        </div>
                        <AmountText
                          amount={row.amount}
                          type={isCredit ? 'credit' : row.type}
                          size="sm"
                          label={isCredit ? tr('creditLabel') : typeLabel(lang, row.type)}
                          className="shrink-0"
                        />
                      </Card>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </>
      )}

      <Modal
        open={paymentOpen}
        title={tr('recordPayment')}
        closeLabel={tr('close')}
        onClose={closePayment}
      >
        <form onSubmit={handlePayment} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="payment-amount" className="text-small font-bold text-ink">
              {tr('paymentAmountLabel')}
            </label>
            <input
              id="payment-amount"
              type="number"
              inputMode="numeric"
              min="1"
              step="1"
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className={fieldClass}
            />
          </div>
          {error && (
            <p role="alert" className="text-small font-bold text-credit">
              {error}
            </p>
          )}
          <Button type="submit" block disabled={busy}>
            {tr('savePaymentAction')}
          </Button>
        </form>
      </Modal>

      <Modal
        open={editOpen}
        title={tr('editCustomerTitle')}
        closeLabel={tr('close')}
        onClose={closeEdit}
      >
        <form onSubmit={handleEdit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="edit-name" className="text-small font-bold text-ink">
              {tr('customerNameLabel')}
            </label>
            <input
              id="edit-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              autoComplete="off"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="edit-phone" className="text-small font-bold text-ink">
              {tr('customerPhoneLabel')}
            </label>
            <input
              id="edit-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              autoComplete="off"
              className={fieldClass}
            />
          </div>
          {error && (
            <p role="alert" className="text-small font-bold text-credit">
              {error}
            </p>
          )}
          <Button type="submit" block disabled={busy || !name.trim()}>
            {tr('saveCustomer')}
          </Button>
        </form>
      </Modal>
    </Screen>
  )
}
