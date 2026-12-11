import {useEffect,useRef,useState,type JSX} from 'react'
import type {H3ContextSource,H3ContextReceiptDto,H3ContextRequest} from '../../../../shared/ipc/miniMaxContext'
import {getVideoToolApi} from '../../api'
type Props=Readonly<{source:H3ContextSource|undefined;language:'en'|'zh';disabled?:boolean;guardKey?:string;beforeCapture?:()=>Promise<H3ContextSource>;onApplyPrompt(prompt:string):void}>
export const H3ContextAction=({source,...props}:Props):JSX.Element|null=>source?<ActiveContextAction key={JSON.stringify([source.kind==='canvas'?[source.kind,source.workflowId,source.nodeId]:source,props.guardKey])} source={source} {...props}/>:null
const ActiveContextAction=({source,language,disabled,onApplyPrompt,beforeCapture}:Props&{source:H3ContextSource}):JSX.Element=>{
 const zh=language==='zh',alive=useRef(true),pending=useRef(false)
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[inspected,setInspected]=useState(false),[receipt,setReceipt]=useState<H3ContextReceiptDto>(),[error,setError]=useState(false),[draft,setDraft]=useState('')
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 const invoke=async(request:H3ContextRequest)=>{const api=getVideoToolApi();if(!api?.miniMaxContext)throw Error('Unavailable');return api.miniMaxContext(request)}
 const accept=(result:H3ContextReceiptDto)=>{if(alive.current){setReceipt(result);if(result.prompt)setDraft(result.prompt)}}
 const capture=async()=>beforeCapture?beforeCapture():source
 const inspect=async()=>{const captured=await capture();if(!alive.current)return;const result=await invoke({operation:'inspect',source:captured});if(!('kind' in result))throw Error('Invalid inspection');if(alive.current){setInspected(true);if(result.receipts[0])accept(result.receipts[0])}}
 const perform=async(action:()=>Promise<void>)=>{
  if(pending.current)return;pending.current=true;setBusy(true);setError(false)
  try{await action()}catch{if(alive.current)setError(true)}finally{pending.current=false;if(alive.current)setBusy(false)}
 }
 const refresh=async()=>{if(!receipt)return;const result=await invoke({operation:'refresh',receiptId:receipt.receiptId});if('kind' in result)throw Error('Invalid receipt');accept(result)}
 useEffect(()=>{
  if(!open||error||!receipt||!['queued','running'].includes(receipt.state))return
  const timer=window.setTimeout(()=>void perform(refresh),5000);return()=>window.clearTimeout(timer)
 },[open,error,receipt])
 const start=async()=>{
  if(!window.confirm(zh?'将当前提示词与所选素材发送至原 MiniMax 账号进行一次可能收费的上下文理解；必要时通过已配置存储传输素材。仅生成增强文本，不自动生成视频或替换草稿。继续？':'Send the current prompt and selected media through configured storage to MiniMax for one potentially billed context interpretation? This returns text only, without generating video or replacing your draft.'))return
  await perform(async()=>{try{const captured=await capture();if(!alive.current)return;const result=await invoke({operation:'interpret',source:captured});if('kind' in result)throw Error('Invalid receipt');accept(result)}catch(e){try{await inspect()}catch{}throw e}})
 }
 return <section data-h3-context-action>
  <button className="secondary-button" type="button" disabled={disabled||busy} onClick={()=>{if(open){setOpen(false);return}setOpen(true);void perform(inspect)}}>{zh?'理解上下文并增强提示词':'Interpret context and enhance prompt'}</button>
  {open?<div data-h3-context-panel>
   <p>{zh?'冻结当前输入，单独返回增强文本。你审阅后可显式应用，不影响原草稿或直接生成视频。':'Capture the current inputs and return enhanced text separately. Review and apply it explicitly; no automatic draft replacement or video generation.'}</p>
   {inspected&&!receipt?<button type="button" disabled={disabled||busy} onClick={()=>void start()}>{zh?'开始上下文理解':'Start context interpretation'}</button>:null}
   {receipt?<output aria-live="polite">{receipt.state==='submission_unknown'?(zh?'受理结果不明，禁止重复提交。':'Acceptance unknown. Do not resubmit.'):receipt.state==='succeeded'?(zh?'增强文本已就绪':'Enhanced text is ready'):receipt.state==='failed'||receipt.state==='cancelled'?(zh?'本次理解未成功，不会自动重提。':'This interpretation did not succeed. No automatic retry.'):(zh?'正在理解，可查询原任务。':'Interpreting. Query the known task.')}</output>:null}
   {receipt&&['queued','running'].includes(receipt.state)?<button type="button" disabled={disabled||busy} onClick={()=>void perform(refresh)}>{zh?'查询原任务':'Query known task'}</button>:null}
   {receipt?.prompt?<><textarea aria-label={zh?'增强提示词预览':'Enhanced prompt preview'} value={draft} rows={8} onChange={e=>setDraft(e.currentTarget.value)} style={{width:'100%',minWidth:0}}/>
    <p>{zh?'原结果保留，可编辑后再应用。':'The original result is retained. Edit before applying.'} {draft.length}/10000</p>
    {receipt.usage?<p>{zh?'用量':'Usage'}: {receipt.usage.totalTokens??0} tokens</p>:null}
    <button type="button" disabled={disabled||busy||!draft.trim()||draft.length>10000} onClick={()=>void perform(async()=>{const captured=await capture();if(!alive.current)return;const current=await invoke({operation:'inspect',source:captured});if(!('kind' in current)||!current.receipts.some(r=>r.receiptId===receipt.receiptId))throw Error('The original context changed.');if(alive.current)onApplyPrompt(draft)})}>{zh?'应用到当前草稿':'Apply to current draft'}</button>
    <button type="button" disabled={busy} onClick={()=>void perform(()=>navigator.clipboard.writeText(receipt.prompt!))}>{zh?'复制完整原结果':'Copy full original result'}</button>
    {draft.length>10000?<p>{zh?'普通视频提示词上限为 10000 字，请先编辑；不会自动截断。':'Ordinary video prompts allow 10,000 characters. Edit first; nothing is silently truncated.'}</p>:null}
   </>:null}
   {error?<p role="alert">{zh?'上下文操作未完成。请检查已保存草稿、原账号和素材；不要重复未知提交。':'Context action incomplete. Check the saved draft, original account and media; do not repeat an unknown submission.'}</p>:null}
  </div>:null}
 </section>
}
