import { useCallback, useEffect, useRef, useState } from 'react'
import type { CreativeReviewLocation } from '../../../../shared/creative/reviewLocations'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeToolApprovalAttempts } from './CreativeToolApprovalAttempts'
import { CreativeReconciliationAttempts } from './CreativeReconciliationAttempts'

function reviewLocation(value: unknown): CreativeReviewLocation | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { id, kind, turnId, pending, toolLocation } = value as Partial<CreativeReviewLocation>
  if (typeof id !== 'string' || typeof turnId !== 'string' || typeof pending !== 'boolean' ||
      (kind !== 'approval' && kind !== 'gate' && kind !== 'decision')) return undefined
  const located = kind === 'approval' && toolLocation && typeof toolLocation.messageId === 'string' && !!toolLocation.messageId &&
    typeof toolLocation.partId === 'string' && /^tool-[a-f0-9]{64}$/u.test(toolLocation.partId)
  return { id, kind, turnId, pending, ...(located ? { toolLocation } : {}) }
}
/** Polls safe Main provenance; journals only preserve a recovery container. */
export function useCreativeReviewLocations(api:VideoToolApi,projectId:string|undefined,sessionId:string|undefined,version:number){
  const [snapshot,setSnapshot]=useState<{scope:string;items:readonly CreativeReviewLocation[];readVersion:number}>({scope:'',items:[],readVersion:0}),epoch=useRef(0)
  const scope=JSON.stringify([projectId,sessionId])
  const requested = useRef(0), applied = useRef(0)
  const refresh=useCallback(async()=>{
    if(!projectId||!sessionId)return
    const captured = epoch.current, requestId = ++requested.current
    const response = await api.creative({type:'reviewLocations',projectId,sessionId})
    const value = response.result as {items?:unknown} | undefined
    if (captured !== epoch.current || requestId < applied.current || !Array.isArray(value?.items)) return
    applied.current = requestId
    const items = value.items.map(reviewLocation).filter((item): item is CreativeReviewLocation => !!item)
    setSnapshot(previous=>({scope,items,readVersion:previous.readVersion+1}))
  },[api,projectId,sessionId,scope])
  useEffect(()=>{epoch.current++;let live=true,timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{await refresh()}catch{}finally{if(live)timer=setTimeout(()=>void poll(),2000)}};void poll();return()=>{live=false;epoch.current++;clearTimeout(timer)}},[refresh])
  useEffect(()=>{void refresh().catch(()=>{})},[version,refresh])
  const items=snapshot.scope===scope?[...snapshot.items]:[]
  const retain=(location:CreativeReviewLocation)=>{const index=items.findIndex(item=>item.id===location.id);if(index<0)items.push(location);else items[index]={...items[index]!,pending:true}}
  for(const entry of new CreativeToolApprovalAttempts().list())if(entry.original.projectId===projectId&&entry.original.sessionId===sessionId)retain({id:entry.item.id,kind:'approval',turnId:entry.item.turnId??`unlocated:${entry.item.id}`,pending:true})
  for(const entry of new CreativeReconciliationAttempts(localStorage).list())if(entry.input.projectId===projectId&&(!entry.gate.value.sessionId||entry.gate.value.sessionId===sessionId))retain({id:entry.gate.id,kind:'gate',turnId:`unlocated:${entry.gate.id}`,pending:true})
  return {items,refresh,readVersion:snapshot.scope===scope?snapshot.readVersion:0}
}
