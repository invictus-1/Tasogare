import { useRef, useState } from 'react'
import { THEMES } from '@shared/themes'
import { EmptySky, type Egg } from '../components/Sky'
import { setExtras, useExtras, type Horizon } from '../extras'
import { useMotion, useBackdrop } from '../look'
import { isWorld } from '@shared/sky'

const visitors: [Egg,string][] = [['pumpkin','Pumpkin'],['platypus-trot','Platypus'],['platypus','Peekaboo'],['whale','Whale'],['ufo','Flying saucer'],['comet','Comet'],['balloon','Balloon'],['satellite','Satellite'],['lighthouse','Lighthouse'],['lantern','Lantern']]

/** Settings → Appearance: any scene with the theme you're on, and its visitors on call. Nothing is kept until you choose it. */
export function Studio({ theme }: { theme: string }) {
  const ref=useRef<HTMLDialogElement>(null)
  const extras=useExtras()
  const motion=useMotion()
  const [open,setOpen]=useState(false)
  const [scene,setScene]=useState<Horizon>(isWorld(theme)&&extras.themeScene?theme as Horizon:extras.horizon)
  const [guest,setGuest]=useState<Egg>('pumpkin')
  const [run,setRun]=useState(0)
  const [take,setTake]=useState(0)
  const backdrop=useBackdrop()
  const moving=motion==='full' && !matchMedia('(prefers-reduced-motion: reduce)').matches
  const duo=isWorld(scene) && (guest==='pumpkin'||guest==='platypus-trot')
  return <div className="ag-studio">
    <div><b>Scenes &amp; surprises</b><p className="field-note">Try a sky with this palette. Visitors appear in idle chats when Surprises is on.</p></div>
    {isWorld(theme) && <label className="check ag-theme-scene"><input type="checkbox" checked={extras.themeScene} onChange={e=>setExtras({themeScene:e.target.checked})}/>This theme's scene in the sky</label>}
    {theme==='marina' && <label className="check"><input type="checkbox" checked={extras.bridge} onChange={e=>setExtras({bridge:e.target.checked})}/>Show bridge</label>}
    <button className="tw-btn" onClick={()=>{
      setScene(isWorld(theme)&&extras.themeScene?theme as Horizon:extras.horizon)
      setOpen(true);ref.current?.showModal()
    }}>Preview scenes</button>
    <dialog ref={ref} aria-label="Scene preview" onClose={()=>setOpen(false)}>
      <div className="ag-row">
        <select className="ins-select" aria-label="Preview scene" value={scene} onChange={e=>setScene(e.target.value as Horizon)}>
          {['grid','ocean','mountains','city','dunes','cyberpunk','space'].map(v=><option key={v} value={v}>{v[0].toUpperCase()+v.slice(1)}</option>)}
          {THEMES.filter(t=>isWorld(t.id)).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select className="ins-select" aria-label="Visitor" disabled={!moving} value={guest} onChange={e=>setGuest(e.target.value as Egg)}>
          {visitors.map(([v,name])=><option key={v} value={v}>{name}</option>)}
        </select>
        <button className="tw-btn" disabled={!moving} onClick={()=>setRun(run+1)}>Replay</button>
        <button className="tw-btn" disabled={!moving} onClick={()=>{if(duo)setTake(1-take);else setGuest(visitors[(visitors.findIndex(([v])=>v===guest)+1)%visitors.length][0]);setRun(run+1)}}>Next act</button>
        <button className="tw-btn" onClick={()=>ref.current?.close()}>Close</button>
      </div>
      <div className="empty ag-stage">{open && <EmptySky key={scene+guest+run} preview={{scene,guest,take}} />}</div>
      <div className="ag-row">
        <span>{!moving?'Full motion is needed to play visitors.':backdrop.kind!=='none'?'Choose Theme under Background to see skies in chats.':'Use this scene saves the sky. Surprises saves immediately.'}</span>
        {scene==='marina' && <label className="check"><input type="checkbox" checked={extras.bridge} onChange={e=>setExtras({bridge:e.target.checked})}/>Show bridge</label>}
        <label className="check"><input type="checkbox" checked={extras.easterEggs} onChange={e=>setExtras({easterEggs:e.target.checked})}/>Surprises</label>
        <button className="tw-btn" onClick={()=>{setExtras(isWorld(theme)?{horizon:scene,themeScene:scene===theme}:{horizon:scene});ref.current?.close()}}>Use this scene</button>
      </div>
    </dialog>
  </div>
}
