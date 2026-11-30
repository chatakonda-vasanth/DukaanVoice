/**
 * WhatsApp udhar reminders.
 *
 * We do not send anything ourselves: we build a polite message and a wa.me
 * link, and the shopkeeper taps send in WhatsApp. That keeps the app
 * backend-free and lets the shopkeeper edit the wording before it goes out.
 *
 * The wording exists in all three languages so the reminder can be sent in
 * the language the customer actually speaks, whatever the app is set to.
 */

/** Polite, non-pushy reminder text for one customer. */
export const REMINDER_TEMPLATES = {
  en: 'Namaste {name}, this is a gentle reminder from {shop}. ₹{amount} is still pending on your account. Please pay when convenient. Thank you.',
  te: 'నమస్తే {name}, {shop} నుంచి చిన్న గుర్తు. మీ ఖాతాలో ₹{amount} బాకీ ఉంది. వీలైనప్పుడు చెల్లించండి. ధన్యవాదాలు.',
  hi: 'नमस्ते {name}, {shop} से एक छोटा सा याद दिलाना। आपके खाते में ₹{amount} बाकी है। सुविधा हो तो भुगतान कर दीजिए। धन्यवाद।',
}

/**
 * Fill the template. Unknown languages fall back to English wording, and a
 * missing name/shop/amount never leaves a raw {placeholder} in the message.
 */
export function buildReminderMessage({
  lang = 'en',
  customerName = '',
  amount = 0,
  shopName = 'Dukaan',
} = {}) {
  const template = REMINDER_TEMPLATES[lang] || REMINDER_TEMPLATES.en
  const name = String(customerName || '').trim() || 'ji'
  const shop = String(shopName || '').trim() || 'Dukaan'
  const money = Number.isFinite(Number(amount)) ? Math.max(0, Math.round(Number(amount))) : 0
  return template
    .replace(/\{name\}/g, name)
    .replace(/\{shop\}/g, shop)
    .replace(/\{amount\}/g, String(money))
}

/**
 * Normalise an Indian mobile number to wa.me's digits-only form.
 * "098765 43210", "+91 9876543210" and "9876543210" all become 919876543210.
 * Returns '' when there is nothing usable, so callers can show a hint
 * instead of opening a broken link.
 */
export function normalisePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length === 10) return `91${digits}`
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`
  if (digits.length === 12 && digits.startsWith('91')) return digits
  // Some other country code: keep the digits as given.
  return digits.length >= 11 ? digits : `91${digits}`
}

/** wa.me link with the message pre-filled, or null when there is no number. */
export function buildWhatsAppUrl({ phone, message }) {
  const target = normalisePhone(phone)
  if (!target) return null
  const text = String(message || '')
  return `https://wa.me/${target}?text=${encodeURIComponent(text)}`
}
