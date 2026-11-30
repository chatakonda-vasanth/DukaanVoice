import { useCallback, useEffect, useState } from 'react'
import BottomNav from './components/BottomNav'
import Consent from './components/Consent'
import CustomerDetail from './components/CustomerDetail'
import Customers from './components/Customers'
import DailySummary from './components/DailySummary'
import Home from './components/Home'
import LanguageChoice from './components/LanguageChoice'
import Lock from './components/Lock'
import RecoveryCode from './components/RecoveryCode'
import SetPin from './components/SetPin'
import Settings from './components/Settings'
import ShopSetup from './components/ShopSetup'
import Splash from './components/Splash'
import Tour from './components/Tour'
import {
  adoptLegacyRows,
  getStoredLanguage,
  getShop,
  hasConsent,
  saveShop,
  seedIfEmpty,
  setConsent,
  setStoredLanguage,
} from './lib/db'
import { applyLargeText, getAiVoice, getLargeText, hasSeenTour, setAiVoice } from './lib/prefs'
import {
  createPinRecord,
  generateRecoveryCode,
  lockNow,
  markUnlocked,
  savePinRecord,
  saveRecoveryCode,
} from './lib/pin'
import { stopSpeaking } from './lib/speech'
import { t } from './lib/translations'

/** Two minutes in the background locks the shop. */
const AUTO_LOCK_MS = 2 * 60_000

function newShopId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `shop-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export default function App() {
  const [shop, setShop] = useState(() => getShop())
  const [lang, setLang] = useState(() => getStoredLanguage())
  const [consented, setConsented] = useState(() => hasConsent())
  // Returning shops go straight to the lock screen; a fresh install sees the
  // splash once, then language, consent, shop, PIN and recovery code.
  const [splashDone, setSplashDone] = useState(() => Boolean(getShop()))
  const [pendingShop, setPendingShop] = useState(null)
  const [pendingPin, setPendingPin] = useState(null)
  const [recoveryCode, setRecoveryCode] = useState(null)
  const [finishing, setFinishing] = useState(false)
  const [setupError, setSetupError] = useState('')
  // Every page load starts locked: the unlock lasts for this page only, which
  // is what makes a reload (or a reopened PWA) ask for the PIN again.
  const [locked, setLocked] = useState(() => Boolean(getShop()))
  const [largeText, setLargeText] = useState(() => getLargeText())
  const [aiVoice, setAiVoiceState] = useState(() => getAiVoice())
  const [tab, setTab] = useState('home')
  // null = the customers list; {id} = one customer; {id: null} = add form.
  const [customerView, setCustomerView] = useState(null)
  const [customersVersion, setCustomersVersion] = useState(0)
  const [tourOpen, setTourOpen] = useState(false)

  useEffect(() => {
    applyLargeText(largeText)
  }, [largeText])

  // Returning shops keep the five regulars; a brand-new ledger gets them once.
  useEffect(() => {
    if (shop) seedIfEmpty(shop.id).catch(() => {})
  }, [shop])

  const lock = useCallback(() => {
    stopSpeaking()
    lockNow()
    setLocked(true)
    setTab('home')
  }, [])

  // Auto-lock after two minutes in the background. The timestamp lives in
  // sessionStorage, so a reload while hidden still locks on return.
  useEffect(() => {
    if (!shop) return undefined
    const onVisibility = () => {
      try {
        if (document.visibilityState === 'hidden') {
          sessionStorage.setItem('dukaan.hiddenAt', String(Date.now()))
          return
        }
        const hiddenAt = Number(sessionStorage.getItem('dukaan.hiddenAt') || 0)
        sessionStorage.removeItem('dukaan.hiddenAt')
        if (hiddenAt && Date.now() - hiddenAt >= AUTO_LOCK_MS) lock()
      } catch {
        // Private mode: auto-lock still works while the tab stays open.
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [shop, lock])

  const pickLanguage = useCallback((code) => {
    setStoredLanguage(code)
    setLang(code)
  }, [])

  const finishSetup = useCallback(async () => {
    if (!pendingShop || !pendingPin || !recoveryCode || finishing) return
    setFinishing(true)
    setSetupError('')
    try {
      const created = {
        id: newShopId(),
        name: pendingShop.name,
        owner: pendingShop.owner,
        type: pendingShop.type,
        phone: pendingShop.phone || '',
        createdAt: Date.now(),
      }
      // Hash + store both secrets, then give the old ledger to this shop.
      savePinRecord(pendingPin)
      await saveRecoveryCode(recoveryCode)
      await adoptLegacyRows(created.id)
      await seedIfEmpty(created.id)
      saveShop(created)
      markUnlocked()
      setShop(created)
      setLocked(false)
      // Drop the plain code and PIN record from memory.
      setRecoveryCode(null)
      setPendingPin(null)
      setPendingShop(null)
      // First-ever visit: three spoken steps before the first sale.
      if (!hasSeenTour()) setTourOpen(true)
    } catch {
      setSetupError(t(lang || 'en', 'setupError'))
    } finally {
      setFinishing(false)
    }
  }, [finishing, lang, pendingPin, pendingShop, recoveryCode])

  /* ---------------- first launch ---------------- */
  if (!shop) {
    if (!splashDone) {
      return <Splash lang={lang || 'en'} onDone={() => setSplashDone(true)} />
    }
    if (!lang) {
      return <LanguageChoice lang="en" onPick={pickLanguage} />
    }
    if (!consented) {
      return (
        <Consent
          lang={lang}
          onAccept={() => {
            setConsent()
            setConsented(true)
          }}
        />
      )
    }
    if (!pendingShop) {
      return <ShopSetup lang={lang} onDone={setPendingShop} />
    }
    if (!pendingPin || !recoveryCode) {
      return (
        <SetPin
          lang={lang}
          onDone={async (pin) => {
            // Hash immediately; the plain PIN is never kept in state.
            setPendingPin(await createPinRecord(pin))
            setRecoveryCode(generateRecoveryCode())
          }}
        />
      )
    }
    return (
      <RecoveryCode
        lang={lang}
        code={recoveryCode}
        saving={finishing}
        error={setupError}
        onDone={finishSetup}
      />
    )
  }

  /* ---------------- returning ---------------- */
  if (locked) {
    return <Lock lang={lang} shop={shop} onUnlocked={() => setLocked(false)} />
  }

  if (tourOpen) {
    return <Tour lang={lang} onDone={() => setTourOpen(false)} />
  }

  const openCustomer = (id) => {
    setCustomerView({ id })
    setTab('customers')
  }

  return (
    <div className="min-h-dvh">
      {tab === 'home' && <Home lang={lang} aiVoice={aiVoice} onOpenCustomer={openCustomer} />}
      {tab === 'customers' &&
        (customerView ? (
          <CustomerDetail
            key={customerView.id || 'new'}
            lang={lang}
            customerId={customerView.id}
            onBack={() => setCustomerView(null)}
            onSaved={(id) => {
              setCustomersVersion((value) => value + 1)
              setCustomerView({ id })
            }}
            onChanged={() => setCustomersVersion((value) => value + 1)}
          />
        ) : (
          <Customers
            lang={lang}
            version={customersVersion}
            onSelect={(id) => setCustomerView({ id })}
            onAdd={() => setCustomerView({ id: null })}
          />
        ))}
      {tab === 'summary' && <DailySummary lang={lang} />}
      {tab === 'settings' && (
        <Settings
          lang={lang}
          onPickLanguage={(code) => {
            setStoredLanguage(code)
            setLang(code)
          }}
          largeText={largeText}
          onToggleLargeText={() => setLargeText((value) => !value)}
          onLock={lock}
          onReplayTour={() => setTourOpen(true)}
          aiVoice={aiVoice}
          onToggleAiVoice={() => {
            const next = !aiVoice
            setAiVoice(next)
            setAiVoiceState(next)
          }}
        />
      )}
      <BottomNav
        lang={lang}
        active={tab}
        onChange={(next) => {
          setCustomerView(null)
          setTab(next)
        }}
      />
    </div>
  )
}
