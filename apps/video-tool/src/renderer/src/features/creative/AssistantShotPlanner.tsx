import {useCallback, useEffect, useRef, useState} from 'react'
import type {CanvasWorkerResult, CanvasWorkerScope} from '../../../../shared/creative/canvasWorker'
import type {CreativeApi} from '../../../../shared/creative/contracts'
import type {StoryboardPlanChoices, StoryboardShotPlanReceipt} from '../../../../shared/creative/storyboardPlan'
import {navigateWorkspace} from '../../app/workspaceNavigation'
import type {CreativeObjectOpener} from './creativeObjectNavigation'
import {CanvasPlans} from './CanvasPlans'
import {StoryboardPlanPicker} from './StoryboardPlanPicker'

const flush = async () => { await navigateWorkspace(()=>{}) }
type Props = CanvasWorkerScope & {api:CreativeApi;language:'zh'|'en';locked:boolean;open:boolean;onOpen:CreativeObjectOpener}

/** Explicit, read-only planning before text inference, media uploads or graph edits. */
export function AssistantShotPlanner({api,language,locked,open,onOpen,...scope}: Props) {
  const zh = language === 'zh'
  const [choices,setChoices]=useState<StoryboardPlanChoices>()
  const [order,setOrder]=useState<string[]>([])
  const [group,setGroup]=useState<StoryboardShotPlanReceipt>()
  const [parent,setParent]=useState<string>()
  const [workerState,setWorkerState]=useState<'pending'|'ready'|'review'|'stopped'>()
  const [frozen,setFrozen]=useState(false)
  const holding=useRef(false)
  const onFrozen=useCallback((value:boolean)=>{holding.current=value;setFrozen(value)},[])
  const [error,setError]=useState(false)
  const [refresh,setRefresh]=useState(0)
  const card=useRef<HTMLElement>(null)
  const {projectId,sessionId,boardId,selectionRevision}=scope
  useEffect(()=>{
    if(!open||holding.current)return
    let active=true
    setChoices(undefined);setGroup(undefined);setError(false)
    const read = async()=>{
      const target={projectId,sessionId,boardId,selectionRevision}
      const [list,worker]=await Promise.all([api.creative({...target,type:'storyboardPlan',action:'list'}),api.creative({...target,type:'canvasWorker',action:'list'})])
      if(!active)return
      const data=list.result as StoryboardPlanChoices, jobs=worker.result as CanvasWorkerResult
      if(list.error||worker.error||data.boardId!==boardId||jobs.boardId!==boardId||jobs.sessionId!==sessionId||jobs.projectId!==projectId||
        jobs.selectionRevision!==selectionRevision||jobs.workflowRevision!==data.workflowRevision)throw new Error()
      const images=data.references.filter(r=>r.kind==='image')
      setChoices(data)
      setOrder(old=>old.length && old.every(id=>images.some(r=>r.nodeId===id)) ? old : images.length===3 ? images.map(r=>r.nodeId) : [])
      const candidates=jobs.workers.filter(w=>!w.historical && (!parent || w.shotParentTurnId===parent))
      const ready=candidates.find(w=>w.state==='succeeded' && w.batch?.storyboardGroup?.current)?.batch?.storyboardGroup
      setGroup(ready)
      const state=candidates[0]?.state
      setWorkerState(!parent ? undefined : ready ? 'ready' : state==='failed'||state==='cancelled' ? 'stopped' :
        jobs.takenOver || state==='reconciliation_required'||state==='succeeded'||state==='waiting_user'||state==='paused' ? 'review' : 'pending')
    }
    void read().catch(()=>{if(active)setError(true)})
    return ()=>{active=false}
  },[api,projectId,sessionId,boardId,selectionRevision,open,refresh,parent])
  useEffect(()=>{if(open)card.current?.scrollIntoView({block:'nearest'})},[open,choices])
  const images=choices?.references.filter(r=>r.kind==='image')??[]
  return <>
    {(open || frozen) && <section style={open?undefined:{display:'none'}} ref={card} className="creative-intent-card assistant-shot-plan">
      <div className="creative-intent-actions">
        <strong>{zh?'三镜短片 · 本地计划':'Three-shot short · Local plan'}</strong>
        <button type="button" className="ghost-button" disabled={locked || frozen} onClick={()=>setRefresh(n=>n+1)}>{zh?'核对分镜与委派':'Refresh shots and delegation'}</button>
        <button type="button" className="ghost-button" disabled={locked} onClick={()=>onOpen('task',boardId,projectId)}>{zh?'打开画板':'Open board'}</button>
      </div>
      {error ? <small role="alert">{zh?'无法核对本板，请刷新。':'Cannot verify this board. Refresh to retry.'}</small> : !choices ? <small>{zh?'正在读取画板…':'Reading board…'}</small> : <>
        <small>{zh?'按镜头顺序勾选本板的三张图片。查看计划不会发起模型请求。':'Pick three board images in shot order. Viewing the plan makes no model requests.'}</small>
        {images.length<3 && <p>{zh?`还需添加 ${3-images.length} 张图片到画板。`:`Add ${3-images.length} more image(s) to the board.`}</p>}
        {images.map(({nodeId,label})=><label key={nodeId}><input type="checkbox" checked={order.includes(nodeId)}
          disabled={locked || frozen || !!parent || (order.length===3 && !order.includes(nodeId))}
          onChange={()=>setOrder(old=>old.includes(nodeId)?old.filter(id=>id!==nodeId):[...old,nodeId])}/>{label || nodeId}</label>)}
        {order.length===3 && <ol>{order.map((id,i)=><li key={id}>{images.find(r=>r.nodeId===id)?.label || id} · {i===1 ?
          (zh?'先在 3D 导演台预演，确认后采用并加入本镜参考。':'Review the 3D rehearsal before adopting it as an additional reference.') :
          (zh?'全能参考，5 秒':'Omni reference, 5 s')}</li>)}</ol>}
        <p>{zh?'选定分镜本和三行，可委派画板助手同时挂入原作。预检上传范围，另行批准最多 3 次视频生成。制作 2 秒片头，选片后剪辑导出。未知回执保留空位，不重发。':
          'Choose three rows. The Canvas agent can attach the storyboard for you. Review uploads before approving up to 3 video calls. Make a 2 s intro, select clips and export the edit. Leave unresolved shots empty without retrying.'}</p>
        {workerState && <output role="status">{workerState==='ready' ? (zh?'三镜已绑定。请在下方预检，尚未发起生成。':'Three shots bound. Review below before generation.') :
          workerState==='stopped' ? (zh?'委派已停止。请检查画板工作记录。':'Delegation stopped. Check the Canvas work log.') :
          workerState==='review' ? (zh?'请回画板核对当前工作和修订。':'Review the current work and revision on the board.') :
          (zh?'尚未取得本次委派回执。请核对分镜与委派，不要重复提交。':'No receipt for this delegation yet. Refresh rather than resubmitting.')}</output>}
        {parent ? <button type="button" className="ghost-button" disabled={locked} onClick={()=>{setGroup(undefined);setParent(undefined);setWorkerState(undefined)}}>
          {zh?'另选一组三镜（不会取消已委派工作）':'Choose another group (does not cancel work)'}</button> :
        <StoryboardPlanPicker onFrozen={onFrozen} onDelegated={setParent} key={JSON.stringify([order,choices.workflowRevision])} {...scope} language={language} api={api} locked={locked} flush={flush}
          initialReferences={order.length===3?order:[]} onGroup={setGroup}/>}
      </>}
    </section>}
    <CanvasPlans {...scope} api={api} language={language} locked={locked} onOpen={onOpen}
      {...(open && group ? {group,selection:{ids:[],revision:group.graphRevision,flush}} : {})}/>
  </>
}
