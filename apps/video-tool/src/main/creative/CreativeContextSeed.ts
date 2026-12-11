import type { CreativeMessage } from '../../shared/creative/contracts'
import { creativeFingerprint } from './CreativeStore'

/** Public conversation only. Historical data never authorizes action replay.
 * Keep the first user goal and recent turns; every omission has an exact reader. */
export function creativeContextSeed(messages: readonly CreativeMessage[], currentTurnId: string, maxCharacters = 18000) {
  const candidates = messages.filter(message => message.turnId !== currentTurnId && message.status !== 'queued' && message.status !== 'cancelled' && ['user', 'assistant'].includes(message.role))
  const selected = new Map<string,{message:CreativeMessage;text:string;truncated:boolean}>()
  let remaining=Math.max(0,maxCharacters)
  const take=(message:CreativeMessage,limit:number)=>{
    if(selected.has(message.id)||remaining<160)return
    const overhead=`[${message.role} message=${message.id} turn=${message.turnId??'historical'}]\nReferences: ${JSON.stringify(message.refs??[])}\n`.length
    const allowance=Math.min(remaining-overhead-150,limit)
    if(allowance<1)return
    const truncated=message.text.length>allowance
    const prefixLength=truncated?Math.ceil(allowance*0.7):message.text.length
    const text=truncated?`${message.text.slice(0,prefixLength)}\n[Omitted middle. Read project_context_read: collection=sessions, objectId=own session, messageId=${message.id}, field=message, offset=${prefixLength}.]\n${message.text.slice(-Math.floor(allowance*0.3))}`:message.text
    selected.set(message.id,{message,text,truncated});remaining-=text.length+overhead
  }
  const firstGoal=candidates.find(message=>message.role==='user')
  if(firstGoal)take(firstGoal,Math.floor(maxCharacters/3))
  for(const message of [...candidates].reverse())take(message,remaining)
  const entries=candidates.flatMap(message=>{const item=selected.get(message.id);return item?[item]:[]})
  const text=entries.map(({message,text})=>`[${message.role} message=${message.id} turn=${message.turnId??'historical'}]\n${text}\nReferences: ${JSON.stringify(message.refs??[])}`).join('\n\n')
  return {sourceMessageIds:entries.map(({message})=>message.id),omittedCount:candidates.length-entries.length,truncatedMessageIds:entries.filter(item=>item.truncated).map(({message})=>message.id),hash:creativeFingerprint(entries.map(({message})=>({id:message.id,text:message.text,refs:message.refs}))),text}
}
