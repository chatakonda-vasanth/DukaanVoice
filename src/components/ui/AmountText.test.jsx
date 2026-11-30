import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import AmountText from './AmountText'

const html = (props = {}) => renderToStaticMarkup(<AmountText {...props} />)

describe('AmountText', () => {
  it('shows whole rupees in the neutral ink colour by default', () => {
    const markup = html({ amount: 340 })
    expect(markup).toContain('₹340')
    expect(markup).toContain('text-ink')
    expect(markup).not.toContain('text-credit')
  })

  it('renders credit in red with its supplied label', () => {
    const markup = html({ amount: 1240, type: 'credit', label: 'Credit' })
    expect(markup).toContain('₹1240')
    expect(markup).toContain('text-credit')
    expect(markup).toContain('Credit')
  })

  it('does not invent an English label when none is supplied', () => {
    const markup = html({ amount: 1240, type: 'credit' })
    expect(markup).toContain('text-credit')
    expect(markup).not.toContain('Credit')
  })

  it('uses the translated credit label when one is given', () => {
    const markup = html({ amount: 900, type: 'credit', label: 'అప్పు' })
    expect(markup).toContain('అప్పు')
    expect(markup).not.toContain('>Credit<')
  })

  it('colours UPI money separately from cash', () => {
    expect(html({ amount: 500, type: 'upi' })).toContain('text-upi')
    expect(html({ amount: 500, type: 'cash' })).toContain('text-ink')
  })

  it('can hide the label while keeping the red credit colour', () => {
    const markup = html({ amount: 60, type: 'credit', showLabel: false })
    expect(markup).toContain('text-credit')
    expect(markup).not.toContain('Credit')
  })

  it('rounds to integer rupees and never prints NaN', () => {
    expect(html({ amount: 99.6 })).toContain('₹100')
    expect(html({ amount: 'oops' })).toContain('₹0')
  })
})
