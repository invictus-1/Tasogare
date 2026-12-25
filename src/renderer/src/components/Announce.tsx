import { useEffect, useState } from 'react'
import { useCode } from '../codeStore'
import { useStore } from '../store'
import { t } from '@/words'

/**
 * Says to a screen reader, once, that the answer you wait for is there. The answer itself is not read
 * out while it grows: you go to it when you like. Only for the chat or session that is open.
 */
export function Announce() {
  const [said, setSaid] = useState('')
  useEffect(() => {
    let clear: ReturnType<typeof setTimeout> | undefined
    const say = (): void => {
      setSaid(t('Answer finished'))
      clearTimeout(clear)
      // Empty again, so the next one is a change and is said too.
      clear = setTimeout(() => setSaid(''), 1500)
    }
    const offStream = window.twilight.onStream((e) => {
      if (e.kind === 'done' && e.node.status === 'done' && e.conversationId === useStore.getState().current?.id && useStore.getState().mode === 'chat') say()
    })
    const offCode = useCode.subscribe((now, before) => {
      if (now.current && before.current?.id === now.current.id && before.current.running && !now.current.running && useStore.getState().mode === 'code') say()
    })
    return () => {
      clearTimeout(clear)
      offStream()
      offCode()
    }
  }, [])
  return (
    <div className="unseen" role="status">
      {said}
    </div>
  )
}
