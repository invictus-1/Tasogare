// How long ago something happened, the way a chat says it.

import { date, t, tn } from './words'

const time = (d: Date): string => date(d, { hour: 'numeric', minute: '2-digit' })

/** "just now", "5 min ago", "2 hours ago", "Yesterday at 9:14 PM", "Monday at 9:14 PM", "Oct 28". */
export function sentLabel(at: number, now = Date.now()): string {
  const s = Math.max(0, (now - at) / 1000)
  if (s < 45) return t('just now')
  if (s < 3600) return t('{n} min ago', { n: Math.max(1, Math.round(s / 60)) })
  const then = new Date(at)
  const today = new Date(now)
  if (s < 6 * 3600 || then.toDateString() === today.toDateString()) {
    return tn('{n} hours ago', Math.max(1, Math.round(s / 3600)), { one: '{n} hour ago' })
  }
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (then.toDateString() === yesterday.toDateString()) return t('Yesterday at {time}', { time: time(then) })
  if (s < 6 * 86400) return t('{day} at {time}', { day: date(then, { weekday: 'long' }), time: time(then) })
  return date(then, { month: 'short', day: 'numeric', year: then.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}
