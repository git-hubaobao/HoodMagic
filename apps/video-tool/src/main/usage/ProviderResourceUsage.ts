import { createHash } from 'node:crypto'
import { parseCanonicalUsageRecord } from '../../shared/usage/canonicalUsage'
import type { CanonicalUsageRecord } from '../../shared/usage/canonicalUsageTypes'
import { CanonicalUsageReceiptJournal } from './CanonicalUsageReceiptJournal'
import { publishAuxiliaryUsage } from './AuxiliaryUsage'
import type { CanonicalUsageStorePort } from './CanonicalUsageStoreContracts'
export type ProviderResourceUsageOperation = 'kling_element_create' | 'kling_element_delete' | 'animate_anyone_template_create' | 'google_grounded_image_generate'
/** Durable auxiliary receipts with real service identity. No fabricated token or currency estimates. */
export const recordProviderResourceUsage = async (dataDirectory: string, input: Readonly<{
  id: string; operation: ProviderResourceUsageOperation; connectionId: string; modelConfigId: string
  reportedTokens?: Readonly<{ input?: number; output?: number; total?: number }>
  acceptedAt: string; observedAt: string; sequence: number; status: CanonicalUsageRecord['status']
}>): Promise<void> => {
  const attemptId='resource:'+createHash('sha256').update(JSON.stringify([input.operation,input.connectionId,input.id])).digest('hex')
  const kling=input.operation.startsWith('kling_'),google=input.operation==='google_grounded_image_generate'
  const tokens=input.reportedTokens
  const metrics=tokens ? Object.entries(tokens).map(([name,value])=>({name:name+'_tokens',value,completeness:'complete',evidence:{kind:'reported',sourcePath:'usage.total_'+(name==='total'?'tokens':name+'_tokens'),receiptRevision:'grounded-image-'+input.id}})) : [{name:'total_tokens',value:null,completeness:'unknown',evidence:{kind:'unavailable',reason:'provider_usage_not_reported'}}]
  const record=parseCanonicalUsageRecord({
    schemaVersion:1,attemptId,logicalTaskId:attemptId,owner:null,sourceAvailability:'unresolved',
    mediaKind:kling||google?'image':'video',operation:input.operation,providerId:kling?'kling':google?'google':'bailian',
    connectionId:input.connectionId,modelConfigId:input.modelConfigId,
    providerLabelSnapshot:kling?'Kling':google?'Google':'Bailian',modelLabelSnapshot:kling?'Kling element resource service':google?'Transient Gemini Search image':'AnimateAnyone template service',
    acceptedAt:input.acceptedAt,observedAt:input.observedAt,observationSequence:input.sequence,status:input.status,
    ...(['succeeded','failed','cancelled','interrupted'].includes(input.status)?{completedAt:input.observedAt}:{}),
    origin:'local_generation',warnings:[],metrics,
  })
  const store={canonicalUsage:async(request:{type:string;input:unknown})=>{
    if(request.type!=='observe')throw new Error('resource_usage_write_only')
    return publishAuxiliaryUsage(request.input as Parameters<typeof publishAuxiliaryUsage>[0])
  }} as CanonicalUsageStorePort
  await new CanonicalUsageReceiptJournal(dataDirectory,store).append({record,aliases:[]})
}
