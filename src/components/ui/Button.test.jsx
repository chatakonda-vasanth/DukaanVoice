import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import Button from './Button'

const html = (props = {}, children = 'Save') =>
  renderToStaticMarkup(<Button {...props}>{children}</Button>)

describe('Button', () => {
  it('defaults to a primary button that submits nothing', () => {
    const markup = html()
    expect(markup).toContain('type="button"')
    expect(markup).toContain('bg-brand')
    expect(markup).toContain('min-h-14')
    expect(markup).toContain('Save')
  })

  it('uses the danger colour for destructive actions', () => {
    const markup = html({ variant: 'danger' })
    expect(markup).toContain('bg-credit')
    expect(markup).not.toContain('bg-brand ')
  })

  it('renders a secondary button with a border instead of a solid fill', () => {
    const markup = html({ variant: 'secondary' })
    expect(markup).toContain('border-brand')
    expect(markup).toContain('bg-surface')
  })

  it('keeps a 56px touch target and grows to 64px at the large size', () => {
    expect(html()).toContain('min-h-14')
    expect(html({ size: 'lg' })).toContain('min-h-16')
  })

  it('goes full width, forwards disabled and keeps the label announced', () => {
    const markup = html({ block: true, disabled: true, 'aria-label': 'Delete all my data' })
    expect(markup).toContain('w-full')
    expect(markup).toContain('disabled')
    expect(markup).toContain('aria-label="Delete all my data"')
  })

  it('accepts an extra className without dropping the variant styles', () => {
    const markup = html({ className: 'mt-3' })
    expect(markup).toContain('mt-3')
    expect(markup).toContain('bg-brand')
  })
})
