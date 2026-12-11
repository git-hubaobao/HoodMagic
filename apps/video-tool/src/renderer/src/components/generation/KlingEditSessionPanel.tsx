import {useEffect,useRef,useState,type JSX,type MouseEvent} from 'react'
import type {KlingEditSessionSettings} from '@hoodmagic/video-core'
import type {KlingEditPoint,KlingEditSessionDto,KlingEditSessionRequest,KlingEditSessionSource} from '../../../../shared/ipc/klingEditSession'
import {getVideoToolApi} from '../../api'
import {SelectMenu} from '../SelectMenu'
type Props=Readonly<{source:KlingEditSessionSource|undefined;guardKey?:string;beforeCapture?:()=>Promise<KlingEditSessionSource>;language:'zh'|'en';disabled?:boolean;value?:KlingEditSessionSettings|undefined;onChange(value:KlingEditSessionSettings|undefined):void}>
const usePreview=(data:string|undefined)=>{
 const [url,setUrl]=useState<string>()
 useEffect(()=>{
  if(!data){setUrl(undefined);return}
  const match=/^data:(video\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/u.exec(data)
  if(!match||data.length>90*1024*1024){setUrl(undefined);return}
  let local:string|undefined
  try{const bytes=Uint8Array.from(atob(match[2]!),c=>c.charCodeAt(0));local=URL.createObjectURL(new Blob([bytes],{type:match[1]!}));setUrl(local)}catch{setUrl(undefined)}
  return()=>{if(local)URL.revokeObjectURL(local)}
 },[data]);return url
}
export const KlingEditSessionPanel=({source,...props}:Props):JSX.Element|null=>source?<SessionPanel key={JSON.stringify([source.kind==='canvas'?['canvas',source.workflowId,source.nodeId]:source,props.guardKey])} source={source} {...props}/>:null
const SessionPanel=({source,language,disabled,value,onChange,beforeCapture}:Props&{source:KlingEditSessionSource}):JSX.Element=>{
 const zh=language==='zh',alive=useRef(true),pending=useRef(false),video=useRef<HTMLVideoElement>(null)
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[inspected,setInspected]=useState(false),[error,setError]=useState(false),[receipt,setReceipt]=useState<KlingEditSessionDto>()
 const [frame,setFrame]=useState(0),[points,setPoints]=useState<KlingEditPoint[]>([]),[x,setX]=useState(.5),[y,setY]=useState(.5)
 const [editMode,setEditMode]=useState<KlingEditSessionSettings['editMode']>(value?.editMode??'removal'),[quality,setQuality]=useState<'std'|'pro'>(value?.quality??'std'),[negative,setNegative]=useState(value?.negativePrompt??'')
 const sourceUrl=usePreview(receipt?.sourcePreview),selectionUrl=usePreview(receipt?.selectionPreview)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 const invoke=async(request:KlingEditSessionRequest)=>{const api=getVideoToolApi();if(!api?.klingEditSession)throw Error('Unavailable');return api.klingEditSession(request)}
 const capture=async()=>beforeCapture?beforeCapture():source
 const perform=async(action:()=>Promise<void>)=>{if(pending.current)return;pending.current=true;setBusy(true);setError(false);try{await action()}catch{if(alive.current)setError(true)}finally{pending.current=false;if(alive.current)setBusy(false)}}
 const accept=(r:KlingEditSessionDto)=>{if(alive.current){setReceipt(r);setPoints([])}}
 const inspect=async()=>{const current=await capture();if(!alive.current)return;const result=await invoke({operation:'inspect',source:current});if(!('kind'in result))throw Error('Invalid inspection');if(alive.current){setInspected(true);setReceipt(result.receipt)}}
 const confirmed=()=>window.confirm(zh?'此操作会将原视频或选区发送至原 Kling 账号，可能产生费用。初始化时会使用已配置存储传输原视频。不会自动生成新视频。继续？':'Send this source or selection to the original Kling account? This operation may incur charges. Initialization uses configured storage to transfer the source. No edited video is generated automatically.')
 const initialize=()=>{if(!confirmed())return;void perform(async()=>{try{const current=await capture();if(!alive.current)return;const result=await invoke({operation:'initialize',source:current});if('kind'in result)throw Error('Invalid receipt');accept(result);if(alive.current)onChange(undefined)}catch(e){try{await inspect()}catch{}throw e}})}
 const mutate=(operation:'add'|'delete'|'clear'|'preview',selected:readonly KlingEditPoint[]=points,index=frame)=>{
  if(!receipt||!confirmed())return
  const original=receipt
  void perform(async()=>{try{
   const current=await capture();if(!alive.current)return
   const common={source:current,receiptId:original.receiptId,actionId:crypto.randomUUID(),expectedRevision:original.selectionRevision}
   const request:KlingEditSessionRequest=operation==='add'||operation==='delete'?{...common,operation,frameIndex:index,points:selected}:{...common,operation}
   const result=await invoke(request);if('kind'in result)throw Error('Invalid receipt');accept(result);if(alive.current&&operation!=='preview')onChange(undefined)
  }catch(e){try{await inspect()}catch{}throw e}})
 }
 const ready=receipt?.state==='ready'&&Date.parse(receipt.expiresAt)>Date.now(),selectedCount=receipt?.selections.reduce((sum,s)=>sum+s.points.length,0)??0
 const addPoint=(point:KlingEditPoint)=>{if(points.length<10&&!points.some(p=>p.x===point.x&&p.y===point.y))setPoints([...points,point])}
 const choosePoint=(event:MouseEvent<HTMLVideoElement>)=>{
  if(!ready||busy)return
  const element=event.currentTarget,rect=element.getBoundingClientRect(),width=element.videoWidth||rect.width,height=element.videoHeight||rect.height
  const scale=Math.min(rect.width/width,rect.height/height),w=width*scale,h=height*scale
  const px=(event.clientX-rect.left-(rect.width-w)/2)/w,py=(event.clientY-rect.top-(rect.height-h)/2)/h
  if(px>=0&&px<=1&&py>=0&&py<=1)addPoint({x:Number(px.toFixed(6)),y:Number(py.toFixed(6))})
 }
 const changeFrame=(next:number)=>{setFrame(next);setPoints([]);if(video.current&&receipt?.fps)video.current.currentTime=next/receipt.fps}
 const useSelection=()=>void perform(async()=>{const current=await capture();if(!alive.current||!receipt)return;const result=await invoke({operation:'inspect',source:current});if(!('kind'in result)||result.receipt?.receiptId!==receipt.receiptId||result.receipt.state!=='ready'||result.receipt.selectionRevision!==receipt.selectionRevision)throw Error('Original selection changed.');if(alive.current)onChange({receiptId:receipt.receiptId,selectionRevision:receipt.selectionRevision,editMode,quality,...(negative?{negativePrompt:negative}:{})})})
 return <section data-kling-edit-session>
  <button type="button" className="secondary-button" disabled={disabled||busy} onClick={()=>{if(open){setOpen(false);return}setOpen(true);void perform(inspect)}}>{zh?'多模态选区编辑':'Multimodal selection editing'}</button>
  {open?<div data-kling-edit-panel style={{display:'grid',gap:8,minWidth:0}}>
   <p>{zh?'先初始化原视频，在帧上标记选区并预览，然后使用下方现有生成按钮。原视频与草稿均保留；仅支持 2–5 或 7–10 秒、720–2160px、24/30/60fps 的 MP4/MOV。':'Initialize the original video, mark frames and preview the selection, then use the existing Generate button. Originals are preserved. MP4/MOV: 2–5 or 7–10 seconds, 720–2160px, 24/30/60fps.'}</p>
   {inspected&&(!receipt||receipt.state==='expired'||(ready&&!sourceUrl))?<button type="button" className="secondary-button" disabled={busy||disabled} onClick={initialize}>{zh?'初始化原视频（可能收费）':'Initialize source (may charge)'}</button>:null}
   {receipt?<output aria-live="polite">{receipt.state==='initialization_unknown'||receipt.state==='operation_unknown'?(zh?'受理结果不明，禁止重复提交。':'Acceptance unknown. Do not resubmit.'):receipt.state==='expired'?(zh?'会话已超过24小时，请显式重新初始化。':'The 24-hour session has expired. Initialize explicitly again.'):(zh?'选区会话已就绪，有效期至 ':'Selection session ready until ')+new Date(receipt.expiresAt).toLocaleString()} {zh?'已标记点：':'Marked points: '}{selectedCount}</output>:null}
   {sourceUrl?<><video ref={video} src={sourceUrl} muted playsInline preload="metadata" onClick={choosePoint} aria-label={zh?'点击原视频选择坐标':'Click original video to choose coordinates'} style={{width:'100%',maxHeight:280,objectFit:'contain',cursor:ready?'crosshair':'default'}}/>
    <label>{zh?'标记帧':'Frame'} {frame}<input aria-label={zh?'标记帧':'Selection frame'} type="range" min={0} max={Math.max(0,(receipt?.totalFrames??1)-1)} value={frame} disabled={!ready||busy} onChange={e=>changeFrame(Number(e.currentTarget.value))}/></label>
    <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
     <label>X <input aria-label="X coordinate" style={{width:88,maxWidth:'100%'}} type="number" min={0} max={1} step={.01} value={x} disabled={!ready||busy} onChange={e=>setX(Number(e.currentTarget.value))}/></label>
     <label>Y <input aria-label="Y coordinate" style={{width:88,maxWidth:'100%'}} type="number" min={0} max={1} step={.01} value={y} disabled={!ready||busy} onChange={e=>setY(Number(e.currentTarget.value))}/></label>
     <button type="button" className="secondary-button" disabled={!ready||busy||points.length>=10||!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>1||y<0||y>1} onClick={()=>addPoint({x,y})}>{zh?'添加本地点':'Add local point'}</button>
    </div>
    <p>{zh?'待提交点：':'Pending points: '}{points.map(p=>p.x.toFixed(3)+','+p.y.toFixed(3)).join('; ')||'0'}</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
     <button type="button" className="secondary-button" disabled={!ready||busy||disabled||!points.length} onClick={()=>mutate('add')}>{zh?'提交增加选区':'Submit add selection'}</button>
     <button type="button" className="secondary-button" disabled={busy||!points.length} onClick={()=>setPoints([])}>{zh?'清除本地点':'Clear local points'}</button>
     <button type="button" className="secondary-button" disabled={!ready||busy||disabled||!selectedCount} onClick={()=>mutate('clear')}>{zh?'清空远端选区':'Clear remote selection'}</button>
     <button type="button" className="secondary-button" disabled={!ready||busy||disabled||!selectedCount} onClick={()=>mutate('preview')}>{zh?'预览选区（可能收费）':'Preview selection (may charge)'}</button>
    </div>
    {receipt?.selections.map(s=><div key={s.frameIndex}>{zh?'帧 ':'Frame '}{s.frameIndex}: {s.points.map((p,i)=><button key={i} type="button" className="secondary-button" disabled={!ready||busy||disabled} onClick={()=>mutate('delete',[p],s.frameIndex)}>{zh?'删除点 ':'Delete point '}{p.x.toFixed(3)}, {p.y.toFixed(3)}</button>)}</div>)}
   </>:null}
   {selectionUrl?<video aria-label={zh?'选区预览':'Selection preview'} src={selectionUrl} controls playsInline style={{width:'100%',maxHeight:280}}/>:null}
   {receipt?<><SelectMenu ariaLabel={zh?'编辑操作':'Edit operation'} value={editMode} options={[{value:'addition',label:zh?'增加元素（1–2张参考图）':'Add elements (1–2 reference images)'},{value:'swap',label:zh?'替换元素（1张参考图）':'Swap elements (1 reference image)'},{value:'removal',label:zh?'删除元素（无需参考图）':'Remove elements (no reference images)'}]} onChange={v=>{setEditMode(v as typeof editMode);onChange(undefined)}} disabled={busy||disabled}/>
    <SelectMenu ariaLabel={zh?'编辑品质':'Edit quality'} value={quality} options={[{value:'std',label:zh?'标准':'Standard'},{value:'pro',label:zh?'专家':'Professional'}]} onChange={v=>{setQuality(v as typeof quality);onChange(undefined)}} disabled={busy||disabled}/>
    <label>{zh?'负向提示词（可选）':'Negative prompt (optional)'}<textarea value={negative} maxLength={2500} disabled={busy||disabled} onChange={e=>{setNegative(e.currentTarget.value);onChange(undefined)}}/></label>
    <p>{zh?'参考图需已裁剪至主体。提示词用 <<<video_1>>> 指代原视频，用 <<<image_1>>> / <<<image_2>>> 指代参考图。替换或删除必须先标记并预览当前选区。':'Crop reference images to the subject first. Use <<<video_1>>> for the original and <<<image_1>>> / <<<image_2>>> for references. Swap/removal requires the current selection preview.'}</p>
    <button type="button" className="secondary-button" disabled={!ready||busy||disabled||(editMode!=='addition'&&(!selectedCount||receipt.previewRevision!==receipt.selectionRevision))} onClick={useSelection}>{zh?'使用此选区进行生成':'Use this selection for generation'}</button>
    {value?.receiptId===receipt.receiptId&&value.selectionRevision===receipt.selectionRevision?<p>{zh?'已应用；点击现有生成按钮才会创建新视频。':'Applied. Only the existing Generate button creates an edited video.'}</p>:null}
   </>:null}
   {error?<p role="alert">{zh?'操作未完成。检查原素材、原账号及会话有效期；结果不明时不要重复提交。':'Action incomplete. Check original media, account and expiry; never repeat an unknown submission.'}</p>:null}
  </div>:null}
 </section>
}
