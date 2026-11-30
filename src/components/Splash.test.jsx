import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import Splash from './Splash'

describe('Splash', () => {
  it('takes its accessible name from the visible brand and tagline', () => {
    const markup = renderToStaticMarkup(<Splash lang="te" onDone={() => {}} />)
    // An aria-label that only repeated the brand made the visible tagline
    // invisible to the accessible name (axe label-content-name-mismatch).
    expect(markup).not.toContain('aria-label=')
    expect(markup).toContain('దుకాణ్ వాయిస్')
    expect(markup).toContain('మాట్లాడండి')
  })
})
