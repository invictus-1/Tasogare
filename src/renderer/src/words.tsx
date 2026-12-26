import { Fragment, type ReactNode } from 'react'
import { type Lang, speak, t, type Table, tn, type Values } from '@shared/words'

// The window's side of the words (src/shared/words.ts). This file is loaded before every other one of the
// window, so here a text may stand outside a function: `const SECTIONS = [{ label: t('General') }]`.

const { lang, texts } = window.twilight.words
speak(lang as Lang, texts ? (JSON.parse(texts) as Table) : {})
document.documentElement.lang = lang

type Part = ReactNode | ((inside: ReactNode) => ReactNode)

/**
 * A text with something else than words in it, so that every language can put it where it belongs:
 * `tx('Press {key} to send.', { key: <kbd>Enter</kbd> })`, and for words that look different
 * `tx('Kept in <b>{folder}</b>.', { b: (s) => <b>{s}</b>, folder })`. One never stands in another.
 */
export function tx(text: string, parts: Readonly<Record<string, Part>>): ReactNode {
  const words: Record<string, string | number> = {}
  for (const [name, part] of Object.entries(parts)) if (typeof part === 'number') words[name] = part
  return fillIn(t(text, words as Values), parts)
}

function fillIn(text: string, parts: Readonly<Record<string, Part>>): ReactNode {
  const fill = (piece: string): ReactNode =>
    piece.split(/(\{\w+\})/).map((bit, i) => {
      const name = /^\{(\w+)\}$/.exec(bit)?.[1]
      return <Fragment key={i}>{name && Object.hasOwn(parts, name) ? (parts[name] as ReactNode) : bit}</Fragment>
    })
  // Split before anything is filled in: a folder may be called "<b>".
  return text
    .split(/(<(\w+)>[^]*?<\/\2>)/)
    .flatMap((piece, i) => {
      if (i % 3 === 2) return []
      const mark = i % 3 === 1 ? /^<(\w+)>([^]*)<\/\1>$/.exec(piece) : null
      const wrap = mark && parts[mark[1]]
      return [<Fragment key={i}>{mark && typeof wrap === 'function' ? wrap(fill(mark[2])) : fill(piece)}</Fragment>]
    })
}

/** The same for `n` things: `tnx('<b>{n}</b> chats', n, { one: '<b>{n}</b> chat', b: … })`. */
export function tnx(text: string, n: number, { one, ...parts }: Readonly<Record<string, Part>> & { one: string }): ReactNode {
  return fillIn(tn(text, n, { one }), parts)
}

// Heard with a real screen reader: words that stand side by side in one line are read as one ("Later2"),
// whatever room is between them, and a text that is only a space is dropped.

/** The name of a button with more than one text in it: `aria-label={said(title, count)}`. */
export const said = (...parts: (string | number | false | null | undefined)[]): string => parts.filter((p) => p || p === 0).join(', ')

/**
 * Between two plain texts side by side, for a screen reader alone. It takes no room, and stays at the
 * top of its page, so that one far down in a long list doesn't make the page itself longer.
 */
export const AND = (
  <i className="unseen" style={{ whiteSpace: 'pre', top: 0, left: 0 }}>
    {', '}
  </i>
)

export * from '@shared/words'
