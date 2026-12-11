import { nativeToolModule } from './NativeModuleCatalog'
import { nativeCommonToolResultSchemas } from './NativeCommonToolContract'
import { projectNativeChatCanvasResult, schemaForNativeChatCanvasResult } from './NativeChatCanvasResultSchemas'
import { createHash } from 'node:crypto'
import type { CreativeToolDescriptor, CreativeToolReceipt } from '../../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION, nativeDiagnosticSchema, nativeObjectRefSchema, type NativeDiagnostic } from '../../../shared/nativeTools/contracts'
import { schemaForNativeResult } from './NativeToolResultSchemas'
import { nativeObservationResultSchema } from './NativeMediaObservation'

const string = { type: 'string' }
/** The envelope is common to both transports. The native result remains owned
 * by its domain; it is never interpreted as proof of authorization. */
export const nativeReceiptSchema = {
  type: 'object', properties: {
    operationId: string, tool: string, projectId: string, sessionId: string, workItemId: string,
    phase: { enum: ['completed', 'accepted', 'waiting', 'outcome_unknown', 'cancelled'] },
    effect: { enum: ['none', 'committed', 'unknown'] }, execution: { enum: ['rejected', 'accepted', 'running', 'succeeded', 'failed', 'cancelled', 'outcome_unknown'] }, delivery: { enum: ['not_required', 'pending', 'ready', 'partial', 'blocked'] },
    targets: { type: 'array', items: nativeObjectRefSchema }, artifacts: { type: 'array', items: nativeObjectRefSchema }, readVersions: { type: 'array', items: nativeObjectRefSchema },
    diagnostics: { type: 'array', items: nativeDiagnosticSchema }, warnings: { type: 'array', items: string }, nextActions: { type: 'array', items: string }, contractVersion: string,
    result: {},
  }, required: ['operationId', 'tool', 'projectId', 'sessionId', 'phase', 'targets', 'artifacts', 'readVersions', 'warnings', 'nextActions', 'result'], additionalProperties: false,
} as const
/** Nested domain schemas share a single JSON Schema resource. Keep every local
 * reference rooted at the published tool schema, including Canvas operations. */
export function rootNativeSchema(schema: Record<string,unknown>): Record<string,unknown> {
  const definitions: Record<string,unknown> = {}
  const visit=(value:unknown):unknown=>{
    if(Array.isArray(value))return value.map(visit)
    if(!value||typeof value!=='object')return value
    const result:Record<string,unknown>={}
    for(const [key,item] of Object.entries(value)){
      if(key==='$defs'&&item&&typeof item==='object'){
        for(const [id,definition] of Object.entries(item)){
          const normalized=visit(definition)
          if(Object.hasOwn(definitions,id)&&JSON.stringify(definitions[id])!==JSON.stringify(normalized))throw new Error(`native_schema_definition_conflict:${id}`)
          definitions[id]=normalized
        }
      }else result[key]=visit(item)
    }
    return result
  }
  const result=visit(schema) as Record<string,unknown>
  return Object.keys(definitions).length?{...result,$defs:definitions}:result
}
export function versionNativeDescriptor(descriptor: CreativeToolDescriptor, nativeEntry: string): CreativeToolDescriptor {
  const resultSchema=descriptor.name==='native_observe'?nativeObservationResultSchema:nativeCommonToolResultSchemas[descriptor.name]??schemaForNativeResult(descriptor.name)??schemaForNativeChatCanvasResult(descriptor.name)
  if (resultSchema) {
    const { $defs, ...result } = resultSchema
    descriptor = { ...descriptor, outputSchema: {
      ...nativeReceiptSchema,
      ...($defs ? { $defs } : {}),
      // Main can return no domain payload after a known refusal, known
      // execution failure, cancellation, or an unknown submission. Preserve
      // the full native payload schema and require it for successful/active
      // outcomes. A transport failure must not masquerade as malformed output.
      properties: { ...nativeReceiptSchema.properties, result: { anyOf: [result, { type: 'null' }] } },
      required: [...nativeReceiptSchema.required, 'effect', 'execution', 'delivery', 'diagnostics', 'contractVersion'],
      allOf: [{
        if: { properties: { execution: { enum: ['succeeded', 'accepted', 'running'] } }, required: ['execution'] },
        then: { properties: { result } },
      }],
    } }
  }
  descriptor={...descriptor,inputSchema:rootNativeSchema(descriptor.inputSchema)}
  const schemaHash = createHash('sha256').update(JSON.stringify({ input: descriptor.inputSchema, output: descriptor.outputSchema })).digest('hex')
  return { ...descriptor, capabilityId: `hoodmagic.${descriptor.capability}`, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, schemaHash, module:nativeToolModule(descriptor.name)??'common', nativeEntry }
}
export function nativeDiagnostics(result: unknown, operationId: string): readonly NativeDiagnostic[] {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return []
  const value = result as Record<string, unknown>
  const entries = Array.isArray(value.diagnostics) ? value.diagnostics : value.ok === false ? [value.rejected ?? value.conflict ?? value] : []
  return entries.filter(item => item && typeof item === 'object').map(item => {
    const diagnostic = item as Record<string, unknown>, conflict = String(diagnostic.code ?? '').includes('revision')
    return { code: String(diagnostic.code ?? 'native_preflight_rejected'), category: conflict ? 'conflict' : 'parameter', messageZh: String(diagnostic.messageZh ?? diagnostic.message ?? diagnostic.reason ?? '原生预检未通过，请修正指定字段。'), messageEn: String(diagnostic.messageEn ?? diagnostic.message ?? diagnostic.reason ?? 'Native preflight rejected this field.'), effect: 'none', ...(typeof diagnostic.path === 'string' ? { path: diagnostic.path } : typeof diagnostic.field === 'string' ? { path: diagnostic.field } : {}), operationId, recovery: conflict ? 'after_reread' : 'after_correction' } satisfies NativeDiagnostic
  })
}
export function projectNativeReceipt(receipt: CreativeToolReceipt, readOnly: boolean): CreativeToolReceipt {
  const diagnostics = nativeDiagnostics(receipt.result, receipt.operationId), result = receipt.result as Record<string, unknown> | undefined
  const nested=result?.run??result?.task,executionResult=nested&&typeof nested==='object'?nested as Record<string,unknown>:result
  const summary=executionResult?.outputSummary??executionResult?.result,failedOutputs=summary&&typeof summary==='object'?Number((summary as Record<string,unknown>).failedOutputCount??0):0
  const refused = result?.ok === false, failed = executionResult?.state === 'failed' || executionResult?.status === 'failed',partial=failedOutputs>0
  return { ...receipt, result:projectNativeChatCanvasResult(receipt.tool,receipt.result??null), contractVersion: NATIVE_TOOL_CONTRACT_VERSION, diagnostics:receipt.diagnostics??diagnostics, effect: receipt.effect??(receipt.phase === 'outcome_unknown' ? 'unknown' : readOnly || refused ? 'none' : 'committed'), execution: receipt.execution??(receipt.phase === 'outcome_unknown' ? 'outcome_unknown' : refused ? 'rejected' : failed ? 'failed' : receipt.phase === 'cancelled' ? 'cancelled' : receipt.phase === 'accepted' ? 'accepted' : receipt.phase === 'waiting' ? 'running' : 'succeeded'), delivery: receipt.delivery??(partial?'partial':refused || failed ? 'blocked' : ['accepted', 'waiting'].includes(receipt.phase) ? 'pending' : receipt.phase === 'outcome_unknown' ? 'blocked' : /(?:_create_task|_create_nodes|_prepare_mask_edit|_draft|_prepare|_inspect)$/u.test(receipt.tool)?'not_required':receipt.artifacts.length ? 'ready' : 'not_required') }
}
