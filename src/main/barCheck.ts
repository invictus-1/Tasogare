// What's wrong with the bar under the message box in Code and Story mode, read from the page, as
// the two sets of checks that photograph it at several widths both ask. Every row starts at the
// same left edge, Send sits in the bottom right corner, and what the session has used is under the box.

/** Runs in the page and gives a line for each fault; none when it's tidy. `rows` is the most it may take. */
export const barFaults = (rows: number): string => `(() => {
  const out = []
  const box = document.querySelector('.code-view .tw-composer'), bar = box.querySelector('.tw-composer-bar'), used = document.querySelector('.code-view .code-usage')
  const b = bar.getBoundingClientRect()
  const lines = []
  for (const el of bar.querySelectorAll('button, select, .story-paid')) {
    const r = el.getBoundingClientRect()
    if (!r.width) continue
    const line = lines.find((l) => Math.abs(l.middle - (r.top + r.bottom) / 2) < 6)
    if (line) line.left = Math.min(line.left, r.left)
    else lines.push({ middle: (r.top + r.bottom) / 2, left: r.left })
  }
  if (lines.length > ${rows}) out.push(innerWidth + ': ' + lines.length + ' rows')
  for (const l of lines) if (Math.abs(l.left - b.left) > 2) out.push(innerWidth + ': a row starts ' + Math.round(l.left - b.left) + ' in')
  const send = bar.querySelector('.tw-send').getBoundingClientRect()
  if (Math.abs(send.right - b.right) > 2 || Math.abs(send.bottom - b.bottom) > 3) out.push(innerWidth + ': Send is out of its corner')
  for (const t of bar.querySelectorAll('.chip-text')) if (t.scrollWidth > t.clientWidth + 1) out.push(innerWidth + ': ' + t.textContent + ' is cut')
  const u = used.getBoundingClientRect(), under = box.getBoundingClientRect()
  if (bar.contains(used) || u.top < under.bottom || u.bottom > innerHeight || used.scrollWidth > used.clientWidth + 1) out.push(innerWidth + ': what was used is out of place')
  return out
})()`

/** Puts a second account's name in the badge, as it reads with two accounts, or takes it out again. */
export const namedAccount = (on: boolean): string =>
  on
    ? `(() => { const who = document.createElement('span'); who.className = 'chip-who test-who'; who.textContent = 'Second Account · '; document.querySelector('.code-view .story-paid .chip-text')?.prepend(who) })()`
    : `document.querySelector('.test-who')?.remove()`
