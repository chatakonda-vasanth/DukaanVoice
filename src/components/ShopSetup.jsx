import { useCallback, useState } from 'react'
import { t } from '../lib/translations'
import { Button, Card, Chip, Screen } from './ui'

const TYPES = [
  { id: 'kirana', labelKey: 'shopTypeKirana' },
  { id: 'tailor', labelKey: 'shopTypeTailor' },
  { id: 'tea', labelKey: 'shopTypeTea' },
  { id: 'medical', labelKey: 'shopTypeMedical' },
  { id: 'other', labelKey: 'shopTypeOther' },
]

/**
 * Step 3 of onboarding. Two short fields, five shop-type chips and an optional
 * phone: everything else the app uses it learns from the voice.
 */
export default function ShopSetup({ lang, onDone }) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])
  const [name, setName] = useState('')
  const [owner, setOwner] = useState('')
  const [type, setType] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')

  const submit = () => {
    if (!name.trim()) {
      setError(tr('shopNameRequired'))
      return
    }
    if (!owner.trim()) {
      setError(tr('ownerNameRequired'))
      return
    }
    if (!type) {
      setError(tr('shopTypeRequired'))
      return
    }
    setError('')
    onDone({
      name: name.trim(),
      owner: owner.trim(),
      type,
      phone: phone.trim(),
    })
  }

  return (
    <Screen title={tr('createShopTitle')} subtitle={tr('createShopSubtitle')}>
      <Card>
        <label htmlFor="shop-name" className="text-small font-bold text-ink">
          {tr('shopNameLabel')}
        </label>
        <input
          id="shop-name"
          type="text"
          autoComplete="organization"
          autoCapitalize="words"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={tr('shopNamePlaceholder')}
          className="mt-2 min-h-14 w-full rounded-field border-2 border-line bg-cream px-4 py-3 text-body font-bold text-ink placeholder:text-ink-muted/70"
        />

        <label htmlFor="owner-name" className="mt-5 block text-small font-bold text-ink">
          {tr('ownerNameLabel')}
        </label>
        <input
          id="owner-name"
          type="text"
          autoComplete="name"
          autoCapitalize="words"
          value={owner}
          onChange={(event) => setOwner(event.target.value)}
          placeholder={tr('ownerNamePlaceholder')}
          className="mt-2 min-h-14 w-full rounded-field border-2 border-line bg-cream px-4 py-3 text-body font-bold text-ink placeholder:text-ink-muted/70"
        />
      </Card>

      <Card title={tr('shopTypeLabel')}>
        <div className="flex flex-wrap gap-2" role="group" aria-label={tr('shopTypeLabel')}>
          {TYPES.map((option) => (
            <Chip key={option.id} selected={type === option.id} onClick={() => setType(option.id)}>
              {tr(option.labelKey)}
            </Chip>
          ))}
        </div>
      </Card>

      <Card>
        <label htmlFor="shop-phone" className="text-small font-bold text-ink">
          {tr('phoneOptionalLabel')}
        </label>
        <input
          id="shop-phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          maxLength={10}
          value={phone}
          onChange={(event) => setPhone(event.target.value.replace(/\D/g, ''))}
          placeholder={tr('phonePlaceholder')}
          className="mt-2 min-h-14 w-full rounded-field border-2 border-line bg-cream px-4 py-3 text-body font-bold tabular-nums text-ink placeholder:text-ink-muted/70"
        />
      </Card>

      {error && (
        <p role="alert" className="text-small font-bold text-credit">
          {error}
        </p>
      )}

      <Button block size="lg" onClick={submit}>
        {tr('continueAction')}
      </Button>
    </Screen>
  )
}
