import { Camera, Film, RefreshCw } from 'lucide-react'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { DirectorApi, DirectorExport, DirectorScene, DirectorStageRequest } from '../../../../shared/workbench/director'

type Host = {api:DirectorApi; workspaceItemId:string; disabled:boolean; capture():Promise<number>; refresh(stageId:string, assetId:string):Promise<void>}
export const DirectorStageContext = createContext<Host|null>(null)
type Pending = { operationId:string; revision:number; exportId?:string; request?:DirectorStageRequest }
export function DirectorStageOutput(p:{stageId:string;sceneId:string;zh:boolean}) {
  const host = useContext(DirectorStageContext)
  return host && <Stage key={JSON.stringify([host.workspaceItemId,p.stageId,p.sceneId])} {...p} host={host}/>
}
function Stage({host,stageId,sceneId,zh}:{host:Host;stageId:string;sceneId:string;zh:boolean}) {
  const {api,workspaceItemId} = host
  const key = JSON.stringify(['director-stage',workspaceItemId,stageId,sceneId])
  const t = (cn:string,en:string)=>zh?cn:en
  const [scene,setScene] = useState<DirectorScene>()
  const [jobs,setJobs] = useState<readonly DirectorExport[]>([])
  const [frame,setFrame] = useState<number>()
  const [error,setError] = useState('')
  const [status,setStatus] = useState('')
  const [busy,setBusy] = useState(false)
  const active = useRef(false)
  const [pending,setPending] = useState<Pending|undefined>(()=>{
    try {return JSON.parse(sessionStorage.getItem(key)??'null')??undefined} catch {return undefined}
  })
  const retain = (item?:Pending)=>{
    if(item) sessionStorage.setItem(key,JSON.stringify(item))
    else sessionStorage.removeItem(key)
    setPending(item)
  }
  const shot = scene?.content.shots.find(s=>s.id===scene.content.activeShotId)
  const camera = scene?.content.cameras.find(c=>c.id===shot?.cameraId)
  const spec = scene?.content.exportPreset ?? {resolution:'720p' as const,aspect:'16:9' as const,fps:scene?.content.timeline.fps??24}
  const missing = t('场景或原件不可用，请检查导演台','Check scene and original in Director')
  useEffect(()=>{
    let live=true, epoch=0
    const load=async()=>{
      const token=++epoch
      try {
        const [doc,history]=await Promise.all([api.getDirectorScene(sceneId),api.listDirectorExports(sceneId)])
        if (!live || token!==epoch) return
        if (doc.id!==sceneId || doc.deletedAt) throw new Error()
        setScene(doc)
        setJobs(history.filter(job=>job.sceneId===sceneId))
      } catch {if(live && token===epoch) setError(missing)}
    }
    void load()
    const off=api.onDirectorChanged(id=>{if(id===sceneId) void load()})
    return ()=>{live=false;off()}
  },[sceneId,api,missing])

  async function run(kind?:DirectorExport['kind'], historical?:DirectorExport) {
    if(active.current || host.disabled) return
    active.current=true
    setBusy(true);setError('')
    let token=pending
    try {
      let job:DirectorExport
      if(token) {
        job=token.exportId ? await api.getDirectorExport(token.exportId) : await api.lookupDirectorRender(token.operationId)
        if(token.exportId && token.exportId!==job.id) throw new Error()
      } else {
        const revision=await host.capture()
        if(historical) job=historical
        else {
          if(!scene || !shot || !kind) throw new Error()
          token={operationId:crypto.randomUUID(),revision}
          retain(token)
          job=await api.startDirectorExport({operationId:token.operationId,sceneId,shotId:shot.id,expectedRevision:scene.revision,
            kind,spec,...(kind==='image'?{imageFrame:frame??shot.firstFrame}:{})})
        }
      }
      if(job.sceneId!==sceneId) throw new Error()
      if (['failed','cancelled','interrupted'].includes(job.state)) {
        retain();setError(job.errorCode??t('导出未完成，请检查导演台','Export stopped. Check Director.'));return
      }
      if(job.state!=='completed') {
        if(token) retain({...token,exportId:job.id})
        setStatus(t('正在导出','Rendering')+' '+job.completedFrames+' / '+job.frameCount);return
      }
      const request:DirectorStageRequest=token?.request??{action:'publish',workspaceItemId,stageId,exportId:job.id,
        expectedGraphRevision:token?.revision??await host.capture(),port:job.kind==='video'?'motion_video':'camera_frame'}
      if(request.workspaceItemId!==workspaceItemId || request.stageId!==stageId || request.exportId!==job.id) throw new Error()
      const lookup=!!token?.request
      retain({operationId:token?.operationId??'',revision:request.expectedGraphRevision,exportId:job.id,request})
      const result=await api.directorStageOutput({...request,action:lookup?'lookup':'publish'})
      if(!result || result.workspaceItemId!==workspaceItemId || result.stageId!==stageId || result.exportId!==job.id || !result.nodeId) throw new Error()
      await host.refresh(stageId, result.nodeId)
      retain()
      setStatus(t('素材已输出','Material added')+' · '+result.nodeId)
    } catch(cause) {
      if ((cause as {code?:string})?.code==='director_target_revision_conflict') {
        retain();setError(t('画板已更改，请从导出历史选择成果','Board changed. Select the result from history.'))
      } else setError(t('未确认结果，请核对原操作','Unconfirmed. Check the original operation.'))
    } finally {active.current=false;setBusy(false)}
  }
  useEffect(()=>{
    if(!pending || pending.request || busy || error || host.disabled) return
    const timer=setTimeout(()=>void run(),1200)
    return ()=>clearTimeout(timer)
  },[pending,busy,error,host.disabled])
  const disabled=host.disabled || busy || !!pending || !shot || !camera
  const done=jobs.filter(j=>j.state==='completed')
  return <div className="director-stage-controls nodrag nopan nowheel">
    {shot && camera && <>
      <small>{camera.name} · {shot.name} · {((shot.lastFrame-shot.firstFrame+1)/spec.fps).toFixed(2)} s · {spec.aspect}</small>
      <label>{t('截图帧','Frame')} <input type="number" min={shot.firstFrame} max={shot.lastFrame}
        value={frame??shot.firstFrame} disabled={disabled} onChange={e=>setFrame(e.currentTarget.valueAsNumber)}/></label>
      <div>
        <button type="button" data-port="motion_video" disabled={disabled} onClick={()=>void run('video')}><Film size={16}/>{t('输出运镜视频','Render video')}</button>
        <button type="button" data-port="camera_frame" disabled={disabled || !Number.isInteger(frame??shot.firstFrame) || (frame??0)>shot.lastFrame || (frame??shot.firstFrame)<shot.firstFrame}
          onClick={()=>void run('image')}><Camera size={16}/>{t('输出截图','Capture frame')}</button>
      </div>
    </>}
    {status && <small role="status">{status}</small>}
    {error && <small role="alert">{error}</small>}
    {pending && <button type="button" disabled={busy||host.disabled} onClick={()=>void run()}><RefreshCw size={14}/>{t('核对原操作','Check original')}</button>}
    {done.length>0 && <details><summary>{t('导出历史','Exports')} · {done.length}</summary>
      {done.map(job=><button type="button" key={job.id} disabled={disabled} onClick={()=>void run(undefined,job)}>
        {job.kind==='image'?t('截图','Frame'):t('视频','Video')} · v{job.sceneRevision} · {new Date(job.createdAt).toLocaleString()}
      </button>)}
    </details>}
  </div>
}
