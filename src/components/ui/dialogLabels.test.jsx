import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import PinPad from '../PinPad'
import SetPin from '../SetPin'
import Modal from './Modal'
import Toast from './Toast'

describe('dialog and keypad labels', () => {
  it('uses the supplied translated close label, never a hard-coded English one', () => {
    const modal = renderToStaticMarkup(
      <Modal open title="అమ్మకం" closeLabel="మూసివేయి">
        <p>body</p>
      </Modal>,
    )
    expect(modal).toContain('aria-label="మూసివేయి"')
    expect(modal).not.toContain('aria-label="Close"')
  })

  it('localises the toast close button', () => {
    const toast = renderToStaticMarkup(
      <Toast open message="x" onClose={() => {}} closeLabel="बंद करें" />,
    )
    expect(toast).toContain('aria-label="बंद करें"')
    expect(toast).not.toContain('aria-label="Close"')
  })

  it('renders the keypad clear and backspace labels from props', () => {
    const pad = renderToStaticMarkup(
      <PinPad value="" onChange={() => {}} clearLabel="సాఫ్" backspaceLabel="వెనక్కి" />,
    )
    expect(pad).toContain('aria-label="సాఫ్"')
    expect(pad).toContain('aria-label="వెనక్కి"')
    expect(pad).not.toContain('aria-label="Clear"')
    expect(pad).not.toContain('aria-label="Backspace"')
  })

  it('announces PIN progress in the chosen language', () => {
    const screen = renderToStaticMarkup(<SetPin lang="te" onDone={() => {}} />)
    expect(screen).toContain('0 / 4 అంకెలు నమోదయ్యాయి')
    expect(screen).not.toContain('0 of 4 digits entered')
  })
})
