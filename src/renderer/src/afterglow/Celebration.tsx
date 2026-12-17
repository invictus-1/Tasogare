import { createPortal } from 'react-dom'
import { useMotion } from '../look'

// Small 16-unit silhouettes. Each built-in palette has its own motif.
const motifs: Record<string, string> = {
  twilight: 'M8 0L10 6L16 8L10 10L8 16L6 10L0 8L6 6Z',
  ultraviolet: 'M8 1L15 8L8 15L1 8ZM8 5L5 8L8 11L11 8Z',
  phosphor: 'M2 2H14V5H2ZM4 7H12V10H4ZM6 12H10V15H6Z',
  nightshade: 'M8 2Q8 10 15 3Q16 15 8 15Q0 15 1 3Q8 10 8 2',
  ember: 'M8 0Q4 8 2 6Q0 16 8 16Q17 15 13 5L10 9Z',
  midnight: 'M11 1A7 7 0 1 0 15 11Q4 13 11 1',
  synthwave: 'M1 15L8 1L15 15ZM5 12H11L8 6Z',
  aurora: 'M1 4Q5 0 9 6T15 5V11Q13 16 8 10T1 11Z',
  campfire: 'M8 0L11 9L15 10L8 16L1 10L5 9Z',
  moonlit: 'M8 1A7 7 0 1 1 7.9 1',
  snow: 'M7 0H9V6L14 3L15 5L10 8L15 11L14 13L9 10V16H7V10L2 13L1 11L6 8L1 5L2 3L7 6Z',
  wisteria: 'M8 15Q-3 7 5 1L8 4L11 1Q19 7 8 15',
  rain: 'M8 0Q-3 16 8 16Q19 16 8 0',
  orbit: 'M3 13Q2 3 15 1Q13 14 3 13M1 15L1 11L5 15Z',
  rings: 'M2 8A6 6 0 1 0 14 8A6 6 0 1 0 2 8M0 10L16 4V6L0 12Z',
  starsea: 'M8 0L10 5L16 6L12 10L13 16L8 13L3 16L4 10L0 6L6 5Z',
  marina: 'M1 11H15L12 15H4ZM7 1L1 10H7ZM9 3V10H15Z',
  tomorrow: 'M1 14V7H5V14ZM6 14V1H10V14ZM11 14V4H15V14Z',
  fuji: 'M8 16Q-3 10 3 1L7 3L10 0Q18 9 8 16',
  shrine: 'M0 1H16V4H13V15H11V8H5V15H3V4H0ZM5 4V6H11V4Z',
  lanterns: 'M5 0H11V2H5ZM3 3Q0 8 3 12H13Q16 8 13 3ZM6 13H10V16H6Z',
  genkan: 'M1 15Q1 2 15 1Q14 14 1 15L10 6Z',
  port: 'M1 2H6V5H10V2H15V10H12V13H10V15H6V13H4V10H1Z',
  arcade: 'M6 0H10V5H15V10H10V15H6V10H1V5H6Z',
  contrast: 'M1 8L4 5L7 9L13 1L16 4L7 15Z'
}
export function Celebration({ message }: { message: string }) {
  const theme = document.documentElement.dataset.theme ?? 'twilight'
  const motion = useMotion()
  const moving = motion === 'full' && theme !== 'contrast'
  return createPortal(
    <div className="ag-celebrate" data-mode={motion} role="status">
      <strong>{message}</strong>
      {moving &&
        Array.from({ length: 24 }, (_, j) => (
          <svg
            key={j}
            aria-hidden="true"
            viewBox="0 0 16 16"
            style={
              {
                left: j * 4 + 2 + '%',
                animationDelay: ((j * 47) % 11) * 0.071 + 's',
                '--drift': ((j * 71) % 99) - 50 + 'px',
                '--rise': -(85 + ((j * 37) % 137)) + 'px',
                '--turn': (j % 2 ? 1 : -1) * (15 + j * 4) + 'deg'
              } as React.CSSProperties
            }
          >
            <path fill="currentColor" fillRule="evenodd" d={motifs[theme] ?? motifs.twilight} />
          </svg>
        ))}
    </div>,
    document.body
  )
}
