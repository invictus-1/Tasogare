import { useRef, useState } from 'react'
import { THEMES } from '@shared/themes'
import { EmptySky, type Egg } from '../components/Sky'
import { followTheme, follows, pickScene, sceneChoice, setExtras, useExtras, type SceneChoice } from '../extras'
import { ArtControls, useSkyMotion } from '../pixel/Backdrop'
import { useBackdrop } from '../look'
import { isWorld } from '@shared/sky'
import { t } from '@/words'

const visitors: [Egg, string][] = [
  ['pumpkin', t('Pumpkin')],
  ['platypus-trot', t('Platypus')],
  ['platypus', t('Peekaboo')],
  ['whale', t('Whale')],
  ['ufo', t('Flying saucer')],
  ['comet', t('Comet')],
  ['balloon', t('Balloon')],
  ['satellite', t('Satellite')],
  ['lighthouse', t('Lighthouse')],
  ['lantern', t('Lantern')]
]

const scenes: [SceneChoice, string][] = [
  ['grid', t('Grid')],
  ['ocean', t('Ocean')],
  ['mountains', t('Mountains')],
  ['city', t('City')],
  ['dunes', t('Dunes')],
  ['cyberpunk', t('Cyberpunk')],
  ['space', t('Space')]
]

/** Settings → Appearance: any scene with the theme you're on, and its visitors on call. Nothing is kept until you choose it. */
export function Studio({ theme }: { theme: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const extras = useExtras()
  const selected = sceneChoice(extras, theme)
  const painted = isWorld(theme) || extras.pixelArt
  const [open, setOpen] = useState(false)
  // Until a different scene is picked, follow style changes in the open preview.
  const [preview, setPreview] = useState<SceneChoice | null>(null)
  const scene = preview ?? selected
  const [guest, setGuest] = useState<Egg | ''>('pumpkin')
  const [run, setRun] = useState(0)
  const [take, setTake] = useState(0)
  const backdrop = useBackdrop()
  const moving = useSkyMotion()
  const duo = isWorld(scene) && (guest === 'pumpkin' || guest === 'platypus-trot')
  const saveScene = () => {
    setExtras(pickScene(theme, scene))
    ref.current?.close()
  }
  return (
    <div className="ag-studio">
      <div>
        <b>{t('Scenes & surprises')}</b>
        <p className="field-note">{t('Try a sky with this palette. Visitors appear in idle chats when Surprises is on.')}</p>
      </div>
      <ArtControls scene={selected} />
      {painted && (
        <label className="check ag-theme-scene">
          <input type="checkbox" checked={follows(extras, theme)} onChange={(e) => setExtras(followTheme(extras, theme, e.target.checked))} />
          {t("This theme's scene in the sky")}
        </label>
      )}
      <button
        className="tw-btn"
        onClick={() => {
          setPreview(null)
          setOpen(true)
          ref.current?.showModal()
        }}
      >
        {t('Preview scenes')}
      </button>
      <dialog ref={ref} aria-label={t('Scene preview')} onClose={() => setOpen(false)}>
        <div className="ag-row">
          <select
            className="ins-select"
            aria-label={t('Preview scene')}
            value={scene}
            onChange={(e) => setPreview(e.target.value as SceneChoice)}
          >
            {!isWorld(theme) && (extras.pixelArt || scene === 'palette') && <option value="palette">{t('This theme’s scene')}</option>}
            {scenes.map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
            {THEMES.filter((x) => isWorld(x.id)).map((x) => (
              <option key={x.id} value={x.id}>
                {t(x.name)}
              </option>
            ))}
          </select>
          <select
            className="ins-select"
            aria-label={t('Visitor')}
            disabled={!moving}
            value={guest}
            onChange={(e) => setGuest(e.target.value as Egg | '')}
          >
            <option value="">{t('No visitor')}</option>
            {visitors.map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </select>
          <button className="tw-btn" disabled={!moving || !guest} onClick={() => setRun(run + 1)}>
            {t('Replay')}
          </button>
          <button
            className="tw-btn"
            disabled={!moving}
            onClick={() => {
              if (duo) setTake(1 - take)
              else setGuest(visitors[(visitors.findIndex(([v]) => v === guest) + 1) % visitors.length][0])
              setRun(run + 1)
            }}
          >
            {t('Next act')}
          </button>
          <button className="tw-btn" onClick={() => ref.current?.close()}>
            {t('Close')}
          </button>
        </div>
        <div className="empty ag-stage">
          {open && <EmptySky key={scene + guest + run} preview={{ scene, guest: guest || undefined, take }} />}
        </div>
        <div className="ag-row">
          <span>
            {extras.skyPaused
              ? t('Background paused.')
              : !moving
                ? t('Full motion is needed to play visitors.')
                : backdrop.kind !== 'none'
                  ? t('Choose Theme under Background to see skies in chats.')
                  : t('Choose “Use this scene” to save the sky. Switches apply immediately.')}
          </span>
          <ArtControls scene={scene} />
          <label className="check">
            <input type="checkbox" checked={extras.easterEggs} onChange={(e) => setExtras({ easterEggs: e.target.checked })} />
            {t('Surprises')}
          </label>
          <button className="tw-btn" onClick={saveScene}>
            {t('Use this scene')}
          </button>
        </div>
      </dialog>
    </div>
  )
}
