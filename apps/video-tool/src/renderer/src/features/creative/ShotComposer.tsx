import { useEffect, useRef, useState } from 'react'
import type { CanvasPlanScope } from '../../../../shared/creative/canvasPlan'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import type { ShotAssemblyCommand, ShotCandidate, ShotCandidateList, ShotOriginal, ShotReceipt } from '../../../../shared/creative/shotAssembly'
import './ShotComposer.css'

type Props = CanvasPlanScope & { api: CreativeApi; language: 'zh'|'en'; locked: boolean; flush(): Promise<void> }
type Write = { action: 'assemble'|'undo'; command: ShotAssemblyCommand }
const original = ({adoptionId,contentId}: ShotCandidate): ShotOriginal => ({adoptionId,contentId})
const key = (candidate: ShotCandidate) => JSON.stringify(original(candidate))

export function ShotComposer(props: Props) {
  const { projectId,sessionId,boardId,selectionRevision } = props
  return <Composer key={JSON.stringify([projectId,sessionId,boardId,selectionRevision])} {...props}/>
}

function Composer(props: Props) {
  const { api,projectId,sessionId,boardId,selectionRevision,language,locked } = props
  const zh = language==='zh', scope = { type:'shotAssembly' as const,projectId,sessionId,boardId,selectionRevision }
  const [list,setList]=useState<ShotCandidateList>()
  const [selections,select]=useState<Record<string,string>>({})
  const [gap,setGap]=useState(5)
  const [last,setLast]=useState<ShotAssemblyCommand>()
  const [pending,setPending]=useState<Write>()
  const [status,setStatus]=useState('')
  const [busy,setBusy]=useState(false)
  const inFlight=useRef(false), live=useRef(true), current=useRef(props)
  current.current=props
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  const write=async (intent?: Write)=>{
    if (locked||inFlight.current) return
    inFlight.current=true;setBusy(true);setStatus('')
    try {
      await current.current.flush()
      if (!live.current||current.current.locked) throw new Error()
      if (!intent) {
        const response=await api.creative({...scope,action:'list'})
        const data=response.result as ShotCandidateList
        if(response.error||data?.boardId!==boardId||![data.edits,data.titles,data.videos].every(Array.isArray))throw new Error()
        setList(data)
        return
      }
      // Freeze the entire native selection before IPC. A lost reply must be
      // reconciled using the same operation, not by creating a second timeline.
      setPending(intent)
      const response=await api.creative({...scope,...intent})
      if(response.error) {
        setPending(undefined)
        setList(undefined)
        throw new Error()
      }
      const receipt=response.result as ShotReceipt
      const command=intent.command, base='assembly' in command?command.assembly:command
      if(receipt?.operationId!==command.operationId||receipt.editProjectId!==base.editProjectId||!Number.isSafeInteger(receipt.resultingRevision))throw new Error()
      setPending(undefined);setList(undefined);select({})
      if(!receipt.current){setLast(undefined);throw new Error()}
      setLast(intent.action==='undo'?undefined:command)
      setStatus(intent.action==='undo'?(zh?'已撤销本组改动。':'Group undone.'):(zh?`已写入剪辑版本 ${receipt.resultingRevision}。打开剪辑节点检查并导出。`:`Saved revision ${receipt.resultingRevision}. Open the edit node to inspect and export.`))
    } catch {setStatus(zh?'无法确认剪辑。请核对原件、选片与剪辑版本。':'Check originals, selections and edit revision.')}
    finally {inFlight.current=false;setBusy(false)}
  }
  const picker=(name:string,label:string,items:readonly ShotCandidate[],allowGap=false)=><label>{label}
    <select value={selections[name]??''} onChange={e=>select({...selections,[name]:e.target.value})}>
      <option value="">{zh?'请选择':'Choose'}</option>
      {allowGap&&<option value="gap">{zh?'预留空位':'Leave a gap'}</option>}
      {items.map(item=><option key={key(item)} value={key(item)}>{item.label} · {item.contentId.slice(0,8)}</option>)}
    </select></label>
  const edit=list?.edits.find(e=>e.editProjectId===selections.edit)
  const title=list?.titles.find(t=>key(t)===selections.title)
  const [a,b,c]=['a','b','c'].map(name=>list?.videos.find(t=>key(t)===selections[name]))
  const missing=selections.b==='gap'&&Number.isSafeInteger(gap*1000)&&gap>0&&gap<=600
  const ready=edit&&title&&a&&c&&(b||missing)
  const fill=last&&!('assembly' in last)&&'gapMs' in last.shots[1]?last:undefined
  const assemble=()=>{
    if(!edit||!title||!a||!c||(!b&&!missing))return
    void write({action:'assemble',command:{operationId:crypto.randomUUID(),editProjectId:edit.editProjectId,
      expectedRevision:edit.revision,title:original(title),shots:[original(a),b?original(b):{gapMs:gap*1000},original(c)]}})
  }
  return <details className="shot-composer">
    <summary>{zh?'片头与三镜剪辑':'Title and three shots'}</summary>
    <fieldset disabled={busy||locked}>
      <small>{zh?'在本板采用动画片头，选择视频成果，再挂入空剪辑。只使用原件，不调用模型。':'Adopt a title, select video outputs and attach an empty edit on this board. No model calls.'}</small>
      {pending?<button className="ghost-button" type="button" onClick={()=>void write(pending)}>{zh?'核对同一操作':'Reconcile original operation'}</button>:<>
        <button className="ghost-button" type="button" onClick={()=>void write()}>{zh?'读取本板选片':'Read board selections'}</button>
        {list&&(fill?<>
          {picker('b',zh?'补入镜头二':'Fill second shot',list.videos)}
          <button className="primary-button" type="button" disabled={!b} onClick={()=>b&&void write({action:'assemble',command:{operationId:crypto.randomUUID(),assembly:fill,second:original(b)}})}>{zh?'补入空位':'Fill gap'}</button>
        </>:<>
          <label>{zh?'剪辑原作':'Edit document'}<select value={selections.edit??''} onChange={e=>select({...selections,edit:e.target.value})}>
            <option value="">{zh?'请选择':'Choose'}</option>
            {list.edits.map(e=><option key={e.editProjectId} value={e.editProjectId}>{e.label} · v{e.revision}</option>)}
          </select></label>
          {picker('title',zh?'动画片头':'Title',list.titles)}
          {picker('a',zh?'镜头一':'Shot 1',list.videos)}
          {picker('b',zh?'镜头二':'Shot 2',list.videos,true)}
          {selections.b==='gap'&&<label>{zh?'空位（秒）':'Gap (seconds)'}<input type="number" min="0.001" step="0.001" max="600" value={gap} onChange={e=>setGap(Number(e.target.value))}/></label>}
          {picker('c',zh?'镜头三':'Shot 3',list.videos)}
          <button type="button" className="primary-button" disabled={!ready} onClick={assemble}>{zh?'写入空剪辑':'Assemble into empty edit'}</button>
        </>)}
        {last&&<button className="ghost-button" type="button" onClick={()=>void write({action:'undo',command:last})}>{zh?'撤销本组剪辑':'Undo this group'}</button>}
      </>}
      {status&&<small role="status">{status}</small>}
    </fieldset>
  </details>
}
