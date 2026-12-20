import { useEffect, useRef, useState } from 'react'
import { clockTime, isSpace, isWorld, moonPhase, seasonFor, weatherFor, type Weather } from '@shared/sky'
import { World, Shenanigans } from '../afterglow/World'
import { sceneChoice, useExtras, type SceneChoice, type Horizon, type SkyTime } from '../extras'
import { useShownTheme } from '../theme'
import { Backdrop, useSkyMotion } from '../pixel/Backdrop'
import { isScenic } from '../pixel/scenes'
import { actFor, PeekingPlatypus, peeksBehind } from './SkyActs'
import { HorizonScene, Meteors } from './Horizons'
import balloon from '../assets/sky/balloon.webp'
import lighthouse from '../assets/sky/lighthouse.webp'
import platypus from '../assets/sky/platypus.webp'
import platypusRun from '../assets/sky/platypus-run.webp'
import platypusTrot from '../assets/sky/platypus-trot.webp'
import ufo from '../assets/sky/ufo.webp'
import whale from '../assets/sky/whale.webp'

// When this session began, for the sky that drifts toward night over a long one.
const sessionStart = Date.now()

/** The sky's time of day, kept current while it's on screen (checked once a minute). */
function useSkyTime(): Exclude<SkyTime, 'clock'> {
  const { sky } = useExtras()
  const [now, setNow] = useState(() => clockTime())
  useEffect(() => {
    if (sky !== 'clock') return
    const timer = setInterval(() => setNow(clockTime()), 60_000)
    return () => clearInterval(timer)
  }, [sky])
  return sky === 'clock' ? now : sky
}

// The rare things that cross the sky if you sit and watch, in turn: the UFO, the whale, the
// platypus and the pumpkin first, then the rest. On the grid and the mountains the UFO, whale and
// platypus are low-poly renders from Blender, loops that load only when one appears; on the other
// scenes, and for the pumpkin everywhere, they act out a scene of their own (SkyActs).
const EGGS = ['ufo', 'whale', 'platypus-trot', 'pumpkin', 'comet', 'balloon', 'lighthouse', 'satellite', 'lantern'] as const
export type Egg = (typeof EGGS)[number] | 'platypus'
const ART: Partial<Record<Egg, string>> = { ufo, whale, balloon, lighthouse, platypus, 'platypus-trot': platypusTrot }
const STAYS: Record<Egg, number> = { ufo: 14_000, whale: 20_000, comet: 6_000, balloon: 16_000, lighthouse: 15_000, satellite: 14_000, lantern: 14_000, platypus: 4_200, 'platypus-trot': 18_000, pumpkin: 16_000 }
// Test runs can call up one visitor straight away (to look at an act).
const forced = (): Egg | null => {
  try {
    return location.hash === '#e2e' ? (localStorage.getItem('twilight.e2eEgg') as Egg | null) : null
  } catch {
    return null
  }
}
// And test runs can set the weather.
const forcedWeather = (): Weather | null => {
  try {
    return location.hash === '#e2e' ? (localStorage.getItem('twilight.e2eWeather') as Weather | null) : null
  } catch {
    return null
  }
}
// Phosphor's visitor takes turns: a peek over the horizon, then a stroll along it.
const PLATYPUS: Egg[] = ['platypus', 'platypus-trot']
// Test runs (opened at #e2e) don't sit for 45 seconds.
const QUIET = location.hash === '#e2e' ? 1_200 : 45_000

/**
 * After a while with no keys or pointer, one of them crosses once; then it waits for the next quiet
 * spell. Moving clears the sky, except for Phosphor's own visitor: a small platypus that peeks over
 * the horizon now and then, and ducks out of sight the moment you move.
 */
function useEasterEgg(watching: boolean, horizon: Horizon): { name: Egg; ducking: boolean } | null {
  const [egg, setEgg] = useState<{ name: Egg; ducking: boolean } | null>(null)
  // `ducking` is the platypus spotted: the peeking one drops out of sight, the strolling one bolts.
  useEffect(() => {
    if (!watching) return
    let quiet: ReturnType<typeof setTimeout>
    let shown = 0
    let current: Egg | null = null
    const show = (name: Egg | null, ducking = false): void => {
      current = name
      setEgg(name ? { name, ducking } : null)
    }
    const wait = (): void => {
      clearTimeout(quiet)
      quiet = setTimeout(() => {
        // In Phosphor, every other visitor is the platypus.
        const phosphor = document.documentElement.dataset.theme === 'phosphor'
        const name: Egg = forced() ?? (phosphor && shown % 2 === 0 ? PLATYPUS[(shown / 2) % 2] : EGGS[Math.floor(shown / (phosphor ? 2 : 1)) % EGGS.length])
        shown++
        show(name)
        quiet = setTimeout(() => (show(null), wait()), actFor(name, horizon)?.ms ?? STAYS[name])
      }, QUIET)
    }
    const stir = (): void => {
      // Phosphor's own platypus ducks or bolts when spotted; an act just ends, like the others.
      if (current === 'platypus' || (current === 'platypus-trot' && !isWorld(horizon) && !actFor(current, horizon))) {
        // Spotted: down it goes, quick, or off at a sprint; then it's gone.
        clearTimeout(quiet)
        show(current, true)
        quiet = setTimeout(() => (show(null), wait()), current === 'platypus' ? 260 : 2_200)
        return
      }
      if (current) show(null)
      wait()
    }
    wait()
    window.addEventListener('pointermove', stir, { passive: true })
    window.addEventListener('keydown', stir)
    return () => {
      clearTimeout(quiet)
      window.removeEventListener('pointermove', stir)
      window.removeEventListener('keydown', stir)
      // A visitor out when the watch ends (motion turned down, another scene) leaves with it.
      setEgg(null)
    }
  }, [watching, horizon])
  return egg
}

/** The weather for this spell (rolled again each minute, so it turns when a spell ends). */
function useWeather(on: boolean, horizon: Horizon, snow: 'winter' | 'always'): Weather {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [on])
  const test = forcedWeather()
  if (test) return test
  return on ? weatherFor(now, horizon, snow) : 'clear'
}

/** Rain or snow: layers of streaks or flakes falling at different speeds, in front of the scene. */
function SkyWeather({ kind }: { kind: Exclude<Weather, 'clear'> }) {
  return (
    <div className={`sky-weather is-${kind}`} data-weather={kind}>
      {kind === 'rain' && <span className="wx-gloom" />}
      {kind === 'rain' && <span className="wx-flash" />}
      <span className="wx-layer is-far" />
      <span className="wx-layer is-mid" />
      <span className="wx-layer is-near" />
    </div>
  )
}

/** One visitor in the sky. The strolling platypus, when spotted, bolts: its walk sped up ninefold from wherever it is. */
function SkyEgg({ name, spotted, horizon, take }: { name: Egg; spotted: boolean; horizon: Horizon; take?: number }) {
  const el = useRef<HTMLSpanElement>(null)
  const act = actFor(name, horizon)
  const bolting = spotted && name === 'platypus-trot'
  useEffect(() => {
    if (bolting) el.current?.getAnimations().forEach((a) => (a.playbackRate = 9))
  }, [bolting])
  const art = bolting ? platypusRun : ART[name]
  // On a painted scene the pumpkin and the platypus have an act together, with one of two props.
  if (isWorld(horizon) && (name === 'pumpkin' || name === 'platypus-trot')) return <Shenanigans kind={horizon} squash={name === 'pumpkin'} take={take} />
  if (act) return <act.Scene />
  if (name === 'platypus') return <PeekingPlatypus spotted={spotted} horizon={horizon} />
  return (
    <span ref={el} className={`sky-egg sky-egg-${name} ${spotted ? 'is-ducking' : ''}`}>
      {name === 'lighthouse' && <span className="sky-sweep" />}
      {Array.from({ length: 7 }, (_, i) => (
        <i key={i} className="ag-trail" style={{ animationDelay: `${-0.28 * i}s`, '--lift': `${((i * 37) % 70) - 35}px` } as React.CSSProperties} />
      ))}
      {art && <img src={art} alt="" draggable={false} />}
    </span>
  )
}

/** The moon's dark side tonight, as a picture the sky masks its shade with (extras.css): the limb
 *  on one side, the edge of the light on the other. Nothing when the moon is as good as full. */
function moonShade(): string | null {
  const { lit, waxing } = moonPhase()
  // Never quite gone: the thinnest crescent stays, so there is always a moon to find.
  const k = Math.max(0.08, lit)
  if (k > 0.97) return null
  const rx = (Math.abs(1 - 2 * k) * 50).toFixed(1)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><filter id="f"><feGaussianBlur stdDeviation="1.2"/></filter><path filter="url(#f)" d="M50 0A50 50 0 0 0 50 100A${rx} 50 0 0 ${k < 0.5 ? 0 : 1} 50 0Z"${waxing ? '' : ' transform="matrix(-1 0 0 1 100 0)"'}/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

/**
 * The sky behind an empty chat and above every chat, drawn retro: a deep field of stars and a band
 * of the galaxy, a striped sun on the horizon and a glowing grid running toward you. It follows
 * the clock (dawn, day, dusk, night) unless held at one time in Extras. The field is one static
 * SVG, so it costs a single paint; the few things that move are transforms and stop under Gentle
 * and Off motion. `watch` is the empty chat, where surprises may cross if you sit and look;
 * `session` is the top of a chat, which darkens toward night over a long session; `preview` is the
 * scene preview in Settings, with a visitor called up at once.
 */
export function EmptySky({
  watch = false,
  session = false,
  preview
}: {
  watch?: boolean
  session?: boolean
  preview?: { scene: SceneChoice; guest?: Egg; take?: number }
}) {
  const saved = useExtras()
  const theme = useShownTheme()
  const choice = preview?.scene ?? sceneChoice(saved, theme)
  const horizon = choice === 'palette' ? (saved.pixelArt ? 'grid' : saved.horizon) : choice
  const art = choice === 'palette' && saved.pixelArt ? theme : horizon
  const full = saved.pixelArt || isScenic(art)
  const extras = { ...saved, horizon }
  const time = useSkyTime()
  // Visitors and their acts are movement: none under Gentle or Off.
  const moving = useSkyMotion()
  const idle = useEasterEgg(!preview && watch && extras.easterEggs && moving, extras.horizon)
  const egg = preview?.guest && moving ? { name: preview.guest, ducking: false } : idle
  const eggKey = egg?.name
  // Acts, and the peeking platypus, play in front of the scene; the rest cross the sky behind it.
  const peekBehind = egg?.name === 'platypus' && peeksBehind(extras.horizon)
  const onStage = !!egg && (isWorld(extras.horizon) || !!actFor(egg.name, extras.horizon) || (egg.name === 'platypus' && !peekBehind))
  const weather = useWeather(extras.weather, extras.horizon, extras.snow)
  const season = extras.seasons && !isSpace(extras.horizon) ? seasonFor() : null
  // Up to most of the way to night over three hours.
  const late = session && extras.sessionSky ? Math.min(0.75, (Date.now() - sessionStart) / (3 * 60 * 60 * 1000)) : 0
  // Tonight's phase, when the moon keeps it: the shape of its dark side.
  const shade = extras.moonPhase && time === 'night' ? moonShade() : null
  const style = {
    ...(late ? { '--session-night': late.toFixed(2) } : {}),
    ...(shade ? { '--moon-shade': shade } : {})
  } as React.CSSProperties
  return (
    <div
      className="empty-sky is-retro"
      data-sky={time}
      data-horizon={extras.horizon}
      data-moon={shade ? 'phase' : undefined}
      aria-hidden="true"
      style={style}
    >
      {(isWorld(horizon) || full) && <span className="ag-world" data-world={art} />}
      {!full && (
        <>
          <span className="empty-galaxy" />
          <svg className="empty-field" viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid slice">
            {/* The galaxy's own dust of stars, thick along its band. */}
            {DUST.map((s, i) => (
              <circle key={`d${i}`} cx={s.x} cy={s.y} r={s.r} className="empty-dot empty-dot-ink" opacity={s.o} />
            ))}
            {FIELD.map((s, i) => (
              <g key={i}>
                {/* The brightest have a soft halo, as a bright star does through air. */}
                {s.r > 1.5 && <circle cx={s.x} cy={s.y} r={s.r * 3.2} className={`empty-dot empty-dot-${s.tone}`} opacity={s.o * 0.16} />}
                <circle cx={s.x} cy={s.y} r={s.r} className={`empty-dot empty-dot-${s.tone}`} opacity={s.o} />
              </g>
            ))}
          </svg>
          {STARS.map((s, i) => (
            <span
              key={i}
              className={`empty-star ${s.big ? 'is-big' : ''} ${s.flare ? 'is-flare' : ''} ${s.tint}`}
              style={{ left: `${s.x}%`, top: `${s.y}%`, animationDelay: `${s.d}s`, animationDuration: `${s.t}s` }}
            />
          ))}
          {moving && <Meteors />}
        </>
      )}
      {full && <Backdrop art={art} scene={horizon} theme={theme} moving={moving} />}
      {season && (
        <div className={`sky-season sky-${season}`}>
          {SEASON.map((p, i) => (
            <span key={i} style={{ left: `${p.x}%`, animationDelay: `${p.d}s`, animationDuration: `${p.t}s` }} />
          ))}
        </div>
      )}
      {/* A visitor crossing the sky goes behind the sun and the scene; an act plays in front of them. */}
      {egg && !onStage && !peekBehind && (
        <SkyEgg take={preview?.take} key={eggKey} name={egg.name} spotted={egg.ducking} horizon={extras.horizon} />
      )}
      {!full && (
        <>
          <span className="empty-sun" />
          <span className="empty-horizon" />
        </>
      )}
      {/* Peeking from behind a peak or a dune: in front of the sun, behind the scene. */}
      {egg && peekBehind && <SkyEgg take={preview?.take} key={eggKey} name={egg.name} spotted={egg.ducking} horizon={extras.horizon} />}
      {!full && (
        <>
          {isWorld(horizon) ? <World kind={horizon} /> : <HorizonScene kind={horizon} time={time} />}
          <Backdrop art={art} scene={horizon} theme={theme} moving={moving} />
        </>
      )}
      {egg && onStage && <SkyEgg take={preview?.take} key={eggKey} name={egg.name} spotted={egg.ducking} horizon={extras.horizon} />}
      {weather !== 'clear' && <SkyWeather kind={weather} />}
      {late > 0 && <span className="sky-late" />}
    </div>
  )
}

// Fixed, scattered places, the same every time: a small seeded generator, so the sky never shifts
// between visits and nothing random runs at render.
function seeded(seed: number): () => number {
  let t = seed
  return () => {
    t = (t + 0x6d2b79f5) | 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}
const rand = seeded(1987)
// Thinner toward the horizon (y 0–600 is the sky above it), as a real sky looks through more air.
const FIELD = Array.from({ length: 220 }, () => {
  const y = Math.pow(rand(), 1.4) * 560
  const size = rand()
  return {
    x: Math.round(rand() * 1000 * 10) / 10,
    y: Math.round(y * 10) / 10,
    r: size > 0.97 ? 1.6 : size > 0.85 ? 1.1 : 0.6,
    o: Math.round((0.25 + rand() * 0.6) * (1 - y / 900) * 100) / 100,
    tone: rand() > 0.88 ? (rand() > 0.5 ? 'iris' : 'horizon') : 'ink'
  }
})
// Fainter and far more of them along the galaxy's band (which runs up to the right), thinning away from it.
const dust = seeded(2311)
const DUST = Array.from({ length: 150 }, () => {
  const x = dust() * 1000
  // Roughly a bell curve across the band, from three rolls.
  const off = (dust() + dust() + dust() - 1.5) * 90
  return { x: Math.round(x * 10) / 10, y: Math.round((212 - 0.194 * (x - 500) + off) * 10) / 10, r: dust() > 0.9 ? 0.8 : 0.45, o: Math.round((0.18 + dust() * 0.4) * 100) / 100 }
}).filter((s) => s.y > 0 && s.y < 560)
// The stars that twinkle: a few big, the brightest with flares, some faintly warm or cool.
const STARS = Array.from({ length: 26 }, (_, i) => ({
  x: (i * 37.7 + 6) % 100,
  y: (i * 23.3 + 4) % 52,
  d: (i % 9) * 0.55,
  t: 3 + (i % 5) * 0.7,
  big: i % 4 === 0,
  flare: i % 9 === 0,
  tint: i % 6 === 1 ? 'is-warm' : i % 6 === 4 ? 'is-cool' : ''
}))
// A dozen pieces of the season: where each starts across the sky, its delay and how long it takes.
const SEASON = Array.from({ length: 12 }, () => ({ x: Math.round(rand() * 96 + 2), d: Math.round(rand() * 120) / 10, t: Math.round(90 + rand() * 80) / 10 }))

