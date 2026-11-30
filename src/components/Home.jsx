import { useCallback, useEffect, useRef, useState } from 'react'
import {
  addCustomer,
  deleteLastTransaction,
  getAliases,
  getCustomers,
  getOpenBill,
  getProduct,
  getProducts,
  getRecentTransactions,
  getShop,
  getTodayTotals,
  getTopDues,
  restoreTransaction,
  saveLearnedAlias,
  saveOpenBill,
  savePayment,
  saveProduct,
  saveSale,
} from '../lib/db'
import { buildBillText, createBill } from '../lib/bill'
import { groupAliasesByCustomer, learnAlias } from '../lib/aliases'
import { createInitialState, expectsAnswer, step } from '../lib/conversation'
import { hapticError, hapticSave } from '../lib/haptics'
import { llmConfigured, parseWithLlm } from '../lib/llm'
import {
  aiVoiceConfigured,
  createAiFallback,
  relayUrl,
  validProposal,
  validToolRequest,
} from '../lib/aiVoice'
import { createPcmPlayer, startPcmCapture } from '../lib/audioPcm'
import { proposalToEvent, runReadTool } from '../lib/proposal'
import { VoiceSession } from '../lib/voiceSession'
import { buildReminderMessage, buildWhatsAppUrl } from '../lib/reminder'
import {
  beep,
  isLowConfidence,
  listenOnce,
  speak,
  speechSupported,
  stopSpeaking,
  synthSupported,
  voiceMissingFor,
} from '../lib/speech'
import { isTooNoisy, startVolumeMeter } from '../lib/volume'
import { scheduleSync, syncConfigured } from '../lib/sync'
import { languageOptions, localeFor, t, typeLabel } from '../lib/translations'
import BillPanel from './BillPanel'
import MicHelp from './MicHelp'
import TextEntry from './TextEntry'
import VolumeMeter from './VolumeMeter'
import {
  AmountText,
  BigMicButton,
  Button,
  Card,
  Chip,
  EmptyState,
  Modal,
  Screen,
  Toast,
} from './ui'

const EMPTY_TOTALS = { total: 0, cash: 0, upi: 0, credit: 0, count: 0 }
const LANGS = languageOptions
const BADGE_KEYS = { te: 'langTe', hi: 'langHi', en: 'langEn' }
const UNDO_MS = 10000

const timeLabel = (timestamp, lang) => {
  try {
    return new Date(timestamp).toLocaleTimeString(localeFor(lang), {
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

/** A saved transaction that came from a bill carries rich item lines. */
const isBillEntry = (entry) =>
  Array.isArray(entry?.items) &&
  entry.items.some((item) => item && typeof item === 'object' && 'lineTotal' in item)

/**
 * Shape a saved transaction like a bill so the same panel (and share text)
 * can show it. The stored transaction already has subtotal and discount; the
 * line totals are the source of truth for the rows on screen.
 */
const billFromTransaction = (entry) => {
  const items = (entry?.items || []).filter((item) => item && typeof item === 'object')
  const subtotal =
    Number(entry?.subtotal) > 0
      ? Number(entry.subtotal)
      : items.reduce((sum, item) => sum + (Number(item.lineTotal) || 0), 0)
  const stored = Number(entry?.discount)
  const discount = stored > 0 ? stored : Math.max(0, subtotal - (Number(entry?.amount) || 0))
  return {
    items,
    discount: { kind: 'rupees', value: discount },
    customerName: entry?.customerName || '',
    customerId: entry?.customerId || null,
  }
}

/** Effects an AI proposal may run: a draft bill, never a saved sale. */
const SAFE_AI_EFFECTS = new Set(['remind', 'bill_save', 'price_save'])

export default function Home({ lang, onOpenCustomer, aiVoice = false }) {
  const tr = useCallback((key, vars) => t(lang, key, vars), [lang])

  const [customers, setCustomers] = useState([])
  const [recent, setRecent] = useState([])
  // The open bill (a draft, persisted in Dexie, never a balance change).
  const [bill, setBill] = useState(null)
  const [savedBill, setSavedBill] = useState(null)
  const [today, setToday] = useState(EMPTY_TOTALS)
  const [machine, setMachine] = useState(createInitialState)
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  // Live words while the shopkeeper is still speaking (interim results).
  const [interim, setInterim] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [showTyping, setShowTyping] = useState(false)
  const [typing, setTyping] = useState('')
  const [editFields, setEditFields] = useState({ amount: '', type: 'credit', customerId: '' })
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)

  // Optional Gemini Live layer: off unless the relay URL is set AND the
  // shopkeeper turned it on in Settings. `aiNotice` is the fallback banner.
  const [aiNotice, setAiNotice] = useState('')
  const [aiLatency, setAiLatency] = useState(null)

  // Live microphone level + the "too noisy" warning.
  const [level, setLevel] = useState(0)
  const [noisy, setNoisy] = useState(false)

  // Microphone blocked by the browser: show the help screen instead.
  const [micHelp, setMicHelp] = useState(false)

  // 10-second undo for a deleted entry.
  const [undo, setUndo] = useState(null)
  const [undoLeft, setUndoLeft] = useState(0)

  // wa.me reminder prepared in the machine.
  const [reminder, setReminder] = useState(null)
  const [reminderLang, setReminderLang] = useState(lang)

  const [voiceMissing, setVoiceMissing] = useState(false)

  // The state machine is the source of truth; the ref keeps event handlers
  // from re-reading stale React state during a rapid voice exchange.
  const machineRef = useRef(machine)
  const customersRef = useRef([])
  const totalsRef = useRef(EMPTY_TOTALS)
  const aliasesRef = useRef({})
  const productsRef = useRef([])
  const billRef = useRef(null)
  const listenBusyRef = useRef(false)
  const sendRef = useRef(null)
  const meterRef = useRef(null)
  const levelsRef = useRef([])
  const frameRef = useRef(0)
  const aiRef = useRef({
    enabled: false,
    session: null,
    player: null,
    fallback: createAiFallback(),
  })
  const proposalRef = useRef(null)
  const toolRef = useRef(null)
  const listenNowRef = useRef(null)

  const supported = speechSupported()
  const voiceUnavailable = !supported || !online

  const refresh = useCallback(async () => {
    const [list, latest, totals, aliasRows, productRows] = await Promise.all([
      getCustomers(),
      getRecentTransactions(3),
      getTodayTotals(),
      getAliases(),
      getProducts(),
    ])
    customersRef.current = list
    totalsRef.current = totals
    aliasesRef.current = groupAliasesByCustomer(aliasRows)
    productsRef.current = productRows
    setCustomers(list)
    setRecent(latest)
    setToday(totals)
    return list
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  // A draft bill survives a reload (or a locked screen). Nothing about
  // restoring it touches a balance.
  useEffect(() => {
    let alive = true
    getOpenBill()
      .then((row) => {
        if (alive && row) {
          billRef.current = row
          setBill(row)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  // Optional Supabase sync: pull unseen rows and push the ledger, in the
  // background. Silent when it is not configured or the network is down.
  useEffect(() => {
    if (syncConfigured()) scheduleSync()
  }, [])

  useEffect(() => {
    if (voiceUnavailable) setShowTyping(true)
  }, [voiceUnavailable])

  useEffect(() => {
    const goOnline = () => setOnline(true)
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])

  // Does this phone actually have a Telugu/Hindi voice installed? If not, we
  // never fail silently: the read-back is shown as very large text instead.
  useEffect(() => {
    const check = () => setVoiceMissing(voiceMissingFor(lang))
    check()
    if (!synthSupported()) return undefined
    window.speechSynthesis.addEventListener('voiceschanged', check)
    return () => window.speechSynthesis.removeEventListener('voiceschanged', check)
  }, [lang])

  // Countdown for the undo bar; the deletion is already done, undo puts it back.
  useEffect(() => {
    if (!undo) return undefined
    setUndoLeft(Math.max(0, Math.ceil((undo.expiresAt - Date.now()) / 1000)))
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((undo.expiresAt - Date.now()) / 1000))
      setUndoLeft(left)
      if (left <= 0) setUndo(null)
    }, 500)
    return () => clearInterval(timer)
  }, [undo])

  const stopMeter = useCallback(() => {
    if (meterRef.current) {
      try {
        meterRef.current.stop()
      } catch {
        // already stopped
      }
      meterRef.current = null
    }
    levelsRef.current = []
    setLevel(0)
    setNoisy(false)
  }, [])

  useEffect(() => stopMeter, [stopMeter])

  /** Sample the meter a few times a second, not 60 times: fewer renders. */
  const handleLevel = useCallback((next) => {
    frameRef.current += 1
    const levels = [...levelsRef.current, next].slice(-10)
    levelsRef.current = levels
    setNoisy(isTooNoisy(levels))
    if (frameRef.current % 4 === 0) setLevel(next)
  }, [])

  const say = useCallback((text) => speak(text, lang), [lang])

  /** Turn a machine message ({key, vars}) into a translated sentence. */
  const renderMessage = useCallback(
    (entry) => {
      const vars = { ...(entry.vars || {}) }
      if (vars.type) vars.type = typeLabel(lang, vars.type)
      return t(lang, entry.key, vars)
    },
    [lang],
  )

  /** Everything the conversation needs about this shop, from refs. */
  const conversationContext = useCallback(
    () => ({
      customers: customersRef.current,
      totals: totalsRef.current,
      aliases: aliasesRef.current,
      // The bill in an ask-bill-price state wins; otherwise the open draft.
      bill: machineRef.current?.bill || billRef.current,
      priceOf: (name) => getProduct(name, productsRef.current),
    }),
    [],
  )

  /** Apply the side effects the machine asked for, then reload the ledger. */
  const runEffects = useCallback(
    async (effects) => {
      // Learn this shop's pronunciation of a name: the transcript that was
      // finally confirmed for this customer becomes an alias next time.
      const rememberAlias = async (draft, customerName) => {
        if (!draft.customerId || !draft.rawTranscript) return
        const alias = learnAlias({
          transcript: draft.rawTranscript,
          customer: { id: draft.customerId, name: customerName },
          customers: customersRef.current,
        })
        if (alias) await saveLearnedAlias({ customerId: draft.customerId, alias })
      }

      let openCustomerId = null

      for (const effect of effects) {
        if (effect.type === 'bill_save' && effect.bill) {
          // The draft only: no customer balance changes until confirmation.
          const row = await saveOpenBill(effect.bill)
          const next = row || effect.bill
          billRef.current = next
          setBill(next)
        } else if (effect.type === 'price_save') {
          // "sugar is 40 a kilo" becomes this shop's default for sugar.
          await saveProduct({
            name: effect.name,
            unit: effect.unit,
            unitPrice: effect.unitPrice,
          })
        } else if (effect.type === 'save_sale' && effect.draft) {
          const draft = effect.draft
          let customerId = draft.customerId
          if (!customerId && draft.newCustomer && draft.customerName) {
            const created = await addCustomer({ name: draft.customerName })
            customerId = created.id
          }
          const { customer } = await saveSale({
            customerId,
            items: draft.items,
            amount: draft.amount,
            type: draft.type,
            rawTranscript: draft.rawTranscript,
            // A bill writes its line items and totals with the sale, and the
            // draft is deleted in the same Dexie transaction.
            subtotal: draft.subtotal ?? null,
            discount: draft.discount ?? 0,
            billId: draft.billId || null,
          })
          if (draft.billId) {
            billRef.current = null
            setBill(null)
          }
          const spoken =
            draft.type === 'credit'
              ? tr('savedCredit', { name: customer.name, amount: customer.balance })
              : tr('savedPaid', {
                  name: customer.name,
                  amount: draft.amount,
                  type: typeLabel(lang, draft.type),
                })
          setMessage(spoken)
          hapticSave()
          await rememberAlias(draft, customer.name)
          await say(spoken)
        } else if (effect.type === 'save_payment' && effect.draft) {
          const draft = effect.draft
          const { customer } = await savePayment({
            customerId: draft.customerId,
            amount: draft.amount,
            rawTranscript: draft.rawTranscript,
          })
          const spoken = tr('paymentSaved', {
            name: customer.name,
            amount: draft.amount,
            balance: customer.balance,
          })
          setMessage(spoken)
          hapticSave()
          await rememberAlias(draft, customer.name)
          await say(spoken)
        } else if (effect.type === 'delete_last') {
          const removed = await deleteLastTransaction()
          const spoken = removed ? tr('deletedLast') : tr('nothingToDelete')
          setMessage(spoken)
          if (removed) setUndo({ ...removed, expiresAt: Date.now() + UNDO_MS })
          await say(spoken)
        } else if (effect.type === 'remind' && effect.draft) {
          setReminder(effect.draft)
          setReminderLang(lang)
        } else if (effect.type === 'open_customer' && effect.draft) {
          // "Ramesh ka account dikhao": leave Home for his detail screen.
          openCustomerId = effect.draft.customerId
        } else if (effect.type === 'open_typing') {
          // Two unclear turns: stop asking for the mic, open the text box.
          setShowTyping(true)
        }
      }
      // Navigating away unmounts Home; skip the refresh in that case.
      if (openCustomerId) {
        onOpenCustomer?.(openCustomerId)
        return
      }
      await refresh()
    },
    [lang, onOpenCustomer, refresh, say, tr],
  )

  /* ------------------------------------------------------------------ */
  /* Optional AI voice: relay session, proposals and read-only tools.    */
  /* ------------------------------------------------------------------ */

  const aiUsable = useCallback(
    () => aiRef.current.enabled && online && !aiRef.current.fallback.disabled,
    [online],
  )

  /** Silence the AI reply immediately (barge-in, tap or fallback). */
  const stopAiAudio = useCallback(() => {
    try {
      aiRef.current.player?.stop()
    } catch {
      // already stopped
    }
  }, [])

  /** Two failures in a row (or a closed relay) drops us to on-phone voice. */
  const aiFailed = useCallback(() => {
    const ai = aiRef.current
    try {
      ai.session?.close()
    } catch {
      // already closed
    }
    ai.session = null
    stopAiAudio()
    setAiLatency(null)
    if (ai.fallback.failure()) setAiNotice(tr('aiBanner'))
  }, [stopAiAudio, tr])

  /**
   * Apply a proposal through the existing machine. This only ever reaches the
   * read-back: `step` emits a save effect after the spoken yes, and the UI
   * runs that — the AI never touches IndexedDB.
   */
  const handleAiProposal = useCallback(
    (proposal) => {
      if (machineRef.current.name !== 'idle') return
      const event = proposalToEvent(proposal, customersRef.current)
      if (!event) return
      const ctx = conversationContext()
      const result = step(machineRef.current, event, ctx)
      // A reminder writes nothing and still needs a tap in WhatsApp. Bill
      // tools may change the draft (and a newly spoken price) because that is
      // still not a sale; every ledger write waits for a spoken confirmation.
      const safeEffects = result.effects.filter((effect) => SAFE_AI_EFFECTS.has(effect.type))
      const nextBill = result.bill || result.state?.bill
      if (nextBill) {
        billRef.current = nextBill
        setBill(nextBill)
      }
      const next = safeEffects.length === result.effects.length ? result.state : machineRef.current
      machineRef.current = next
      setMachine(next)
      if (result.messages.length) {
        const spoken = result.messages.map((entry) => renderMessage(entry)).join(' ')
        setMessage(spoken)
        say(spoken)
      }
      if (safeEffects.length) runEffects(safeEffects)
    },
    [conversationContext, renderMessage, runEffects, say],
  )

  /** Read-only tools run here, from Dexie, and the answer goes back to Gemini. */
  const handleAiToolRequest = useCallback(async ({ id, name, args }) => {
    let result
    try {
      result = await runReadTool(name, args, {
        loadCustomers: getCustomers,
        loadTotals: getTodayTotals,
        loadTopDues: () => getTopDues(3),
      })
    } catch {
      result = { error: 'lookup_failed' }
    }
    aiRef.current.session?.sendToolResult(id, !result.error, result)
  }, [])

  useEffect(() => {
    proposalRef.current = handleAiProposal
  }, [handleAiProposal])

  useEffect(() => {
    toolRef.current = handleAiToolRequest
  }, [handleAiToolRequest])

  useEffect(() => {
    aiRef.current.enabled = Boolean(aiVoice) && aiVoiceConfigured()
    if (!aiRef.current.enabled) {
      try {
        aiRef.current.session?.close()
      } catch {
        // already closed
      }
      aiRef.current.session = null
      stopAiAudio()
      setAiLatency(null)
    }
  }, [aiVoice, stopAiAudio])

  /** Open the relay session (and the player) the first time it is needed. */
  const ensureAi = useCallback(async () => {
    const ai = aiRef.current
    if (!aiUsable()) return null
    if (!ai.player) ai.player = createPcmPlayer()
    const ready = await ai.player.ready()
    if (!ready) return null
    if (ai.session && ai.session.ready) return ai.session

    const session = new VoiceSession({
      url: relayUrl(),
      lang,
      onAudio: (data) => ai.player?.push(data),
      onInterrupt: () => ai.player?.stop(),
      onLatency: (ms) => setAiLatency(ms),
      onProposal: (message) => {
        const proposal = validProposal(message)
        if (!proposal) {
          aiFailed()
          return
        }
        proposalRef.current?.(proposal)
      },
      onToolRequest: (message) => {
        const request = validToolRequest(message)
        if (request) toolRef.current?.(request)
      },
      onError: () => aiFailed(),
    })
    ai.session = session
    try {
      await session.connect()
      return session
    } catch {
      ai.session = null
      aiFailed()
      return null
    }
  }, [aiFailed, aiUsable, lang])

  /**
   * Send one utterance the rules could not read. `audio` is the buffered
   * 16 kHz PCM from the same turn, so Gemini hears the shopkeeper's own voice
   * and its reply is ready to measure and play.
   */
  const askAi = useCallback(
    async (text, audio, speechEndedAt) => {
      const session = await ensureAi()
      if (!session) return false
      try {
        session.markSpeechEnd(speechEndedAt || Date.now())
        if (audio) session.sendAudio(audio)
        if (text) session.sendText(text)
        // When the reply finishes, listen for "haan" through the existing flow.
        if (aiRef.current.player) {
          aiRef.current.player.onIdle = () => {
            if (expectsAnswer(machineRef.current.name)) listenNowRef.current?.()
          }
        }
        setMessage(tr('aiThinking'))
        return true
      } catch {
        aiFailed()
        return false
      }
    },
    [aiFailed, ensureAi, tr],
  )

  /** Listen once, with a live level meter, and feed the transcript to the machine. */
  const listenNow = useCallback(async () => {
    if (!supported || !online || listenBusyRef.current) return
    listenBusyRef.current = true
    setListening(true)
    setHeard('')
    setInterim('')
    setError('')
    levelsRef.current = []
    setLevel(0)
    setNoisy(false)
    beep()

    // Buffer the same utterance as 16 kHz PCM; it is only sent to the relay
    // when the rule parser fails or is unsure, so simple commands stay local.
    const wantAi = aiUsable()
    let capture = null

    try {
      // Meter first: the permission prompt then happens outside recognition.
      meterRef.current = await startVolumeMeter({ onLevel: handleLevel })
      if (wantAi) capture = await startPcmCapture()
      const { text, confidence } = await listenOnce({
        lang,
        silenceMs: 8000,
        onPartial: setInterim,
      })
      const speechEndedAt = Date.now()
      const audio = capture ? await capture.stop() : ''
      capture = null
      stopMeter()
      listenBusyRef.current = false
      setListening(false)
      setInterim('')

      const trimmed = text.trim()
      const weak = !trimmed || isLowConfidence(confidence)
      if (weak && wantAi) {
        const started = await askAi(trimmed, audio, speechEndedAt)
        if (started) return
      }
      if (weak) {
        hapticError()
        await sendRef.current?.({ type: 'unclear', text: trimmed }, {})
        // Retry listening once; the second unclear turn opens the text box.
        if (machineRef.current.failures === 1) {
          setTimeout(() => {
            listenNow()
          }, 250)
        }
        return
      }
      await sendRef.current?.(
        { type: 'utterance', text: trimmed },
        { autoListen: true, audio, speechEndedAt },
      )
    } catch (err) {
      if (capture) await capture.stop()
      stopMeter()
      listenBusyRef.current = false
      setListening(false)
      hapticError()
      const code = err && err.message ? err.message : 'unknown'
      if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'unsupported') {
        setMicHelp(true)
        setShowTyping(true)
      } else {
        await sendRef.current?.({ type: 'unclear' }, {})
      }
    }
  }, [aiUsable, askAi, handleLevel, lang, online, stopMeter, supported])

  useEffect(() => {
    listenNowRef.current = listenNow
  }, [listenNow])

  /** One turn of the conversation: state machine, speech, effects, next listen. */
  const send = useCallback(
    async (event, options = {}) => {
      const { autoListen = false } = options
      const ctx = conversationContext()
      let result = step(machineRef.current, event, ctx)

      // Optional AI fallback: only when the rules genuinely gave up, only in
      // idle, and only with a configured endpoint. Its reading is fed back
      // through the machine, so it still needs a spoken confirmation.
      const rulesGaveUp =
        event.type === 'utterance' &&
        result.state.name === 'idle' &&
        result.messages.some((entry) => entry.key === 'notUnderstood')

      // Hybrid routing: the rules had their turn. Only now does the relay see
      // the buffered audio and transcript, and only if AI voice is on.
      if (rulesGaveUp && aiUsable()) {
        const started = await askAi(event.text, options.audio, options.speechEndedAt)
        if (started) {
          setHeard('')
          setInterim('')
          return
        }
      }

      if (rulesGaveUp && llmConfigured() && online) {
        setMessage(tr('thinking'))
        const reading = await parseWithLlm(event.text, customersRef.current)
        if (reading) result = step(machineRef.current, { ...event, parsed: reading }, ctx)
        setMessage('')
      }

      // A bill turn returns the changed draft beside the state; the draft is
      // what the panel renders and what the next turn prices against.
      const nextBill = result.bill || result.state?.bill
      if (nextBill) {
        billRef.current = nextBill
        setBill(nextBill)
      }

      let next = result.state
      if (result.effects.length) {
        const finished = step(next, { type: 'saved' }, ctx)
        next = finished.state
      }

      machineRef.current = next
      setMachine(next)
      setHeard('')
      setInterim('')

      if (result.messages.length) {
        const spoken = result.messages.map((entry) => renderMessage(entry)).join(' ')
        setMessage(spoken)
        if (result.messages.some((entry) => entry.key === 'notUnderstood')) hapticError()
        await say(spoken)
      }

      if (result.effects.length) await runEffects(result.effects)
      if (syncConfigured()) scheduleSync()
      // The editable card is a manual fallback: opening the mic there lets a
      // late "unclear" result overwrite the status after the shopkeeper saves.
      if (autoListen && expectsAnswer(next.name) && next.name !== 'edit_sale') await listenNow()
    },
    [aiUsable, askAi, conversationContext, listenNow, online, renderMessage, runEffects, say, tr],
  )

  useEffect(() => {
    sendRef.current = send
  }, [send])

  const startListening = useCallback(async () => {
    setMessage('')
    setError('')
    setHeard('')
    if (voiceUnavailable) {
      setShowTyping(true)
      return
    }
    stopAiAudio()
    await listenNow()
  }, [listenNow, stopAiAudio, voiceUnavailable])

  const retryMic = useCallback(async () => {
    setMicHelp(false)
    setError('')
    await startListening()
  }, [startListening])

  const submitTyped = useCallback(
    async (text) => {
      setTyping('')
      setError('')
      await refresh()
      await send({ type: 'utterance', text }, { autoListen: false })
    },
    [refresh, send],
  )

  const answer = useCallback((type) => send({ type }, { autoListen: true }), [send])

  const pickCustomer = useCallback(
    (id) => send({ type: 'pick_customer', id }, { autoListen: true }),
    [send],
  )

  /**
   * Quick mode: done with this customer, take the next one's order immediately.
   * Any half-finished draft is dropped and the mic opens in the same tap.
   */
  const nextCustomer = useCallback(async () => {
    stopSpeaking()
    const fresh = createInitialState()
    machineRef.current = fresh
    setMachine(fresh)
    setMessage('')
    setError('')
    setHeard('')
    setInterim('')
    setReminder(null)
    setUndo(null)
    if (voiceUnavailable) {
      setShowTyping(true)
      return
    }
    stopAiAudio()
    await listenNow()
  }, [listenNow, stopAiAudio, voiceUnavailable])

  /** Start an empty bill from the button; "Ramesh ka bill" does it by voice. */
  const startNewBill = useCallback(async () => {
    const next = createBill()
    billRef.current = next
    setBill(next)
    await saveOpenBill(next)
    const text = tr('billStartedNoName')
    setMessage(text)
    await say(text)
  }, [say, tr])

  /** The big button in the bill panel: same words as "bill done". */
  const finishBill = useCallback(() => {
    send({ type: 'utterance', text: 'bill done' }, { autoListen: false })
  }, [send])

  const undoDelete = useCallback(async () => {
    if (!undo) return
    await restoreTransaction({ row: undo.row, customer: undo.customer })
    setUndo(null)
    await refresh()
    const text = tr('restoredLast')
    setMessage(text)
    await say(text)
  }, [refresh, say, tr, undo])

  const saveEdit = useCallback(async () => {
    const draft = machine.draft
    if (!draft) return
    const amount = Number(editFields.amount)
    const customer = customers.find((entry) => entry.id === editFields.customerId)
    await send(
      {
        type: 'edit_draft',
        patch: {
          amount: Number.isFinite(amount) && amount > 0 ? amount : draft.amount,
          type: editFields.type,
          typeExplicit: true,
          customerId: customer ? customer.id : draft.customerId,
          customerName: customer ? customer.name : draft.customerName,
        },
      },
      { autoListen: false },
    )
    await send({ type: 'yes' }, { autoListen: false })
  }, [customers, editFields, machine.draft, send])

  // Fill the editor when the card opens, not on every machine change:
  // a background retry while the shopkeeper is typing must not wipe the field.
  const wasEditingRef = useRef(false)
  useEffect(() => {
    const editing = machine.name === 'edit_sale' && Boolean(machine.draft)
    if (editing && !wasEditingRef.current) {
      setEditFields({
        amount: String(machine.draft.amount ?? ''),
        type: machine.draft.type || 'credit',
        customerId: machine.draft.customerId || '',
      })
    }
    wasEditingRef.current = editing
  }, [machine])

  if (micHelp) {
    return (
      <MicHelp
        lang={lang}
        onRetry={retryMic}
        onType={() => {
          setMicHelp(false)
          setShowTyping(true)
        }}
      />
    )
  }

  const draft = machine.draft
  const hasDraft = Boolean(draft && draft.kind !== 'query')
  const showDraftCard =
    hasDraft &&
    ['confirm_sale', 'confirm_payment', 'double_confirm', 'edit_sale'].includes(machine.name)
  const showYesNo = [
    'confirm_sale',
    'confirm_payment',
    'double_confirm',
    'new_customer',
    'confirm_delete_last',
    'bill_price_confirm',
  ].includes(machine.name)
  const candidates = machine.name === 'choose_customer' ? machine.candidates || [] : []
  const saving = machine.name === 'saving'

  const statusText = listening
    ? tr('listening')
    : saving
      ? tr('thinking')
      : message || tr('tapToSpeak')

  const reminderText = reminder
    ? buildReminderMessage({
        lang: reminderLang,
        customerName: reminder.customerName,
        amount: reminder.amount,
        shopName: tr('appName'),
      })
    : ''
  const reminderUrl = reminder
    ? buildWhatsAppUrl({ phone: reminder.phone, message: reminderText })
    : null

  // A saved bill opens in the same left/right layout as the live one, with a
  // wa.me share link when the customer has a phone number.
  const savedBillModel = savedBill ? billFromTransaction(savedBill) : null
  const savedPhone = savedBill
    ? customers.find((entry) => entry.id === savedBill.customerId)?.phone || ''
    : ''
  const savedShareUrl =
    savedBillModel && savedPhone
      ? buildWhatsAppUrl({
          phone: savedPhone,
          message: buildBillText({
            bill: savedBillModel,
            shopName: getShop()?.name || tr('appName'),
            lang,
          }),
        })
      : null

  return (
    <Screen title={tr('appName')} subtitle={tr('today')}>
      {/* Offline: voice needs the network, the ledger does not. */}
      {!online && (
        <Card tone="warn" role="status">
          <p className="text-lead font-black text-ink">📴 {tr('offlineTitle')}</p>
          <p className="text-small font-semibold text-ink">{tr('offlineBody')}</p>
        </Card>
      )}

      {/* Too much background noise: say so at the top, then keep listening. */}
      {listening && noisy && (
        <Card tone="danger" role="status">
          <p className="text-small font-black text-ink">🔊 {tr('tooNoisy')}</p>
        </Card>
      )}

      {/* Today's money, first thing the shopkeeper sees. */}
      <Card title={tr('todayTotal')}>
        <AmountText amount={today.total} size="lg" />
        <p className="mt-2 text-small font-semibold text-ink-muted">
          {tr(today.count === 1 ? 'saleCountOne' : 'saleCount', { count: today.count })}
        </p>
      </Card>

      {/* The live bill, or the one button that starts one. */}
      {bill ? (
        <Card tone="brand">
          <BillPanel bill={bill} lang={lang} onDone={finishBill} doneLabel={tr('billDoneAction')} />
        </Card>
      ) : (
        <Button variant="secondary" block onClick={startNewBill}>
          ＋ {tr('billNew')}
        </Button>
      )}

      {/* Mic */}
      <section className="flex flex-col items-center gap-3">
        <BigMicButton
          listening={listening}
          disabled={listening || saving}
          onPress={startListening}
          label={tr('tapToSpeak')}
          level={level}
        />

        {listening && <VolumeMeter level={level} tooNoisy={noisy} label={tr('listening')} />}

        {/* Live words while the shopkeeper is still speaking. */}
        {listening && interim.trim() && (
          <p
            aria-live="polite"
            className="w-full rounded-card border-2 border-brand/40 bg-surface px-4 py-3 text-center text-body font-bold text-ink"
          >
            🎤 {interim.trim()}
          </p>
        )}

        <p
          className={
            voiceMissing
              ? 'min-h-14 text-center text-lead font-black leading-snug text-ink'
              : 'min-h-14 text-center text-body font-bold text-ink'
          }
          aria-live="polite"
        >
          {statusText}
        </p>

        {/* Measured, not hardcoded: end of speech → first audio from Gemini. */}
        {aiLatency !== null && (
          <p
            aria-live="polite"
            className="rounded-chip bg-brand-soft px-4 py-1 text-small font-black tabular-nums text-brand-dark"
          >
            ⚡ {tr('aiLatency', { ms: aiLatency })}
          </p>
        )}
        {aiNotice && (
          <p
            role="status"
            className="w-full rounded-card border-2 border-warn/40 bg-warn-soft px-4 py-2 text-center text-small font-bold text-ink"
          >
            {aiNotice}
          </p>
        )}
        {listening && !noisy && (
          <p className="text-center text-small text-ink-muted">{tr('listeningHint')}</p>
        )}
        {heard && (
          <p className="w-full rounded-card border-2 border-line bg-surface px-4 py-2 text-center text-small font-semibold text-ink-muted">
            “{heard.trim()}”
          </p>
        )}
        {error && (
          <p className="text-center text-small font-bold text-credit" role="alert">
            {error}
          </p>
        )}
        {voiceUnavailable && (
          <p className="text-center text-small font-bold text-credit">
            {online ? tr('speechUnsupported') : tr('offlineBanner')}
          </p>
        )}

        {/* Quick mode: a new customer's order without leaving the screen. */}
        {machine.name === 'idle' && !listening && !saving && (
          <Button variant="secondary" onClick={nextCustomer}>
            ➜ {tr('nextCustomer')}
          </Button>
        )}
      </section>

      {/* No Telugu voice installed: the same question, very large, with ✓ / ✗. */}
      {voiceMissing && showYesNo && (
        <Card tone="brand" className="text-center">
          <p className="text-small font-black text-credit">{tr('voiceMissingTitle')}</p>
          <p className="text-small font-semibold text-ink-muted">{tr('voiceMissingBody')}</p>
          <p className="mt-3 text-lead font-black leading-snug text-ink">
            {message || tr('sayYesNo')}
          </p>
          {machine.name === 'confirm_delete_last' ? (
            <div className="mt-4 flex flex-col gap-3">
              <p className="text-small font-black text-credit">🎤 {tr('speakYesDelete')}</p>
              <Button
                variant="secondary"
                block
                onClick={() => answer('no')}
                aria-label={tr('crossNo')}
              >
                <span aria-hidden="true" className="text-display leading-none">
                  ✗
                </span>
              </Button>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Button onClick={() => answer('yes')} aria-label={tr('tickYes')} size="lg">
                <span aria-hidden="true" className="text-display leading-none">
                  ✓
                </span>
              </Button>
              <Button
                variant="secondary"
                onClick={() => answer('no')}
                aria-label={tr('crossNo')}
                size="lg"
              >
                <span aria-hidden="true" className="text-display leading-none text-credit">
                  ✗
                </span>
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* "Ramesh or Rajesh?" — two big buttons, no typing needed. */}
      {candidates.length > 0 && (
        <Card tone="brand">
          <div className="grid grid-cols-2 gap-3">
            {candidates.map((candidate) => (
              <Button key={candidate.id} onClick={() => pickCustomer(candidate.id)} size="lg">
                {candidate.name}
              </Button>
            ))}
          </div>
        </Card>
      )}

      {/* WhatsApp reminder, in whatever language this customer speaks. */}
      {reminder && (
        <Card title={tr('reminderTitle')}>
          <p className="text-small font-semibold text-ink-muted">
            {tr('reminderReady', { name: reminder.customerName })}
          </p>

          <div
            className="mt-3 flex flex-wrap gap-2"
            role="group"
            aria-label={tr('reminderLanguage')}
          >
            {LANGS.map((code) => (
              <Chip
                key={code}
                selected={code === reminderLang}
                onClick={() => setReminderLang(code)}
                aria-label={tr(BADGE_KEYS[code])}
              >
                {tr(BADGE_KEYS[code])}
              </Chip>
            ))}
          </div>

          <p className="mt-3 rounded-field bg-cream px-4 py-3 text-small leading-relaxed text-ink">
            {reminderText}
          </p>

          {reminderUrl ? (
            <a
              href={reminderUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-3 flex min-h-16 w-full items-center justify-center rounded-field bg-brand px-4 py-3 text-lead font-black text-on-brand shadow-press hover:bg-brand-dark"
            >
              {tr('reminderSend')}
            </a>
          ) : (
            <p className="mt-3 text-small font-bold text-credit">
              {tr('reminderNoPhone', { name: reminder.customerName })}
            </p>
          )}

          <Button variant="secondary" block className="mt-3" onClick={() => setReminder(null)}>
            {tr('back')}
          </Button>
        </Card>
      )}

      {/* The pending entry, editable once the shopkeeper has said no twice. */}
      {showDraftCard && draft && (
        <Card tone="brand">
          {machine.name === 'edit_sale' ? (
            <div className="flex flex-col gap-3">
              <p className="text-lead font-black text-ink">{tr('editTitle')}</p>
              <label htmlFor="edit-amount" className="text-small font-bold text-ink">
                {tr('editAmountLabel')}
              </label>
              <input
                id="edit-amount"
                type="number"
                min="1"
                inputMode="numeric"
                value={editFields.amount}
                onChange={(event) =>
                  setEditFields((fields) => ({ ...fields, amount: event.target.value }))
                }
                className="min-h-14 w-full rounded-field border-2 border-line-strong bg-cream px-4 py-3 text-lead font-black tabular-nums text-ink"
              />
              <label htmlFor="edit-customer" className="text-small font-bold text-ink">
                {tr('editCustomerLabel')}
              </label>
              <select
                id="edit-customer"
                value={editFields.customerId}
                onChange={(event) =>
                  setEditFields((fields) => ({ ...fields, customerId: event.target.value }))
                }
                className="min-h-14 w-full rounded-field border-2 border-line-strong bg-cream px-4 py-3 text-body font-bold text-ink"
              >
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2">
                {['credit', 'cash', 'upi'].map((type) => (
                  <Chip
                    key={type}
                    selected={editFields.type === type}
                    onClick={() => setEditFields((fields) => ({ ...fields, type }))}
                    className="px-2"
                  >
                    {typeLabel(lang, type)}
                  </Chip>
                ))}
              </div>
              <Button block onClick={saveEdit}>
                {tr('editSave')}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-lead font-black text-ink">
                    {draft.customerName || draft.newCustomerName || '—'}
                  </p>
                  {draft.kind === 'payment' ? (
                    <p className="text-small font-bold text-brand">{tr('payment')}</p>
                  ) : draft.type !== 'credit' ? (
                    <p className="text-small font-bold text-ink-muted">
                      {typeLabel(lang, draft.type)}
                    </p>
                  ) : null}
                  {draft.items && draft.items.length > 0 && (
                    <p className="mt-1 text-small text-ink-muted">
                      {draft.items.map((item) => item?.label || item).join(', ')}
                    </p>
                  )}
                </div>
                <AmountText
                  amount={draft.amount}
                  type={draft.kind === 'payment' ? 'cash' : draft.type}
                  size="md"
                  label={
                    draft.kind !== 'payment' && draft.type === 'credit'
                      ? tr('creditLabel')
                      : undefined
                  }
                  className="shrink-0"
                />
              </div>
              {machine.gate && (
                <p className="mt-3 text-small font-bold text-credit">
                  {tr('bigAmountConfirm', { amount: draft.amount })}
                </p>
              )}
            </>
          )}
        </Card>
      )}

      {/* Yes / no for the read-back or a new customer. A destructive delete is
          different: it is confirmed only by speaking, so no green Yes button
          exists for it (the app has no other destructive action). */}
      {showYesNo && !voiceMissing && (
        <section className="flex flex-col gap-3">
          {machine.name === 'confirm_delete_last' && (
            <p className="rounded-card bg-credit-soft px-4 py-2 text-center text-small font-black text-credit">
              🎤 {tr('speakYesDelete')}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            {machine.name !== 'confirm_delete_last' && (
              <Button onClick={() => answer('yes')} size="lg">
                {tr('yes')}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => answer('no')}
              size="lg"
              className={machine.name === 'confirm_delete_last' ? 'col-span-2' : ''}
            >
              {tr('no')}
            </Button>
          </div>
        </section>
      )}

      {/* Last 3 entries */}
      <section className="flex flex-col gap-3">
        <h2 className="text-lead font-black text-ink">{tr('lastEntries')}</h2>

        {recent.length === 0 ? (
          <EmptyState title={tr('noEntries')} icon="🎤" />
        ) : (
          <ul className="flex flex-col gap-3">
            {recent.map((entry) => {
              const isCredit = entry.type === 'credit'
              const isPayment = entry.type === 'payment'
              return (
                <li key={entry.id}>
                  <Card className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-body font-black text-ink">
                          {entry.customerName}
                        </p>
                        <p className="truncate text-small text-ink-muted">
                          {entry.items && entry.items.length
                            ? `${entry.items.map((item) => item?.label || item).join(', ')} · `
                            : ''}
                          {timeLabel(entry.timestamp, lang)}
                        </p>
                        {!isCredit && (
                          <p className="text-small font-bold text-brand">
                            {isPayment ? tr('payment') : typeLabel(lang, entry.type)}
                          </p>
                        )}
                      </div>
                      <AmountText
                        amount={entry.amount}
                        type={isCredit ? 'credit' : entry.type}
                        size="sm"
                        label={tr('creditLabel')}
                        className="shrink-0"
                      />
                    </div>
                    {isBillEntry(entry) && (
                      <Button variant="secondary" block onClick={() => setSavedBill(entry)}>
                        {tr('billView')}
                      </Button>
                    )}
                  </Card>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <div className="flex flex-col gap-3">
        <Button variant="secondary" block onClick={() => setShowTyping((value) => !value)}>
          {showTyping ? tr('hideTyping') : tr('typeInstead')}
        </Button>

        {showTyping && (
          <TextEntry
            lang={lang}
            value={typing}
            onChange={setTyping}
            onSubmit={submitTyped}
            busy={saving}
          />
        )}
      </div>

      {/* A saved bill, read-only, same layout; the share link is a wa.me URL
          with the encoded bill text. Nothing is sent by the app. */}
      <Modal
        open={Boolean(savedBill)}
        title={tr('billTitle')}
        onClose={() => setSavedBill(null)}
        closeLabel={tr('close')}
      >
        {savedBillModel && (
          <BillPanel
            bill={savedBillModel}
            lang={lang}
            shareUrl={savedShareUrl}
            shareLabel={tr('billShare')}
            noPhoneLabel={savedShareUrl ? '' : tr('billShareNoPhone')}
          />
        )}
      </Modal>

      <Toast
        open={Boolean(undo)}
        message={tr('undoDelete', { seconds: Math.max(1, undoLeft) })}
        actionLabel={tr('undoAction')}
        onAction={undoDelete}
      />
    </Screen>
  )
}
