import { useId, type ReactElement } from 'react'

/**
 * The app icon, the Moon quill, as `build/icon.svg` and `build/small.svg` draw it: the full drawing
 * with its stars, or the small one, with a bolder line, for places under 32 pixels. Its colours are
 * its own, so it looks the same on every theme.
 */
export function AppIcon({ small = false, className }: { small?: boolean; className?: string }): ReactElement {
  // Each copy names its own gradients, so two on one page never borrow each other's.
  const id = `icon${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const url = (name: string): string => `url(#${id}-${name})`
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-tile`} x2="0" y2="1">
          <stop stopColor="#343273" />
          <stop offset="1" stopColor="#100e2a" />
        </linearGradient>
        <linearGradient id={`${id}-quill`} x2="0" y2="1">
          <stop stopColor="#ffc0a3" />
          <stop offset="1" stopColor="#a88bff" />
        </linearGradient>
        <linearGradient id={`${id}-moon`} x2="0" y2="1">
          <stop stopColor="#fff4ab" />
          <stop offset="1" stopColor="#eda337" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill={url('tile')} />
      {!small && <rect x=".65" y=".65" width="62.7" height="62.7" rx="13.5" fill="none" stroke="#ffffff" strokeOpacity=".24" strokeWidth="1.3" />}
      <path fill={url('moon')} d="M32 6C1 5-7 55 30 57Q47 57 53 43C21 62 5 20 32 6Z" />
      <path fill={url('quill')} d="M22 44Q22 16 55 7L52 20L44 25L51 24Q42 43 22 44Z" />
      <path d="M20 48L44 20" fill="none" stroke="#241940" strokeWidth={small ? 3 : 2.2} strokeLinecap="round" strokeLinejoin="round" />
      {!small && (
        <>
          <path fill="#ffdb78" transform="translate(37 9) scale(0.8)" d="M0-5Q.6-.7 5 0Q.6.7 0 5Q-.6.7-5 0Q-.6-.7 0-5" />
          <path fill="#fff3d9" transform="translate(55 35) scale(0.8)" d="M0-5Q.6-.7 5 0Q.6.7 0 5Q-.6.7-5 0Q-.6-.7 0-5" />
          <path fill="#ffdb78" transform="translate(47 53) scale(0.6)" d="M0-5Q.6-.7 5 0Q.6.7 0 5Q-.6.7-5 0Q-.6-.7 0-5" />
        </>
      )}
    </svg>
  )
}
