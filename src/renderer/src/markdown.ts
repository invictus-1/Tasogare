import MarkdownIt from 'markdown-it'
import footnote from 'markdown-it-footnote'
import taskLists from 'markdown-it-task-lists'
import { highlight } from './highlight'
import { t } from '@/words'

// CommonMark + GFM tables, strikethrough, autolinks, footnotes and task lists — the same
// markdown Obsidian writes — plus a safe subset of raw HTML, so a model's collapsible
// <details> blocks (a status card, a stat sheet) render as they would on GitHub. Every rendered
// message passes through an allowlist: unknown tags are unwrapped, dangerous ones dropped,
// attributes stripped to a known set. Rendered HTML is cached per message.

const md = new MarkdownIt({ html: true, linkify: true, typographer: false, breaks: false })
md.use(footnote)
md.use(taskLists, { enabled: false })

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

// A link's words can say one place and lead to another, so hovering shows the address itself,
// never a title the text chose for it.
md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx]
  const href = token.attrGet('href') ?? ''
  token.attrs = (token.attrs ?? []).filter(([name]) => name !== 'title')
  if (/^https?:/i.test(href)) token.attrSet('title', href)
  return self.renderToken(tokens, idx, options)
}

// No picture is ever loaded from a message: "//host/x.png" would make Windows look for that
// computer, which tells its owner what the name says and can hand over your sign-in. Its words stay.
md.renderer.rules.image = (tokens, idx) => escapeHtml(tokens[idx].content)

// A footnote's number and the arrow back from it say where they lead.
const named = (html: string, name: string): string => html.replace('<a ', `<a aria-label="${escapeHtml(name)}" `)
const footnoteRef = md.renderer.rules.footnote_ref!
const footnoteAnchor = md.renderer.rules.footnote_anchor!
md.renderer.rules.footnote_ref = (tokens, idx, options, env, self) => named(footnoteRef(tokens, idx, options, env, self), t('Footnote {n}', { n: Number(tokens[idx].meta.id) + 1 }))
md.renderer.rules.footnote_anchor = (tokens, idx, options, env, self) => named(footnoteAnchor(tokens, idx, options, env, self), t('Back from footnote {n}', { n: Number(tokens[idx].meta.id) + 1 }))

// A code block of this page's own carries a mark made fresh for each render, which text in the
// message can't know. Only inside one are the code block's classes and its Copy and Collapse kept, so
// raw HTML can't build a block whose Copy takes text you don't see.
md.renderer.rules.fence = (tokens, idx, _options, env: { own?: string }) => {
  const token = tokens[idx]
  const lang = token.info.trim().split(/\s+/)[0] ?? ''
  return (
    `<div class="tw-codeblock" data-own="${env.own ?? ''}"><div class="tw-codeblock-head"><span>${escapeHtml(lang || 'text')}</span>` +
    `<span class="tw-codeblock-tools"><button class="tw-codeblock-btn" data-collapse aria-label="${escapeHtml(t('Collapse'))}">${escapeHtml(t('Collapse'))}</button>` +
    `<button class="tw-codeblock-btn" data-copy>${escapeHtml(t('Copy'))}</button></span></div>` +
    `<pre><code>${highlight(token.content, lang)}</code></pre></div>`
  )
}

// ——— Sanitizer ———

const REMOVE = new Set(['script', 'style', 'iframe', 'object', 'embed', 'frame', 'frameset', 'link', 'meta', 'base', 'form', 'textarea', 'select', 'option', 'template', 'svg', 'math', 'img', 'video', 'audio', 'source', 'picture', 'canvas', 'noscript', 'title', 'head'])
const ALLOWED: Record<string, string[]> = {
  details: ['open'], summary: [], div: ['class'], span: ['class'], p: [], br: [], hr: [],
  b: [], strong: [], i: [], em: [], u: [], s: [], del: [], ins: [], mark: [], sub: [], sup: [], small: [], kbd: [], abbr: ['title'],
  code: ['class'], pre: [], blockquote: [], ul: [], ol: ['start'], li: ['class', 'id'], dl: [], dt: [], dd: [],
  h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], center: [],
  table: [], thead: [], tbody: [], tfoot: [], tr: [], th: ['style', 'colspan', 'rowspan'], td: ['style', 'colspan', 'rowspan'],
  a: ['href', 'id', 'class'], input: ['type', 'checked', 'disabled', 'class'], section: ['class'], label: [],
  button: ['class', 'data-copy', 'data-collapse', 'aria-label']
}
/** Anything that could start a tag or a comment, however oddly it goes on. */
const RAW_HTML = /<[a-z/!?]/i
/** The classes this page's own rendering uses; any other could borrow the app's styling (a full-window backdrop, say). */
const OWN_CLASS = /^(tw-codeblock[\w-]*|hl-\w+|language-[\w-]+|footnote[\w-]*|contains-task-list|task-list-item[\w-]*)$/

function clean(node: Element, own: string, inOwn = false): void {
  for (const child of Array.from(node.children)) {
    const tag = child.tagName.toLowerCase()
    if (REMOVE.has(tag)) {
      child.remove()
      continue
    }
    const mine = inOwn || (tag === 'div' && child.getAttribute('data-own') === own)
    const allowed = tag === 'button' && !mine ? undefined : ALLOWED[tag]
    if (!allowed) {
      clean(child, own, mine)
      child.replaceWith(...Array.from(child.childNodes)) // unknown tag: keep its contents
      continue
    }
    for (const attr of Array.from(child.attributes)) {
      const name = attr.name.toLowerCase()
      let keep = allowed.includes(name)
      if (keep && name === 'class') {
        const kept = attr.value.split(/\s+/).filter((c) => OWN_CLASS.test(c) && (mine || !c.startsWith('tw-codeblock')))
        if (kept.length) child.setAttribute('class', kept.join(' '))
        keep = kept.length > 0
      }
      if (keep && name === 'href') keep = /^(https?:|#)/i.test(attr.value.trim())
      // Only footnotes' own ids, so a message can't take the id of something the app looks up.
      if (keep && name === 'id') keep = /^fn(ref)?\d+(:\d+)?$/.test(attr.value)
      if (keep && name === 'style') keep = /^\s*text-align:\s*(left|right|center)\s*;?\s*$/i.test(attr.value)
      if (keep && tag === 'input' && name === 'type') keep = attr.value === 'checkbox'
      if (!keep) child.removeAttribute(attr.name)
    }
    if (tag === 'input') child.setAttribute('disabled', '')
    // Footnotes keep their names, made here again: a message can't give a link of its own another name.
    const note = tag === 'a' ? /^#fn(ref)?(\d+)(?::\d+)?$/.exec(child.getAttribute('href') ?? '') : null
    if (note) child.setAttribute('aria-label', note[1] ? t('Back from footnote {n}', { n: Number(note[2]) }) : t('Footnote {n}', { n: Number(note[2]) }))
    // The same for a link written as HTML: its title is its address.
    if (tag === 'a' && /^https?:/i.test(child.getAttribute('href') ?? '')) child.setAttribute('title', child.getAttribute('href')!)
    clean(child, own, mine)
  }
}

function sanitize(html: string, own: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html')
  clean(doc.body, own)
  return doc.body.innerHTML
}

/** Renders model or user markdown to safe HTML. Text without raw HTML skips the sanitizer's parse. */
function render(text: string): string {
  const own = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
  const html = md.render(text, { own })
  return (RAW_HTML.test(text) ? sanitize(html, own) : html).replaceAll(` data-own="${own}"`, '')
}

const cache = new Map<string, string>()
const CACHE_LIMIT = 2000

export function renderMarkdown(key: string, text: string): string {
  const cacheKey = `${key}:${text.length}`
  const hit = cache.get(cacheKey)
  if (hit !== undefined) return hit
  const html = render(text)
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(cacheKey, html)
  return html
}

/** Uncached render for text that is still streaming. */
export function renderMarkdownLive(text: string): string {
  return render(text)
}
