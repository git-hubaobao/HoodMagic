import {generationArtifactOrigin,generationRunPurpose,type GenerationRun,type GenerationArtifact} from '@hoodmagic/generation-core'
import {sanitizeVideoTaskAcceptedRecipe,type VideoTask} from '@hoodmagic/video-core'
import {useEffect,useRef,useState,type JSX} from 'react'
import type {H3RegenerationSelection,H3RegenerationMethod,H3RegenerationInspectionDto,H3RegenerationReceiptDto} from '../../../../shared/ipc/miniMaxRegeneration'
import {getVideoToolApi} from '../../api'
const modes=['text_only','first_frame','last_frame','first_last_frame','reference']
export const capturedChatH3RegenerationSource=(task:VideoTask):H3RegenerationSelection|undefined=>{
 const config=sanitizeVideoTaskAcceptedRecipe(task.acceptedRecipe)?.configurationSnapshot
 if(task.provider!=='minimax'||task.adapterId!=='minimax.h3'||task.model!=='MiniMax-H3'||task.status!=='succeeded'||!task.conversationId||config?.resolution!=='768p'||!modes.includes(config.generationMode??''))return undefined
 return{kind:'video_task',taskId:task.id,conversationId:task.conversationId}
}
export const capturedCanvasH3RegenerationSource=(run:GenerationRun,artifact:GenerationArtifact):H3RegenerationSelection|undefined=>{
 if(run.status!=='succeeded'||run.mediaKind!=='video'||generationRunPurpose(run)!=='generation'||run.providerBinding?.provider!=='minimax'||run.configurationSnapshot.modelId!=='MiniMax-H3'||run.configurationSnapshot.resolution!=='768p'||!modes.includes(String(run.configurationSnapshot.generationMode))||run.owner?.kind!=='canvas'||artifact.runId!==run.id||artifact.nodeId!==run.nodeId||artifact.workflowId!==run.workflowId||artifact.mediaKind!=='video'||artifact.availability!=='available'||generationArtifactOrigin(artifact)!=='provider_generation')return undefined
 return{kind:'generation_artifact',runId:run.id,artifactId:artifact.id,owner:run.owner}
}
type Props=Readonly<{source:H3RegenerationSelection|undefined;language:'en'|'zh';disabled?:boolean}>
export const H3RegenerationAction=({source,...props}:Props):JSX.Element|null=>source?<ActiveH3RegenerationAction key={JSON.stringify(source)} source={source} {...props}/>:null
const ActiveH3RegenerationAction=({source,language,disabled}:Props&{source:H3RegenerationSelection}):JSX.Element=>{
 const zh=language==='zh',alive=useRef(true),pending=useRef(false)
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[inspection,setInspection]=useState<H3RegenerationInspectionDto>(),[receipt,setReceipt]=useState<H3RegenerationReceiptDto>(),[error,setError]=useState(false),[watermark,setWatermark]=useState(false)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 const invoke=async(request:Parameters<NonNullable<ReturnType<typeof getVideoToolApi>>['miniMaxRegeneration']>[0])=>{
  const api=getVideoToolApi();if(!api?.miniMaxRegeneration)throw new Error('Unavailable')
  return api.miniMaxRegeneration(request)
 }
 const inspect=async()=>{
  const result=await invoke({operation:'inspect',source})
  if(!('kind' in result)||result.kind!=='inspection')throw new Error('Invalid inspection')
  if(alive.current){setInspection(result);setReceipt(result.receipts[0])}
 }
 const perform=async(action:()=>Promise<void>)=>{
  if(pending.current)return
  pending.current=true;setBusy(true);setError(false)
  try{await action()}catch{if(alive.current)setError(true)}finally{pending.current=false;if(alive.current)setBusy(false)}
 }
 const refresh=async()=>{
  if(!receipt)return
  const result=await invoke({operation:'refresh',receiptId:receipt.receiptId})
  if('kind' in result)throw new Error('Invalid receipt')
  if(alive.current)setReceipt(result)
 }
 useEffect(()=>{
  if(!open||!receipt||receipt.result||!['queued','running','succeeded'].includes(receipt.state)||error)return
  const timer=window.setTimeout(()=>void perform(refresh),5000)
  return()=>window.clearTimeout(timer)
 },[open,receipt,error])
 const start=async(method:H3RegenerationMethod)=>{
  const message=zh
   ? method==='source_task'?'按原账号提交一次新的付费 2K 生成。此方式需要供应商开通权限，仅引用原任务。确认继续？':'按原账号提交一次新的付费 2K 生成；将原视频及冻结配方中的素材交给已配置存储与 MiniMax。这不是通用视频放大。确认继续？'
   : method==='source_task'?'Submit one new paid 2K generation on the original account? This route requires provider access and references the original task only.':'Submit one new paid 2K generation on the original account? The original video and frozen references will be sent through configured storage to MiniMax. This is not generic video upscaling.'
  if(!window.confirm(message))return
  await perform(async()=>{
   try{
    const result=await invoke({operation:'start',source,method,watermark})
    if('kind' in result)throw new Error('Invalid receipt')
    if(alive.current)setReceipt(result)
   }catch(e){try{await inspect()}catch{}throw e}
  })
 }
 const state=receipt?.state
 const status=state==='submission_unknown'?(zh?'受理结果不明，禁止重新提交或切换路径。':'Acceptance unknown. Do not resubmit or switch routes.')
  :state==='failed'?(zh?'本次生成失败，不会自动重新提交。':'Generation failed. No automatic resubmission.')
  :receipt?.result?(zh?'新 2K 版本已接入原项目历史。':'The new 2K version is in the original project history.')
  :state==='succeeded'?(zh?'正在保存新版本，可安全查询恢复。':'Saving the new version. Query safely to recover.')
  :state?(zh?'任务已受理，正在查询。':'Accepted. Checking status.'):undefined
 return <section data-h3-regeneration-action>
  <button type="button" className="secondary-button" disabled={disabled||busy} onClick={()=>{if(open){setOpen(false);return}setOpen(true);void perform(inspect)}}>{zh?'按原请求生成 2K':'Regenerate original in 2K'}</button>
  {open?<div data-h3-regeneration-panel>
   <p>{zh?'使用原账号、原素材与冻结参数创建新版本；不会覆盖原件，也不会读取当前草稿。':'Create a new version from the original account, media and frozen parameters. The original and current draft remain unchanged.'}</p>
   {!receipt&&inspection?<><label><input type="checkbox" checked={watermark} disabled={busy} onChange={e=>setWatermark(e.currentTarget.checked)}/>{zh?'输出水印':'Output watermark'}</label>
    <button type="button" disabled={disabled||busy||!inspection.sourceTaskEligible} onClick={()=>void start('source_task')}>{zh?'使用 7 天内原任务（需接口权限）':'Use original task within 7 days (access required)'}</button>
    <button type="button" disabled={disabled||busy||!inspection.baseVideoEligible} onClick={()=>void start('base_video')}>{zh?'使用原视频和冻结配方':'Use original video and frozen recipe'}</button>
    {!inspection.sourceTaskEligible?<p>{zh?'原任务已超出 7 天有效期。':'The original task is outside the 7-day window.'}</p>:null}
    {!inspection.baseVideoEligible?<p>{zh?'原视频不满足再生成所需帧数、尺寸、帧率或音轨要求。':'The original video does not meet frame, size, rate or audio requirements.'}</p>:null}
   </>:null}
   {status?<output aria-live="polite">{status}</output>:null}
   {receipt&&!receipt.result&&receipt.state!=='submission_unknown'&&receipt.state!=='failed'?<button type="button" disabled={disabled||busy} onClick={()=>void perform(refresh)}>{zh?'查询原任务':'Query known task'}</button>:null}
   {error?<p role="alert">{zh?'操作未完成。请检查原件与原账号；结果不明时不要重复提交。':'Action incomplete. Check the original and account; never resubmit an unknown outcome.'}</p>:null}
  </div>:null}
 </section>
}
