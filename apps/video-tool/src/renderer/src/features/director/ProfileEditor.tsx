import {useRef,useState} from 'react'

type Props = {
  points:number[][]
  mode:'extrude'|'revolve'|'sweep'
  zh:boolean
  change:(points:number[][])=>void
  reset:()=>void
}

export function ProfileEditor({points,mode,zh,change,reset}:Props) {
  const drag=useRef<number|null>(null)
  const [selected,select]=useState(0)
  const [side,setSide]=useState(false)
  const column=side?2:0
  const lathe=mode==='revolve'
  const closed=mode==='extrude'
  const x=(p:number[])=>12+(lathe?p[column]!:(p[column]!+1)/2)*236
  const y=(p:number[])=>136-p[1]!*124
  const max=mode==='sweep'?48:64
  const active=Math.min(selected,points.length-1)
  const next=points[(active+1)%points.length]!
  const current=points[active]!
  const clamp=(n:number,lo:number,hi:number)=>Math.round(Math.min(hi,Math.max(lo,n))*1000)/1000
  const line=points.map(p=>x(p)+','+y(p)).join(' ')
  const label=lathe?(zh?'旋转轮廓':'Lathe profile'):closed?(zh?'拉伸轮廓':'Extrusion outline'):(zh?'扫掠路径':'Sweep path')
  return <div className="model-profile">
    <div><strong>{label}</strong>
      {mode==='sweep' && <button type="button" onClick={()=>setSide(!side)}>{side?(zh?'正视':'Front'):(zh?'侧视':'Side')}</button>}
      <button type="button" onClick={()=>{select(0);reset()}}>{zh?'重置':'Reset'}</button>
    </div>
    <svg viewBox="0 0 260 148" aria-label={label}
      onPointerMove={e=>{
        const i=drag.current
        const matrix=e.currentTarget.getScreenCTM()
        if(i===null||!matrix)return
        const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())
        const result=points.map(row=>[...row])
        const pt=result[i]!
        const u=(p.x-12)/236
        pt[column]=lathe?clamp(u,.01,1):clamp(2*u-1,-1,1)
        pt[1]=lathe?(i===0?0:i===points.length-1?1:
          clamp((136-p.y)/124,points[i-1]![1]!+.002,points[i+1]![1]!-.002)):clamp((136-p.y)/124,0,1)
        change(result)
      }}
      onLostPointerCapture={()=>{drag.current=null}}>
      {closed || lathe ? <polygon points={lathe?'12,136 '+line+' 12,12':line} fill="currentColor" fillOpacity=".1" stroke="currentColor"/>
        : <polyline points={line} stroke="currentColor" strokeWidth="2" fill="none"/>}
      {points.map((p,i)=><circle key={i} cx={x(p)} cy={y(p)} r={i===active?4.5:3.3}
        fill={i===active?'var(--text-primary)':'var(--text-secondary)'} stroke="var(--surface-control)"
        onPointerDown={e=>{
          drag.current=i
          select(i)
          e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId)
        }}/>)}
    </svg>
    <div><span>{zh?'拖动控制点':'Drag points'}</span>
      <button type="button" disabled={points.length>=max||(!closed&&active===points.length-1)|| (lathe&&next[1]!-current[1]!<.004)}
        onClick={()=>{
          const result=points.slice()
          result.splice(active+1,0,current.map((v,j)=>(v+next[j]!)/2))
          select(active+1)
          change(result)
        }}>{zh?'加点':'Insert'}</button>
      <button type="button" disabled={points.length<=(mode==='sweep'?2:3)||(lathe&&(active===0||active===points.length-1))}
        onClick={()=>{change(points.filter((_,i)=>i!==active));select(Math.max(0,active-1))}}>{zh?'删点':'Remove'}</button>
    </div>
  </div>
}
