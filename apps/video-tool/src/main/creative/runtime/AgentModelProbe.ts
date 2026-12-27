import { createHash, randomBytes, randomUUID } from 'node:crypto'
import path from 'node:path'
import type { CreativeAgentModelProbeStatus } from '../../../shared/creative/contracts'
import { NativeAgentRuntime } from './NativeAgentRuntime'
import { NATIVE_AGENT_VERSION, LEGACY_AGENT_VERSION, type AgentModelBinding, type AgentModelTransport, type RuntimeToolReceipt } from './contracts'

export const AGENT_MODEL_PROBE_EVIDENCE_VERSION = 2 as const
export type AgentModelProbeEvidence = Readonly<{
  /** Optional only so historical stored evidence remains readable. Admission requires this version. */
  evidenceVersion?: typeof AGENT_MODEL_PROBE_EVIDENCE_VERSION
  id: string; configurationFingerprint: string; providerId: string; modelId: string
  protocol: AgentModelBinding['protocol']; runtimeVersion: typeof NATIVE_AGENT_VERSION | typeof LEGACY_AGENT_VERSION; sdkVersion?: typeof LEGACY_AGENT_VERSION
  testedAt: string; status: 'passed' | 'failed' | 'cancelled' | 'reconciliation_required'
  toolCallCount: number; correctNonceReturned: boolean; continuedAfterToolResult: boolean
  failureReason?: 'cancelled' | 'tool_not_called' | 'invalid_tool_arguments' | 'unexpected_tool_call_count' | 'missing_final_reply' | 'runtime_or_submission_unknown'
  nonceHash: string
  returnNonceHash?: string; returnedNonceVerified?: boolean
}>
/** A connection is admitted only for the exact model/connection/configuration fingerprint that passed. */
export function isAgentModelProbeValid(evidence: AgentModelProbeEvidence | undefined, configurationFingerprint: string): boolean {
  return !!evidence && evidence.evidenceVersion === AGENT_MODEL_PROBE_EVIDENCE_VERSION && evidence.status === 'passed' && evidence.configurationFingerprint === configurationFingerprint && (evidence.runtimeVersion === NATIVE_AGENT_VERSION || evidence.runtimeVersion === LEGACY_AGENT_VERSION && evidence.sdkVersion === LEGACY_AGENT_VERSION) && evidence.toolCallCount === 1 && evidence.correctNonceReturned && evidence.continuedAfterToolResult && evidence.returnedNonceVerified === true && /^[a-f\d]{64}$/u.test(evidence.nonceHash) && /^[a-f\d]{64}$/u.test(evidence.returnNonceHash ?? '') && evidence.returnNonceHash !== evidence.nonceHash
}
export function agentModelProbeStatus(evidence: AgentModelProbeEvidence | undefined, configurationFingerprint: string): CreativeAgentModelProbeStatus {
  return { state: !evidence ? 'untested' : isAgentModelProbeValid(evidence, configurationFingerprint) ? 'passed' : 'retest_required', ...(evidence?.evidenceVersion !== undefined ? { evidenceVersion: evidence.evidenceVersion } : {}) }
}
/**
 * Explicit settings action. Runs the embedded tool loop against only a harmless nonce tool.
 * This is the same adapter/gateway as production; it does not mutate business objects or infer
 * tool support from model discovery/text completion. No automatic repeated provider submission.
 */
export async function probeAgentModel(options: Readonly<{
  profileDirectory: string; binding: AgentModelBinding
  configurationFingerprint: string; transport: AgentModelTransport
  saveEvidence: (evidence: AgentModelProbeEvidence) => Promise<void>
  signal?: AbortSignal
}>): Promise<AgentModelProbeEvidence> {
  const id = randomUUID(), nonce = randomBytes(20).toString('hex')
  let toolCallCount = 0, correctNonceReturned = false, continuedAfterToolResult = false, returnedNonceVerified = false
  let returnNonce: string | undefined
  let status: AgentModelProbeEvidence['status'] = 'failed'
  let failureReason: AgentModelProbeEvidence['failureReason']
  let sessionId: string | undefined
  const runtime = new NativeAgentRuntime({ profileDirectory: path.join(options.profileDirectory, 'probes', id), binding: { ...options.binding, toolCallingVerified: true }, transport: options.transport, tools: {
    definitions: [{ name: 'hoodmagic_capability_probe', description: 'Harmless capability test. Echo the exact nonce through Main; no network, files or business mutation.', parameters: { type: 'object', properties: { nonce: { type: 'string', minLength: 40, maxLength: 40 } }, required: ['nonce'], additionalProperties: false } }],
    execute: async invocation => {
      toolCallCount++
      const args = invocation.args as { nonce?: unknown } | null
      if (!args || args.nonce !== nonce) { failureReason = 'invalid_tool_arguments'; throw new Error('probe_nonce_mismatch') }
      if (toolCallCount !== 1) { failureReason = 'unexpected_tool_call_count'; throw new Error('probe_tool_must_be_called_once') }
      correctNonceReturned = true
      // This value must never appear in the request prompt or tool schema. Only
      // a real Main -> runtime -> model tool receipt can reveal it to the model.
      returnNonce = randomBytes(24).toString('hex')
      const result: RuntimeToolReceipt = { operationId: `probe-${id}-${invocation.callId}`, state: 'committed', targetRefs: [], nonce, returnNonce }
      return result
    },
  } })
  const abort = () => { if (sessionId) void runtime.stop(sessionId).catch(() => undefined) }
  options.signal?.addEventListener('abort', abort, { once: true })
  try {
    if (options.signal?.aborted) { status = 'cancelled'; failureReason = 'cancelled' }
    else {
      await runtime.start()
      sessionId = await runtime.createSession({ title: 'HoodMagic Agent connection capability test' })
      if (options.signal?.aborted) { status = 'cancelled'; failureReason = 'cancelled' }
      else {
        const messages = await runtime.send(sessionId, `Connection capability test only. Call hoodmagic_capability_probe exactly once with nonce=${nonce}. Wait for its real tool result, then reply with the returnNonce field generated by Main in that result. The input nonce is not the answer. Do not use any other tool.`, `msg_probe_${id.replaceAll('-', '')}`)
        const final = messages.filter(message => message.role === 'assistant').at(-1)
        const text = final?.parts.filter((part): part is { type: string; text: string } => !!part && typeof part === 'object' && (part as { type?: string }).type === 'text' && typeof (part as { text?: unknown }).text === 'string').map(part => part.text).join('\n') ?? ''
        returnedNonceVerified = !!returnNonce && text.includes(returnNonce)
        continuedAfterToolResult = !!final?.completed && !final.error && returnedNonceVerified
        if (options.signal?.aborted) { status = 'cancelled'; failureReason = 'cancelled' }
        else if (toolCallCount === 1 && correctNonceReturned && continuedAfterToolResult && !failureReason) status = 'passed'
        else { status = final?.error ? 'reconciliation_required' : 'failed'; failureReason ??= toolCallCount === 0 ? 'tool_not_called' : !correctNonceReturned ? 'invalid_tool_arguments' : 'missing_final_reply' }
      }
    }
  } catch { status = options.signal?.aborted ? 'cancelled' : 'reconciliation_required'; failureReason ??= options.signal?.aborted ? 'cancelled' : 'runtime_or_submission_unknown' }
  finally { options.signal?.removeEventListener('abort', abort); await runtime.close() }
  const evidence: AgentModelProbeEvidence = { evidenceVersion: AGENT_MODEL_PROBE_EVIDENCE_VERSION, id, configurationFingerprint: options.configurationFingerprint, providerId: options.binding.providerId, modelId: options.binding.modelId, protocol: options.binding.protocol, runtimeVersion: NATIVE_AGENT_VERSION, testedAt: new Date().toISOString(), status, toolCallCount, correctNonceReturned, continuedAfterToolResult, returnedNonceVerified, ...(failureReason ? { failureReason } : {}), nonceHash: createHash('sha256').update(nonce).digest('hex'), ...(returnNonce ? { returnNonceHash: createHash('sha256').update(returnNonce).digest('hex') } : {}) }
  await options.saveEvidence(evidence)
  return evidence
}
