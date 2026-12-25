import { t } from '@/words'

/**
 * Clicks on rendered markdown, wherever it's shown (chats, Code, the Judge, release notes): links
 * open in the browser, and code blocks copy and collapse.
 */
export function markdownClick(e: React.MouseEvent): void {
  const target = e.target as HTMLElement
  const link = target.closest('a')
  if (link) {
    e.preventDefault()
    const href = link.getAttribute('href')
    // A footnote's number and its way back: in this message only, as others may have the same.
    if (href && /^#fn(ref)?\d+(:\d+)?$/.test(href)) (link.closest('[data-node]') ?? link.closest('.md'))?.querySelector(`[id="${href.slice(1)}"]`)?.scrollIntoView({ block: 'center' })
    if (href && /^https?:\/\//.test(href)) void window.twilight.openExternal(href)
    return
  }
  const collapse = target.closest<HTMLElement>('[data-collapse]')
  if (collapse) {
    const block = collapse.closest('.tw-codeblock')
    const collapsed = block?.classList.toggle('collapsed')
    collapse.textContent = collapsed ? t('Expand||a folded part') : t('Collapse')
    return
  }
  const copy = target.closest<HTMLElement>('[data-copy]')
  if (copy) {
    const code = copy.closest('.tw-codeblock')?.querySelector(':scope > pre > code')?.textContent ?? ''
    void window.twilight.copyText(code)
    copy.textContent = t('Copied')
    setTimeout(() => (copy.textContent = t('Copy')), 1200)
  }
}
