import { useEffect, useRef, useState } from 'react'
import { validateGroundedSearchSuggestions, type GoogleGroundedImageApi, type GoogleGroundedImageResult, type GoogleGroundedImageMode } from '../../../../shared/ipc/googleGroundedImages'
/** Original passive suggestions live in isolated Shadow DOM; no iframe or markup rewriting. */
export function GroundedSearchSuggestions({html,onOpen}:{html:string;onOpen(url:string):void}){
 const host=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  validateGroundedSearchSuggestions(html)
  const root=host.current?.shadowRoot??host.current?.attachShadow({mode:'open'})
  if(!root)return
  root.innerHTML=html
  const click=(event:Event)=>{const target=event.composedPath().find(node=>node instanceof HTMLAnchorElement) as HTMLAnchorElement|undefined;if(target){event.preventDefault();event.stopPropagation();onOpen(target.href)}}
  root.addEventListener('click',click);return()=>{root.removeEventListener('click',click);root.replaceChildren()}
 },[html,onOpen])
 return <div ref={host} style={{contain:'content',isolation:'isolate',maxHeight:360,overflow:'auto'}} aria-label="Google Search suggestions" />
}
export function GoogleGroundedImagePanel({api,chinese=true}:{api:GoogleGroundedImageApi;chinese?:boolean}){
 const [models,setModels]=useState<readonly {id:string;label:string}[]>([]),[model,setModel]=useState(''),[prompt,setPrompt]=useState(''),[search,setSearch]=useState<GoogleGroundedImageMode>('web'),[ratio,setRatio]=useState<'1:1'|'16:9'|'9:16'>('1:1')
 const [consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[result,setResult]=useState<GoogleGroundedImageResult>(),[error,setError]=useState(''),[attempted,setAttempted]=useState(false),[saved,setSaved]=useState(false)
 const context=useRef(''),epoch=useRef(0),busyRef=useRef(false),mounted=useRef(true)
 const t=(zh:string,en:string)=>chinese?zh:en
 const clear=()=>{epoch.current++;const id=context.current;context.current='';if(id)void api.releaseGoogleGroundedImage({contextId:id}).catch(()=>{});setResult(undefined);setConsent(false);setAttempted(false);setSaved(false);setError('')}
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;epoch.current++;if(context.current)void api.releaseGoogleGroundedImage({contextId:context.current}).catch(()=>{})}},[api])
 useEffect(()=>{if(!result)return;const timer=setTimeout(()=>{clear()},Math.max(0,result.expiresAt-Date.now()));return()=>clearTimeout(timer)},[result])
 const run=async(action:(ticket:number)=>Promise<void>)=>{if(busyRef.current)return;busyRef.current=true;setBusy(true);setError('');const ticket=epoch.current;try{await action(ticket)}catch{if(mounted.current&&ticket===epoch.current)setError(t('请求可能已被接受，未自动重试。缺少或不安全的来源内容不会被省略展示。','The request may have been accepted; it was not retried. Missing or unsafe attribution is not silently omitted.'))}finally{busyRef.current=false;if(mounted.current)setBusy(false)}}
 const current=(ticket:number)=>mounted.current&&ticket===epoch.current
 const submit=()=>void run(async ticket=>{
  if(!consent||attempted||!prompt.trim()||!model)return
  setAttempted(true)
  const session=await api.prepareGoogleGroundedImage({modelConfigId:model})
  if(!current(ticket)){await api.releaseGoogleGroundedImage(session);return}
  context.current=session.contextId
  const output=await api.generateGoogleGroundedImage({...session,requestId:crypto.randomUUID(),prompt,aspectRatio:ratio,search,confirmed:true})
  if(!current(ticket))return
  validateGroundedSearchSuggestions(output.suggestionsHtml)
  setResult(output)
 })
 const acknowledge=()=>{if(result)void api.acknowledgeGoogleGroundedImage({resultId:result.resultId}).catch(()=>setError(t('临时结果已失效。','This transient result has expired.')))}
 const open=(url:string)=>{if(result)void api.openGoogleGroundedImageSource({resultId:result.resultId,url}).catch(()=>setError(t('无法打开该来源。','This source could not be opened.')))}
 return <details className="settings-resource-panel" onToggle={event=>{if(!event.currentTarget.open){clear();setPrompt('')}}}><summary>{t('Google 搜索图片：临时预览','Google Search image: transient preview')}</summary>
  <p>{t('独立临时操作，不进入任务、聊天历史、素材库或工程包。提示词会发送给 Google 搜索与图片服务，可能收费；服务另有数据处理及使用条款。本应用不代你接受条款。','This separate operation is not stored in tasks, chat history, the asset library or project packages. Your prompt is sent to Google Search and image services and may incur charges; separate data-processing and usage terms apply. This app does not accept them for you.')}</p>
  <p>{t('仅 3.1 Flash Image Interactions、1K、单图。原始搜索建议必须与结果同时显示；不支持的建议格式会失败，不会自动删除来源后继续。','Only 3.1 Flash Image Interactions, 1K and one image. Original search suggestions must accompany the result; unsupported suggestion formats fail closed rather than removing attribution.')}</p>
  <button type="button" disabled={busy} onClick={()=>void run(async ticket=>{const list=await api.listGoogleGroundedImageModels();if(current(ticket))setModels(list)})}>{t('读取可用连接','Read eligible connections')}</button>
  <label>{t('连接','Connection')}<select value={model} disabled={busy} onChange={event=>{clear();setModel(event.target.value)}}><option value="">{t('请选择','Select')}</option>{models.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
  <label>{t('仅本次手动提示词','Explicit prompt for this request')}<textarea value={prompt} disabled={busy||attempted} maxLength={10000} onChange={event=>setPrompt(event.target.value)} /></label>
  <label>{t('搜索范围','Search scope')}<select value={search} disabled={busy||attempted} onChange={event=>setSearch(event.target.value as GoogleGroundedImageMode)}><option value="web">{t('网页','Web')}</option><option value="images">{t('图片','Images')}</option><option value="web_and_images">{t('网页与图片','Web and images')}</option></select></label>
  <label>{t('画幅','Aspect ratio')}<select value={ratio} disabled={busy||attempted} onChange={event=>setRatio(event.target.value as typeof ratio)}>{['1:1','16:9','9:16'].map(value=><option key={value}>{value}</option>)}</select></label>
  <label><input type="checkbox" checked={consent} disabled={busy||attempted} onChange={event=>setConsent(event.target.checked)} />{t('我明确请求发送以上提示词并执行一次可能收费的远端搜索图片生成。','I explicitly request sending this prompt for one potentially billable remote search-grounded image generation.')}</label>
  <button type="button" disabled={busy||attempted||!consent||!model||!prompt.trim()} onClick={submit}>{t('请求一次临时图片','Request one transient image')}</button>
  <button type="button" disabled={busy} onClick={()=>{if(attempted&&!window.confirm(t('上一请求可能已被接受。新的尝试可能再次收费，是否清除临时结果并准备一次新的手动请求？','The previous request may have been accepted. A new attempt may incur another charge. Clear the transient result and prepare a new explicit request?')))return;clear();setPrompt('')}}>{t('清除并准备新请求','Clear and prepare a new request')}</button>
  <button type="button" onClick={()=>{clear();setPrompt('')}}>{t('关闭临时结果','Close transient result')}</button>
  {error?<p role="alert">{error}</p>:null}
  {result?<section aria-label={t('临时搜索图片结果','Transient grounded image result')}>
   <img src={result.imageDataUrl} alt={t('本次临时生成图片','Transient generated image')} onLoad={acknowledge} style={{maxWidth:'100%',maxHeight:600}} />
   {result.text?<p style={{whiteSpace:'pre-wrap'}}>{result.text}</p>:null}
   <GroundedSearchSuggestions html={result.suggestionsHtml} onOpen={open}/>
   {result.citations.map((citation,index)=><p key={index}><button type="button" onClick={()=>open(citation.url)}>{citation.title}</button></p>)}
   <p>{t('此结果 15 分钟内仅在内存保留，关闭后不再提供。仅可手动保存当前已展示的一张图片，不会加入素材库。','This result remains in memory for at most 15 minutes and disappears on close. You may manually save this displayed image once; it will not enter the asset library.')}</p>
   <button type="button" disabled={busy||saved} onClick={()=>void run(async ticket=>{const outcome=await api.saveGoogleGroundedImage({resultId:result.resultId,confirmed:true});if(current(ticket))setSaved(outcome.saved)})}>{t('手动另存此图片文件','Manually save this image file')}</button>
  </section>:null}
 </details>
}
