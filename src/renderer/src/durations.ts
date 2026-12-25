import { number, t } from '@/words'

/** "3.2s": how long a reply took. */
export const took = (ms: number): string => t('{seconds}s', { seconds: number(ms / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })

/** "12s", "1m 13s": whole seconds, for something you wait for. */
export const lasted = (seconds: number): string =>
  seconds < 60 ? t('{seconds}s', { seconds }) : t('{minutes}m {seconds}s', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
