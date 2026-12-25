import { isWorld, WORLDS } from '@shared/sky'
import { themeInfo } from '@shared/themes'
import { ArtControls } from '../pixel/Backdrop'
import { followTheme, follows, pickScene, sceneChoice, setExtras, useExtras, type Extras, type Horizon, type SkyTime } from '../extras'
import { useShownTheme } from '../theme'
import { ScrollFxPicker } from './LookSettings'
import { t } from '@/words'

const SKY_TIMES: { id: SkyTime; label: string }[] = [
  { id: 'clock', label: t('Follow the clock') },
  { id: 'dawn', label: t('Dawn') },
  { id: 'day', label: t('Day') },
  { id: 'dusk', label: t('Dusk') },
  { id: 'night', label: t('Night') }
]

const HORIZONS: { id: Horizon; label: string; note: string }[] = [
  { id: 'grid', label: t('Grid'), note: t('A neon grid running toward you, the way it started.') },
  { id: 'ocean', label: t('Ocean'), note: t("A dark sea with the sun's reflection on slow swells, and a lighthouse sweeping its beam.") },
  { id: 'mountains', label: t('Mountains'), note: t('Low-poly ridges fading into mist toward the horizon.') },
  { id: 'city', label: t('City'), note: t('A skyline at dusk, with windows lighting up here and there.') },
  { id: 'dunes', label: t('Dunes'), note: t('Desert dunes catching the last light on their crests.') },
  { id: 'cyberpunk', label: t('Cyberpunk'), note: t('A pixel-art city of neon and billboards, flying cars weaving through it, all mirrored in the wet street.') },
  ...WORLDS.map(id => ({ id, label: t(themeInfo(id).name), note: t(themeInfo(id).note) })),
  { id: 'space', label: t('Space'), note: t('A colony on a cratered moon under a ringed giant: ships coming and going, a station overhead, a nebula behind it all.') }
]

const SNOW: { id: Extras['snow']; label: string }[] = [
  { id: 'winter', label: t('Snow in winter only') },
  { id: 'always', label: t('Snow any time') }
]

/** One switch with a line on exactly what it does. */
function Switch({ name, label, note, on, set }: { name: keyof Extras; label: string; note: string; on?: boolean; set?: (on: boolean) => void }) {
  const extras = useExtras()
  return (
    <div className="extras-switch">
      <label className="check">
        <input type="checkbox" checked={on ?? (extras[name] as boolean)} onChange={(e) => (set ? set(e.target.checked) : setExtras({ [name]: e.target.checked }))} />
        {label}
      </label>
      <p className="field-note">{note}</p>
    </div>
  )
}

/** Settings → Extras: the sky, small motions, celebrations and comforts, each its own switch. */
export function ExtrasSettings() {
  const extras = useExtras()
  const { sky } = extras
  const theme = useShownTheme()
  // What the sky shows now: on a painted theme with its own scene switched on, that scene.
  const horizon = sceneChoice(extras, theme)
  const painted = isWorld(theme) || extras.pixelArt
  return (
    <>
      <div className="settings-card">
        <h3 className="t-heading">{t('The sky')}</h3>
        <p className="field-note">{t('The sky behind an empty chat and above every chat.')}</p>
        <ArtControls scene={horizon} />
        <div className="tw-seg" role="radiogroup" aria-label={t('Time of day in the sky')}>
          {SKY_TIMES.map((t) => (
            <button key={t.id} role="radio" aria-checked={sky === t.id} aria-pressed={sky === t.id} onClick={() => setExtras({ sky: t.id })}>
              {t.label}
            </button>
          ))}
        </div>
        <p className="field-note">
          {sky === 'clock' ? t('Dawn, day, dusk and night as the hours pass, with a moon after dark.') : t('Held at this time of day, whatever the clock says.')}
        </p>
        <Switch
          name="themeScene"
          label={t("The theme's own scene")}
          on={follows(extras, theme)}
          set={(on) => setExtras(followTheme(extras, theme, on))}
          note={
            painted
              ? t('Follow the theme in chats, code and stories. Pick a different scene below to keep it across themes.')
              : t("On a painted theme, the sky shows that theme's picture. This theme has none, so the sky shows the scene below.")
          }
        />
        <span className="field-label extras-horizon-label">{t('Under the sky')}</span>
        <div className="tw-seg extras-horizon" role="radiogroup" aria-label={t('What stands under the sky')}>
          {HORIZONS.map((h) => (
            <button key={h.id} role="radio" data-horizon={h.id} aria-checked={horizon === h.id} aria-pressed={horizon === h.id} onClick={() => setExtras(pickScene(theme, h.id))}>
              {h.label}
            </button>
          ))}
        </div>
        <p className="field-note">{horizon === 'palette' ? t('Using this theme’s pixel artwork.') : HORIZONS.find((h) => h.id === horizon)?.note}</p>
        <Switch name="sessionSky" label={t('Night falls on a long session')} note={t("The sky at the top of a chat slowly darkens over a few hours of writing. You'd only notice if you scroll up.")} />
        <Switch name="moonPhase" label={t('The moon keeps its phase')} note={t("At night the moon shows tonight's real phase, from a thin crescent to full, instead of always being full.")} />
        <Switch name="seasons" label={t('Seasons')} note={t('Snow in winter, petals in spring, fireflies in summer, leaves in autumn, and a few special nights of the year.')} />
        <Switch name="weather" label={t('Weather')} note={t('Now and then the sky clouds over and it rains, or snows, for a while. Never over the desert, or in space.')} />
        {extras.weather && (
          <div className="tw-seg extras-snow" role="radiogroup" aria-label={t('When it snows')}>
            {SNOW.map((s) => (
              <button key={s.id} role="radio" data-snow={s.id} aria-checked={extras.snow === s.id} aria-pressed={extras.snow === s.id} onClick={() => setExtras({ snow: s.id })}>
                {s.label}
              </button>
            ))}
          </div>
        )}
        <Switch name="easterEggs" label={t('Surprises')} note={t('Sit and watch an empty chat for a while, and every so often something crosses the sky or puts on a small act below.')} />
      </div>
      <div className="settings-card">
        <h3 className="t-heading">{t('Motion')}</h3>
        <Switch name="glidingRail" label={t("The rail's highlight glides")} note={t("The mark on the section you're in slides to the one you pick.")} />
        <Switch name="touches" label={t('Small touches')} note={t("Your message lifts into place when you send it, versions slide in from the side you went, and a choice card's options fan in.")} />
        <Switch name="presses" label={t('Buttons and menus')} note={t('Buttons give a little under a click, and menus and panels rise into place.')} />
        <Switch name="moon" label={t('A moon for the spinner')} note={t('While something works, a small moon goes round instead of the plain spinner.')} />
        <Switch name="sunProgress" label={t('A sun rises while a reply streams')} note={t('A small sun rises over a horizon line under a reply as it comes in.')} />
        <Switch name="themeWipe" label={t('Sweep in a new theme')} note={t('Changing the theme sweeps the new colours down the window.')} />
      </div>
      <div className="settings-card">
        <h3 className="t-heading">{t('Celebrations')}</h3>
        <Switch name="constellations" label={t('Constellations for achievements')} note={t("An achievement's notice draws its own small constellation.")} />
        <Switch name="writingGlow" label={t('Writing milestones')} note={t('Celebrate daily and lifetime word counts. Full motion adds themed particles.')} />
      </div>
      <div className="settings-card">
        <h3 className="t-heading">{t('Comfort')}</h3>
        <Switch
          name="warmNight"
          label={t('Warmer light late at night')}
          note={t("Between midnight and 5 am, Tasogare's colours warm slightly, like a reading lamp, to be easier on your eyes. It changes nothing else.")}
        />
      </div>
      <div className="settings-card">
        <h3 className="t-heading">{t('Scroll particles')}</h3>
        <ScrollFxPicker />
      </div>
      <p className="field-note">{t('Motion set to Gentle or Off in Appearance stills all of these.')}</p>
    </>
  )
}
