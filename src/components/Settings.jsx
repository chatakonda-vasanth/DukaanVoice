import { useCallback, useEffect, useRef, useState } from 'react'
import {
  backupFileName,
  backupJson,
  downloadBackup,
  parseBackup,
  restoreBackup,
} from '../lib/backup'
import { cloudConfigured, signInWithGoogle, signOutCloud, watchCloudUser } from '../lib/cloud'
import { currentShopId } from '../lib/db'
import { eraseAllData } from '../lib/erase'
import { savePin } from '../lib/pin'
import { VOICE_RATES, getVoiceRate, setVoiceRate } from '../lib/prefs'
import { aiVoiceConfigured } from '../lib/aiVoice'
import { isStandalone, promptInstall, watchInstallPrompt } from '../lib/pwa'
import { languageOptions, t } from '../lib/translations'
import SetPin from './SetPin'
import { Button, Card, Chip, Modal, Screen } from './ui'

const LABEL_KEYS = { te: 'langTe', hi: 'langHi', en: 'langEn' }
const RATE_LABELS = {
  0.8: 'voiceSlow',
  0.95: 'voiceNormal',
  1.15: 'voiceFast',
}

/**
 * Everything that is not the ledger itself: language, text size, speaking
 * speed, the PIN, backup/restore, privacy and the one destructive action.
 */
export default function Settings({
  lang,
  onPickLanguage,
  largeText,
  onToggleLargeText,
  onLock,
  onReplayTour,
  aiVoice,
  onToggleAiVoice,
}) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])

  const [installEvent, setInstallEvent] = useState(null)
  const [changingPin, setChangingPin] = useState(false)
  const [notice, setNotice] = useState('')
  const [voiceRate, setVoiceRateState] = useState(() => getVoiceRate())

  const [backupBusy, setBackupBusy] = useState(false)
  const [restoreError, setRestoreError] = useState('')
  const [pendingRestore, setPendingRestore] = useState(null)
  const restoreInput = useRef(null)

  const [cloudUser, setCloudUser] = useState(null)
  const [cloudBusy, setCloudBusy] = useState(false)
  const [cloudError, setCloudError] = useState('')

  const [eraseOpen, setEraseOpen] = useState(false)
  const [eraseText, setEraseText] = useState('')
  const [eraseError, setEraseError] = useState('')
  const [erasing, setErasing] = useState(false)

  useEffect(() => watchInstallPrompt(setInstallEvent), [])
  useEffect(() => watchCloudUser(setCloudUser), [])

  const canInstall = Boolean(installEvent) && !isStandalone()

  const install = useCallback(async () => {
    if (!installEvent) return
    const outcome = await promptInstall(installEvent)
    if (outcome !== 'dismissed') setInstallEvent(null)
  }, [installEvent])

  const pickVoiceRate = (rate) => {
    setVoiceRate(rate)
    setVoiceRateState(rate)
  }

  const exportBackup = async () => {
    if (backupBusy) return
    setBackupBusy(true)
    setRestoreError('')
    try {
      const json = await backupJson()
      downloadBackup(backupFileName(), json)
      setNotice(tr('backupDone'))
    } catch {
      setRestoreError(tr('backupInvalid'))
    } finally {
      setBackupBusy(false)
    }
  }

  const pickRestoreFile = async (event) => {
    const file = event.target.files && event.target.files[0]
    event.target.value = ''
    if (!file) return
    setRestoreError('')
    try {
      const data = parseBackup(await file.text())
      setPendingRestore(data)
    } catch {
      setRestoreError(tr('backupInvalid'))
    }
  }

  const confirmRestore = async () => {
    if (!pendingRestore || backupBusy) return
    setBackupBusy(true)
    try {
      await restoreBackup(pendingRestore, currentShopId())
      setPendingRestore(null)
      setNotice(tr('restoreDone'))
      // Reload so every screen reads the restored ledger, and the PIN is
      // asked for again exactly as after any other page load.
      setTimeout(() => window.location.reload(), 800)
    } catch {
      setBackupBusy(false)
      setPendingRestore(null)
      setRestoreError(tr('backupInvalid'))
    }
  }

  const signIn = useCallback(async () => {
    setCloudError('')
    setCloudBusy(true)
    try {
      const user = await signInWithGoogle()
      if (!user) setCloudError(tr('cloudUnavailable'))
    } catch {
      setCloudError(tr('cloudError'))
    } finally {
      setCloudBusy(false)
    }
  }, [tr])

  const confirmErase = useCallback(async () => {
    if (eraseText.trim().toUpperCase() !== 'DELETE') {
      setEraseError(tr('deleteAllWrong'))
      return
    }
    setErasing(true)
    await eraseAllData()
    // Start over: consent, language, an empty ledger.
    window.location.reload()
  }, [eraseText, tr])

  if (changingPin) {
    return (
      <SetPin
        lang={lang}
        titleKey="pinCreateTitle"
        bodyKey="pinCreateBody"
        onCancel={() => setChangingPin(false)}
        onDone={async (pin) => {
          await savePin(pin)
          setChangingPin(false)
          setNotice(tr('pinChanged'))
        }}
      />
    )
  }

  return (
    <Screen title={tr('settingsTitle')} subtitle={tr('settingsSubtitle')}>
      <Card title={tr('language')}>
        <p className="text-small font-semibold text-ink-muted">{tr('languageHint')}</p>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={tr('language')}>
          {languageOptions.map((code) => (
            <Chip
              key={code}
              selected={code === lang}
              onClick={() => onPickLanguage(code)}
              aria-label={tr(LABEL_KEYS[code])}
            >
              {tr(LABEL_KEYS[code])}
            </Chip>
          ))}
        </div>
      </Card>

      <Card title={tr('largeText')}>
        <p className="text-small font-semibold text-ink-muted">{tr('largeTextHint')}</p>
        <Button
          variant={largeText ? 'primary' : 'secondary'}
          block
          aria-pressed={largeText}
          onClick={onToggleLargeText}
          className="mt-3"
        >
          {largeText ? `✓ ${tr('largeTextOn')}` : tr('largeTextOff')}
        </Button>
      </Card>

      <Card title={tr('voiceSpeed')}>
        <div className="flex flex-wrap gap-2" role="group" aria-label={tr('voiceSpeed')}>
          {VOICE_RATES.map((rate) => (
            <Chip
              key={rate}
              selected={rate === voiceRate}
              onClick={() => pickVoiceRate(rate)}
              aria-label={tr(RATE_LABELS[rate])}
            >
              {tr(RATE_LABELS[rate])}
            </Chip>
          ))}
        </div>
      </Card>

      <Card title={tr('aiVoiceTitle')}>
        <p className="text-small font-semibold text-ink-muted">{tr('aiVoiceBody')}</p>
        {aiVoiceConfigured() ? (
          <Button
            variant={aiVoice ? 'primary' : 'secondary'}
            block
            aria-pressed={aiVoice}
            className="mt-3"
            onClick={onToggleAiVoice}
          >
            {aiVoice ? `✓ ${tr('aiVoiceOn')}` : tr('aiVoiceOff')}
          </Button>
        ) : (
          <p className="mt-3 text-small font-semibold text-ink-muted">{tr('aiVoiceUnavailable')}</p>
        )}
      </Card>

      <Card title={tr('pinTitle')}>
        <p className="text-small font-semibold text-ink-muted">{tr('autoLockNote')}</p>
        {notice && (
          <p role="status" className="mt-2 text-small font-bold text-brand">
            {notice}
          </p>
        )}
        <div className="mt-3 flex flex-col gap-3">
          <Button block onClick={onLock}>
            {tr('pinLockNow')}
          </Button>
          <Button variant="secondary" block onClick={() => setChangingPin(true)}>
            {tr('changePin')}
          </Button>
        </div>
      </Card>

      <Card title={tr('backupTitle')}>
        <p className="text-small font-semibold text-ink-muted">{tr('backupBody')}</p>
        <div className="mt-3 flex flex-col gap-3">
          <Button block disabled={backupBusy} onClick={exportBackup}>
            ⬇ {tr('backupExport')}
          </Button>
          <Button
            variant="secondary"
            block
            disabled={backupBusy}
            onClick={() => restoreInput.current?.click()}
          >
            ⬆ {tr('backupRestore')}
          </Button>
          <input
            ref={restoreInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={pickRestoreFile}
          />
          {restoreError && (
            <p role="alert" className="text-small font-bold text-credit">
              {restoreError}
            </p>
          )}
        </div>
      </Card>

      <Card title={tr('privacyTitle')}>
        <p className="text-small font-semibold leading-snug text-ink">{tr('privacyBody')}</p>
      </Card>

      <Card>
        <Button variant="secondary" block onClick={onReplayTour}>
          {tr('replayTour')}
        </Button>
      </Card>

      <Card title={tr('cloudTitle')}>
        <div className="mb-2 flex items-center gap-2">
          <span className="rounded-chip bg-brand-soft px-3 py-1 text-micro font-black uppercase tracking-wide text-brand-dark">
            {tr('cloudOptional')}
          </span>
        </div>
        <p className="text-small font-semibold text-ink-muted">{tr('cloudBody')}</p>

        {cloudConfigured() ? (
          <div className="mt-3 flex flex-col gap-3">
            {cloudUser ? (
              <>
                <p className="text-small font-bold text-brand-dark">
                  {tr('cloudSignedIn', { email: cloudUser.email || '' })}
                </p>
                <Button
                  variant="secondary"
                  block
                  onClick={async () => {
                    await signOutCloud()
                    setCloudUser(null)
                  }}
                >
                  {tr('cloudSignOut')}
                </Button>
              </>
            ) : (
              <Button block disabled={cloudBusy} onClick={signIn}>
                {tr('cloudSignIn')}
              </Button>
            )}
            {cloudError && (
              <p role="alert" className="text-small font-bold text-credit">
                {cloudError}
              </p>
            )}
          </div>
        ) : (
          <p className="mt-3 text-small font-semibold text-ink-muted">{tr('cloudUnavailable')}</p>
        )}
      </Card>

      {canInstall && (
        <Card>
          <Button block variant="secondary" onClick={install}>
            ⬇ {tr('installApp')}
          </Button>
          <p className="mt-2 text-center text-small font-semibold text-ink-muted">
            {tr('installHint')}
          </p>
        </Card>
      )}

      <Card tone="danger" title={tr('dangerTitle')}>
        <p className="text-small font-semibold text-ink">{tr('dangerBody')}</p>
        <Button
          variant="danger"
          block
          className="mt-3"
          onClick={() => {
            setEraseOpen(true)
            setEraseText('')
            setEraseError('')
          }}
        >
          🗑 {tr('deleteAll')}
        </Button>
      </Card>

      <Modal
        open={Boolean(pendingRestore)}
        title={tr('backupRestoreTitle')}
        closeLabel={tr('close')}
        onClose={() => setPendingRestore(null)}
      >
        <p className="text-small font-semibold leading-snug text-ink">
          {tr('backupRestoreWarning')}
        </p>
        {pendingRestore && (
          <p className="text-small font-bold text-ink">
            {tr('backupFound', {
              customers: pendingRestore.customers.length,
              entries: pendingRestore.transactions.length,
            })}
          </p>
        )}
        <Button block disabled={backupBusy} onClick={confirmRestore}>
          {tr('backupRestoreConfirm')}
        </Button>
        <Button variant="secondary" block onClick={() => setPendingRestore(null)}>
          {tr('deleteAllCancel')}
        </Button>
      </Modal>

      <Modal
        open={eraseOpen}
        tone="danger"
        title={tr('deleteAllTitle')}
        closeLabel={tr('close')}
        onClose={() => setEraseOpen(false)}
      >
        <p className="text-small font-semibold leading-snug text-ink">{tr('deleteAllBody')}</p>
        <label htmlFor="erase-confirm" className="text-small font-bold text-ink">
          {tr('deleteAllTypeLabel')}
        </label>
        <input
          id="erase-confirm"
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck="false"
          value={eraseText}
          onChange={(event) => {
            setEraseText(event.target.value)
            setEraseError('')
          }}
          placeholder={tr('deleteAllPlaceholder')}
          className="min-h-14 w-full rounded-field border-2 border-credit bg-surface px-4 py-3 text-lead font-black tracking-widest text-ink"
        />
        {eraseError && (
          <p role="alert" className="text-small font-bold text-credit">
            {eraseError}
          </p>
        )}
        <Button variant="danger" block disabled={erasing} onClick={confirmErase}>
          {tr('deleteAllConfirm')}
        </Button>
        <Button variant="secondary" block onClick={() => setEraseOpen(false)}>
          {tr('deleteAllCancel')}
        </Button>
      </Modal>
    </Screen>
  )
}
