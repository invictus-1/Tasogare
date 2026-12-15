// Chat and Code are one tab since 2.5: its button opens the side you were on last, and a switch at
// the top of its sidebar goes between them. The checks reach either side the way a person would:
// through the tab's button when they're elsewhere, then the switch. Each is one statement to put
// into the page's code; a click there is handled before it returns, so the switch is in place for
// the second step.

const tab = `(document.querySelector('[data-side]') || document.querySelector('.rail-item[data-mode="chat"]')?.click())`

/** Goes to the chat side of the Chat tab. */
export const TO_CHAT = `void (${tab}, document.querySelector('[data-side="chat"]')?.click())`

/** Goes to the Code side of the Chat tab. */
export const TO_CODE = `void (${tab}, document.querySelector('[data-side="code"]')?.click())`
