import { useState } from 'react'
import { isSpace } from '@shared/sky'
import { useExtras, type Horizon } from '../extras'
import { Pumpkin, Platypus } from '../components/SkyCast'

// The painted scenes: a still picture (`.ag-world`, in tokens.css and sky.css) with a few moving parts
// laid over it, each moved by the compositor alone, and the two visitors' own act on them.

function Ship({cargo}: {cargo:boolean}) {
  return <svg viewBox="0 0 180 52" className="ag-ship">
    <path fill="#68ceff" opacity=".45" d="M70 18L0 25 70 32Z" />
    <path fill="#e1ffff" d="M74 21L20 25 74 29Z" />
    <path fill="#35466f" d="M62 16H107L96 3H113L148 22 173 28 141 36 103 37 92 44H75L82 32H62Z"/>
    <path fill="#b1d8f2" d="M63 17H117L123 13 147 20 173 28H94L85 25H63Z"/>
    <path fill="#356a99" d="M122 17L140 19 151 24H121Z"/>
    <path fill="#f9fcff" d="M63 16H108L114 19H63ZM90 25H140L104 35 71 48 83 29Z"/>
    {cargo && <path fill="#ef9562" d="M87 9H102V22H87ZM69 9H84V22H69Z"/>}
    <path stroke="#69e6ff" strokeWidth="4" d="M63 18V31M78 32V38"/>
    <path stroke="#ff987a" strokeWidth="2" d="M75 46H80M103 6H109"/>
  </svg>
}

export function World({kind}: {kind: Horizon}) {
  const {bridge}=useExtras()
  const flying=isSpace(kind)||kind==='tomorrow'
  return <>
    {kind==='genkan' && <>
      <svg className="ag-chime" viewBox="0 0 80 248" fill="none">
        <path d="M40 0V91" stroke="#372d26" strokeWidth="2"/>
        <path d="M10 126C3 62 77 62 70 126Q40 136 10 126Z" fill="#96effa66" stroke="#e5fff9" strokeWidth="2"/>
        <path d="M15 112Q19 92 30 90" stroke="#ffffff" strokeWidth="4" strokeLinecap="round"/>
        <path d="M12 120Q22 110 32 122T51 121T69 120" stroke="#167e97" strokeWidth="3"/>
        <path d="M40 106V155" stroke="#144353" strokeWidth="2"/>
        <circle cx="40" cy="130" r="5" fill="#163f5b"/>
        <path d="M27 151L53 151 52 235 26 241Z" fill="#a9f3db" stroke="#0e606e"/>
        <path d="M40 203Q37 183 50 169Q30 178 40 203Z" fill="#368c91"/>
      </svg>
      {Array.from({length:7},(_,i)=><i className="ag-leaf" key={i} style={{left:(16+i*11)+'%',animationDelay:(-i*3.6)+'s'}}/>)}
    </>}
    {flying && [0,1,2].map(i=><div key={i} className={`ag-route lane-${i}`}><Ship cargo={i===1}/></div>)}
    {kind==='marina' && bridge && <div className="ag-deck">{[0,1,2].map(i=><span key={i} className={`ag-route ag-traffic lane-${i}`}/>)}</div>}
    {['shrine','port','fuji','lanterns'].includes(kind) && <span className="ag-skiff">
      <svg viewBox="0 0 105 55"><path d="M1 35Q45 39 104 30L86 45H14Z" fill="#121221"/>
        <path d="M32 34V20H68V34M81 35V5" stroke="#191427" strokeWidth="3" fill="#ffc677"/>
        <path d="M22 21L37 12H64L77 21Z" fill="#171326"/><circle cx="81" cy="10" r="5" fill="#fff5bc"/></svg>
    </span>}
    {['lanterns','fuji','shrine','port'].includes(kind) && Array.from({length:18},(_,i)=>
      <span key={i} className="ag-drift" style={{left:`${i*31%96}%`,animationDelay:`-${i*7%16}s`,animationDuration:`${12+i%7}s`}} />)}
  </>
}

// A new draw on each mount. Each character has two possible props per setting.
export function Shenanigans({kind, squash, take}: {kind:Horizon; squash:boolean; take?:number}) {
  const [roll]=useState(()=>Math.random()<.5?0:1)
  const alt=take??roll
  const prop=isSpace(kind)?(alt?'donut':'rocket'):['marina','tomorrow','port'].includes(kind)?(alt?'toast':'board'):(alt?'umbrella':'bowl')
  const cast=(pumpkin:boolean)=>pumpkin?<Pumpkin mouth="open" />:<Platypus goggles />
  return <div className={`act ag-act ag-${prop}`} style={{'--d':'16s'} as React.CSSProperties}>
    <div className="ag-rider">
      <div className="ag-passenger">{cast(squash)}</div>
      {prop==='donut' && <svg viewBox="0 0 170 95">
        <ellipse cx="85" cy="55" rx="72" ry="28" fill="#c57440"/>
        <ellipse cx="85" cy="47" rx="73" ry="26" fill="#fb8fba"/>
        <ellipse cx="85" cy="41" rx="43" ry="12" fill="#712f54"/>
        <path d="M33 47l6 4m27 9l8-4m18 1l5 6m20-5l-5-5m22-8l6 4" stroke="#fff5bd" strokeWidth="5" strokeLinecap="round"/>
      </svg>}
      {prop==='rocket' && <svg viewBox="0 0 170 95">
        <path fill="#ffae51" d="M39 40L-38 49 39 58Z"/><path fill="#fff6b0" d="M39 43L0 49 39 54Z"/>
        <path fill="#e8645d" d="M25 13L80 40V58L24 84 37 46Z"/>
        <path fill="#ebefff" d="M32 34Q107 14 156 48Q107 81 32 61Z"/>
        <circle cx="114" cy="47" r="12" fill="#3d64aa" stroke="#a2e7ff" strokeWidth="4"/>
        <path fill="#ef727f" d="M128 34L157 48 128 62Z"/>
      </svg>}
      {prop==='board' && <svg viewBox="0 0 170 95">
        <path d="M0 29Q83 46 170 16L143 42 21 50Z" fill="#233360" stroke="#a6faff" strokeWidth="4"/>
        <path d="M45 55L14 84M120 52L87 80" stroke="#64eeff" strokeWidth="9"/>
      </svg>}
      {prop==='toast' && <svg viewBox="0 0 170 95">
        <path d="M30 66V38C0 14 60 8 85 15Q172 6 141 39V66Z" fill="#ffdf93" stroke="#b15e33" strokeWidth="9"/>
        <rect x="75" y="32" width="26" height="19" rx="3" fill="#fff5ae" transform="rotate(-12 75 32)"/>
      </svg>}
      {prop==='bowl' && <svg viewBox="0 0 170 95">
        <path d="M114 38L154 -42M124 39L175 -37" stroke="#fdc078" strokeWidth="5"/>
        <ellipse cx="85" cy="29" rx="79" ry="15" fill="#ffbd52"/>
        <path d="M6 29Q85 47 164 29Q148 96 85 80Q22 89 6 29Z" fill="#fff5dc"/>
        <path d="M14 45Q85 60 156 45" stroke="#e05348" strokeWidth="7" fill="none"/>
      </svg>}
      {prop==='umbrella' && <svg viewBox="0 0 170 95">
        <path d="M85 55V-103" stroke="#f7d888" strokeWidth="5"/>
        <path d="M0 -70Q85 -149 170 -70L133 -76 93 -65 53 -75Z" fill="#ff6857"/>
        <path d="M35 -74Q85 -142 136 -74" fill="#ffb473"/>
      </svg>}
    </div>
    <div className="ag-chaser">{cast(!squash)}</div>
  </div>
}
