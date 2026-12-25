import type { KeyboardEvent } from 'react'

/** The text box the keyboard is in right now, if it's in one. */
const typingIn = (): HTMLElement | null => {
  const at = document.activeElement
  return at instanceof HTMLElement && (at.tagName === 'INPUT' || at.tagName === 'TEXTAREA' || at.isContentEditable) ? at : null
}

/**
 * Focus for what answers a question, unless you're typing: a Space or Enter meant for your message
 * mustn't land on it. A yes takes it only when all it allows is known to be read-only (`asks`).
 */
export const focusUnlessTyping = (el: HTMLElement | null): void => {
  if (el && !typingIn() && (!open.length || open.at(-1)!.contains(el))) el.focus()
}

// ——— Windows over the page (aria-modal) ———

/** The ones that are open, the newest last. Only that one has the keyboard. */
const open: HTMLElement[] = []
/** What had the keyboard outside of them last, and when it lost it to nothing (0 while it has it). */
let outside: { el: HTMLElement; left: number } | null = null

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]'
const inTurn = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.tabIndex >= 0 && !x.matches(':disabled') && x.checkVisibility({ visibilityProperty: true }))

document.addEventListener('focusin', (e) => {
  if (e.target instanceof HTMLElement && !e.target.closest('[aria-modal="true"]')) outside = { el: e.target, left: 0 }
})
document.addEventListener('focusout', (e) => {
  // Not when the whole window loses the keyboard: it comes back to the same place.
  if (outside && e.target === outside.el && !e.relatedTarget && document.hasFocus()) outside.left = performance.now()
})
document.addEventListener(
  'keydown',
  (e) => {
    const top = open.at(-1)
    if (!top || e.key !== 'Tab' || e.ctrlKey || e.altKey || e.defaultPrevented) return
    const all = inTurn(top)
    const at = document.activeElement
    const last = e.shiftKey ? all[0] : all.at(-1)
    if (at && at !== top && at !== last && top.contains(at)) return
    if (at === top && !e.shiftKey && all.length) return
    e.preventDefault()
    ;((e.shiftKey ? all.at(-1) : all[0]) ?? top).focus()
  },
  true
)

/** For a window over the page: Tab stays in it, and closing it gives the keyboard back to where it was. */
export const modal = {
  tabIndex: -1,
  ref: (el: HTMLElement | null): (() => void) | void => {
    if (!el) return
    // A shortcut that leaves a settings field first (leaveField) still goes back to that field.
    const back = outside && (!outside.left || performance.now() - outside.left < 300) ? outside.el : null
    open.push(el)
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })
    return () => {
      open.splice(open.indexOf(el), 1)
      // Whatever closed it may have put the keyboard somewhere already.
      requestAnimationFrame(() => {
        const now = document.activeElement
        if (back?.isConnected && (!now || now === document.body)) back.focus({ preventScroll: true })
      })
    }
  }
}

/**
 * For a question whose yes could change something: the question itself takes the keyboard, never its
 * yes. A screen reader reads it, Tab goes on to its buttons, and Enter or Space meant for something
 * else answers nothing.
 */
export const asks = {
  ref: focusUnlessTyping,
  tabIndex: -1,
  onKeyDown: (e: KeyboardEvent): void => {
    // Space would scroll the page away from it.
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
  }
}

/**
 * Leaves the text box you're in, so a box that saves when left (a settings field, a rename) saves
 * before a shortcut takes its page away: a box that is simply removed gets no blur. The composer
 * and the manuscript keep their own drafts and are left alone. Returns the box, to go back to.
 */
export function leaveField(): HTMLElement | null {
  const at = typingIn()
  if (!at || at.isContentEditable || at.closest('.tw-composer')) return null
  at.blur()
  return at
}

// Closing the window from inside such a box leaves it as well, so what you typed is saved.
window.addEventListener('beforeunload', () => void leaveField())
