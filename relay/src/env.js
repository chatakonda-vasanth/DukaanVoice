/**
 * Minimal .env loader: `relay/.env` keeps GEMINI_API_KEY out of the repo and
 * out of the browser bundle. Real environment variables always win, so Cloud
 * Run can inject them instead of shipping a file.
 */

import { readFileSync } from 'node:fs'

/** @returns {number} how many keys the file supplied */
export function loadEnvFile(path, env = process.env) {
  let text = ''
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return 0
  }

  let loaded = 0
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals <= 0) continue
    const key = line.slice(0, equals).trim()
    if (!/^[A-Z_][A-Z0-9_]*$/i.test(key)) continue
    let value = line.slice(equals + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (env[key] === undefined) {
      env[key] = value
      loaded += 1
    }
  }
  return loaded
}

/** Comma-separated env list. */
export function envList(value) {
  return String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function envInt(value, fallback) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}
