/** CSV export for the daily summary. Pure helpers, easy to test or reuse. */

const COLUMNS = ['Date', 'Time', 'Customer', 'Phone', 'Items', 'Amount', 'Type', 'Raw transcript']

/**
 * A leading =, +, -, @ or tab makes Excel/LibreOffice/Sheets treat the cell as
 * a formula. A customer name or a raw transcript comes from speech or typing,
 * so it is untrusted input; prefix those cells with an apostrophe so they are
 * always shown as text and never executed on export.
 */
const FORMULA_START = /^[=+\-@\t\r]/

export function sanitiseCell(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  const text = value === null || value === undefined ? '' : String(value)
  const guarded = FORMULA_START.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded
}

function formatDate(ts) {
  const d = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function formatTime(ts) {
  const d = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** @param {Array} rows transactions with customerName and phone */
export function buildCsv(rows = []) {
  const lines = [
    COLUMNS,
    ...rows.map((row) => [
      formatDate(row.timestamp),
      formatTime(row.timestamp),
      row.customerName || '',
      row.phone || '',
      (row.items || []).join(' | '),
      row.amount,
      row.type,
      row.rawTranscript || '',
    ]),
  ]
  return lines.map((line) => line.map(sanitiseCell).join(',')).join('\r\n')
}

export function csvFileName(prefix = 'dukaan-sales') {
  return `${prefix}-${formatDate(Date.now())}.csv`
}

/** Trigger a browser download of the CSV text (UTF-8 with BOM for Excel). */
export function downloadCsv(filename, csv) {
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
