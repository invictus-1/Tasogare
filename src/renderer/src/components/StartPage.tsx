import { useEffect, type ReactNode } from 'react'
import { useCode } from '../codeStore'
import { openCodeSide, openMode } from '../commands'
import { useStore } from '../store'
import { BookIcon, CodeIcon, FeatherIcon, SpeechIcon } from './Icons'
import { relativeTime } from './Sidebar'
import { t } from '@/words'

/**
 * The start page's places to go, in the room the message box will take, so the scene above stays
 * free. Nothing is opened or made until you choose.
 */
export function StartPlaces() {
  const sessions = useCode((s) => s.sessions)
  // Only the list, for the names below; opening a session waits for your choice.
  useEffect(() => void useCode.getState().refresh().catch(() => undefined), [])
  const last = (story: boolean): string | null => {
    const s = sessions.find((x) => x.story === story)
    return s ? `${s.title} · ${relativeTime(s.updatedAt)}` : null
  }
  const places: { id: string; icon: ReactNode; name: string; note: string; go: () => void }[] = [
    { id: 'chat', icon: <SpeechIcon size={19} />, name: t('Chat'), note: t('Start a new one'), go: () => void useStore.getState().newChat() },
    { id: 'story', icon: <BookIcon size={19} />, name: t('Story'), note: last(true) ?? t('Write in your story’s folder'), go: () => void openCodeSide(true) },
    { id: 'code', icon: <CodeIcon size={19} />, name: t('Code'), note: last(false) ?? t('Work in a project folder'), go: () => void openCodeSide(false) },
    { id: 'write', icon: <FeatherIcon size={19} />, name: t('Writing'), note: t('Your documents'), go: () => openMode('write') }
  ]
  return (
    <nav className="start-page" aria-label={t('Where to go')}>
      <div className="start-places">
        {places.map((p) => (
          <button key={p.id} className="start-place" data-place={p.id} title={p.note} onClick={p.go}>
            <span className="start-icon">{p.icon}</span>
            <span className="start-words">
              <b>{p.name}</b>
              <small>{p.note}</small>
            </span>
          </button>
        ))}
      </div>
    </nav>
  )
}
