/**
 * Destructive-action guards.
 *
 * There is exactly one destructive intent (delete the last entry), it is
 * always confirmed before it runs, and there is no bulk delete at all — not in
 * the parser and not in the conversation machine.
 */
import { describe, expect, it } from 'vitest'
import { parseTranscript } from './parser'
import { createInitialState, step } from './conversation'

const customers = [{ id: 'c1', name: 'Ramesh', balance: 900 }]
const say = (text) => ({ type: 'utterance', text })
const play = (events) => {
  let state = createInitialState()
  const messages = []
  for (const event of events) {
    const result = step(state, event, { customers, totals: {} })
    state = result.state
    messages.push(...result.messages)
  }
  return { state, messages }
}
const keys = (messages) => messages.map((entry) => entry.key)

describe('delete guards', () => {
  it.each([
    'delete all',
    'delete everything',
    'clear all entries',
    'sab kuch delete',
    'అన్నీ తొలగించు',
  ])('refuses bulk delete: %s', (text) => {
    const parsed = parseTranscript(text, customers)
    expect(parsed.intent).toBe('bulk_delete')
    expect(parsed.intent).not.toBe('delete_last')
  })

  it('says out loud that bulk delete does not exist', () => {
    const result = play([say('delete everything')])
    expect(result.state.name).toBe('idle')
    expect(keys(result.messages)).toContain('noBulkDelete')
    expect(result.messages).not.toContainEqual(
      expect.objectContaining({ key: 'confirmDeleteLast' }),
    )
  })

  it('still asks before deleting one entry', () => {
    const asked = play([say('delete last entry')])
    expect(asked.state.name).toBe('confirm_delete_last')
    expect(keys(asked.messages)).toContain('confirmDeleteLast')

    // Saying no cancels; nothing is deleted.
    const cancelled = play([say('delete last entry'), say('no')])
    expect(cancelled.state.name).toBe('idle')
    expect(cancelled.messages.some((entry) => entry.key === 'cancelled')).toBe(true)
  })

  it('deletes only after a spoken yes', () => {
    let state = createInitialState()
    const first = step(state, say('delete last entry'), { customers })
    state = first.state
    const confirmed = step(state, say('haan'), { customers })
    expect(confirmed.state.name).toBe('saving')
    expect(confirmed.effects).toEqual([{ type: 'delete_last' }])
  })
})
