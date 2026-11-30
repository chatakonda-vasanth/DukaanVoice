import { useRef } from 'react'
import { t } from '../lib/translations'
import { Button, Card, Chip } from './ui'

/**
 * Offline / unsupported fallback: a big text box plus quick chips.
 * Also useful as a keyboard shortcut for anyone who prefers typing.
 */
export default function TextEntry({ lang, value, onChange, onSubmit, busy }) {
  const tr = (key, vars) => t(lang, key, vars)
  const inputRef = useRef(null)

  const submit = () => {
    const text = value.trim()
    if (!text || busy) return
    onSubmit(text)
  }

  const chip = (exampleKey) => {
    onChange(tr(exampleKey))
    inputRef.current?.focus()
  }

  return (
    <Card tone="brand" title={tr('typeTitle')}>
      <div className="flex flex-wrap gap-2">
        <Chip onClick={() => chip('exampleSale')}>{tr('chipAddSale')}</Chip>
        <Chip onClick={() => chip('exampleBalance')}>{tr('chipCheckBalance')}</Chip>
        <Chip onClick={() => onSubmit(tr('exampleTotal'))}>{tr('chipTodayTotal')}</Chip>
      </div>

      <label htmlFor="typed-sale" className="sr-only">
        {tr('typeTitle')}
      </label>
      <textarea
        id="typed-sale"
        ref={inputRef}
        value={value}
        rows={2}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            submit()
          }
        }}
        placeholder={tr('typePlaceholder')}
        className="mt-3 w-full resize-none rounded-field border-2 border-line bg-cream px-4 py-3 text-body text-ink placeholder:text-ink-muted/70"
      />

      <Button block className="mt-3" onClick={submit} disabled={busy || !value.trim()}>
        {tr('send')}
      </Button>
    </Card>
  )
}
