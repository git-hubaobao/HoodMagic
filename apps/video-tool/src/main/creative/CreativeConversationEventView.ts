import type { CreativeConversationEvent, CreativeRunState } from '../../shared/creative/contracts'
import { safeCreativeArtifactRefs } from './CreativeTurnArtifacts'
const states:readonly CreativeRunState[]=['idle','submitting','queued','running','waiting_tool','waiting_media','waiting_user','paused','stopping','interrupted','reconciliation_required','completed','failed','failed_before_submit']
const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}
const identity=(value:unknown)=>typeof value==='string'&&value.length>0&&value.length<=600&&!/[\\/\u0000]/u.test(value)?value:undefined
const bilingual=(value:unknown)=>{const v=record(value);return typeof v.zh==='string'&&typeof v.en==='string'&&v.zh.length<=500&&v.en.length<=500?{zh:v.zh,en:v.en}:undefined}
/** Explicit runtime validation for the public persisted projection. Old JSON
 * with unknown fields cannot extend the Renderer API by type assertion. */
export function creativeConversationEventView(value:unknown,scope:{projectId:string;sessionId:string;sequence:number}):CreativeConversationEvent|undefined{
  const v=record(value),turnId=identity(v.turnId)
  if(!turnId||!['assistant_text','status','tool_summary','tool_position'].includes(String(v.type)))return undefined
  if(v.type==='tool_position'){
    const messageId=identity(v.messageId),partId=identity(v.partId)
    if(!messageId||!partId||!/^tool-[a-f0-9]{64}$/u.test(partId)||typeof v.tool!=='string'||!/^[a-z][a-z0-9_]{0,99}$/u.test(v.tool))return undefined
    return {...scope,turnId,type:'tool_position',messageId,partId,tool:v.tool}
  }
  const a=record(v.activity),action=bilingual(a.action),object=bilingual(a.object),detail=bilingual(a.detail),result=bilingual(a.result)
  const category=['read','write','generate','observe','decision'].includes(String(a.category))?a.category as 'read'|'write'|'generate'|'observe'|'decision':undefined
  return {...scope,turnId,type:v.type as CreativeConversationEvent['type'],...(identity(v.messageId)?{messageId:identity(v.messageId)!}:{}),...(identity(v.partId)?{partId:identity(v.partId)!}:{}),...(v.type==='assistant_text'&&identity(v.partId)&&v.ordered===true?{ordered:true as const}:{}),...(typeof v.text==='string'&&v.text.length<=200000?{text:v.text}:{}),...(states.includes(v.state as CreativeRunState)?{state:v.state as CreativeRunState}:{}),...(typeof v.tool==='string'&&/^[a-z][a-z0-9_]{0,99}$/u.test(v.tool)?{tool:v.tool}:{}),...(v.type==='status'&&v.state==='paused'&&v.outcome==='stopped'?{outcome:'stopped' as const}:{}),...(typeof v.final==='boolean'?{final:v.final}:{}),...(typeof v.messageZh==='string'&&v.messageZh.length<=1000?{messageZh:v.messageZh}:{}),...(typeof v.messageEn==='string'&&v.messageEn.length<=1000?{messageEn:v.messageEn}:{}),...(action?{activity:{action,...(object?{object}:{}),...(detail?{detail}:{}),...(result?{result}:{}),...(category?{category}:{})}}:{}),...(Array.isArray(v.targetRefs)?{targetRefs:safeCreativeArtifactRefs(v.targetRefs)}:{})}
}
