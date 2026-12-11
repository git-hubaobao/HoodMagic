import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Contracts'
import type { TextInputPolicyPublicDto } from '../../../shared/textInputPolicy'
import { resolveTextExecutionBinding } from '../../features/generation/text/TextExecutionBinding'
import { resolveTextInputPolicy } from '../../media/textModelCapabilities'
import type { AgentModelBinding } from './contracts'
import { creativeFingerprint } from '../CreativeStore'

/** These are application admission budgets, never an assertion about a vendor's
 * context window. The current catalog has output-token and input-character
 * metadata, but no verified context-token metadata. Keep that distinction in
 * the frozen binding and its capability-test fingerprint. */
export const AGENT_CONTEXT_POLICY = Object.freeze({
  version: 1 as const,
  source: 'conservative_application' as const,
  contextTokens: 65_536,
  reservedTokens: 1_024,
  estimator: 'utf8_bytes_div_2' as const,
})
/** Retain input/tool capacity even when a configured model allows 32k output.
 * This product request budget is not the model's advertised maximum. */
export const AGENT_REQUEST_OUTPUT_TOKEN_BUDGET = 16_384

export function resolveAgentModelPolicy(
  resolved: MainOnlyResolvedProviderRuntimeBinding,
  catalogPolicy: TextInputPolicyPublicDto,
) {
  if (!resolved.adapterId.endsWith('.responses') && !resolved.adapterId.endsWith('.chat-completions') && resolved.adapterId !== 'volcengine.ark-chat-completions') {
    throw new Error('This model protocol has not been adapted for Agent tool calling.')
  }
  // Reuse the production text resolver: exact adapted metadata, explicit
  // restrictions and the user's connection token-parameter choice all apply.
  const execution = resolveTextExecutionBinding(resolved)
  const protocol = execution.capabilities.protocol === 'responses' ? 'responses' : 'chat_completions'
  const policy = resolveTextInputPolicy(resolved.upstreamModel, execution.capabilities, {
    protocol: protocol === 'responses' ? 'responses' : 'chat-completions',
    adapterId: resolved.adapterId,
    basicCompatible: catalogPolicy.source === 'basic-compatible',
  })
  const parameters = policy.parameters!
  const configuredMaxOutputTokens = Math.min(parameters.maxOutputTokens, catalogPolicy.parameters?.maxOutputTokens ?? parameters.maxOutputTokens)
  const maxOutputTokens = Math.min(configuredMaxOutputTokens, AGENT_REQUEST_OUTPUT_TOKEN_BUDGET)
  const binding = {
    providerId: resolved.providerProfileId,
    modelId: resolved.upstreamModel,
    protocol,
    tokenParameter: execution.capabilities.tokenParameter,
    maxOutputTokens,
    configuredMaxOutputTokens,
    contextTokens: AGENT_CONTEXT_POLICY.contextTokens,
    contextPolicy: AGENT_CONTEXT_POLICY,
    outputLimitSource: maxOutputTokens < configuredMaxOutputTokens ? 'application' : parameters.limitSource ?? 'conservative',
    ...(execution.capabilities.maxInputChars === undefined ? {} : { maxInputChars: execution.capabilities.maxInputChars }),
    supportsImages: execution.capabilities.supportsImageInput === true,
  } satisfies Omit<AgentModelBinding, 'toolCallingVerified'>
  return { binding, baseUrl: execution.baseUrl, executionScope: execution.executionScope }
}

export function agentModelConfigurationFingerprint(resolved: MainOnlyResolvedProviderRuntimeBinding, effective: ReturnType<typeof resolveAgentModelPolicy>): string {
  return creativeFingerprint({ model: resolved.modelConfigId, upstreamModel: resolved.upstreamModel, adapter: resolved.adapterId, transport: resolved.transport, executionScope: effective.executionScope, policy: effective.binding })
}

/** This estimate is an explicit application guard for the entire request,
 * including tool schemas/history. It is deliberately separate from the
 * catalog's character limit and is not an exact vendor tokenizer or proof of
 * its context capacity. The runtime receives this same application ceiling. */
export function assertAgentModelInputBudget(body: Record<string, unknown>, binding: AgentModelBinding, outputTokens: number): void {
  const context = { messages: body.messages, input: body.input, instructions: body.instructions, tools: body.tools }
  let imageCount=0,imageBytes=0
  const budgetContext=JSON.stringify(context,(_key,value:unknown)=>{
    if(typeof value!=='string'||!/^data:image\/(?:png|jpeg|webp|gif);base64,/u.test(value))return value
    if(!binding.supportsImages)throw new Error('agent_model_image_input_unsupported')
    const comma=value.indexOf(','),encoded=value.slice(comma+1)
    if(!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded))throw new Error('agent_image_payload_invalid')
    imageCount++;imageBytes+=Buffer.byteLength(encoded,'base64')
    if(imageCount>12||imageBytes>24*1024*1024)throw new Error('agent_image_payload_limit')
    return `[bounded native image ${imageCount}]`
  })
  const serialized = budgetContext
  if (binding.contextPolicy) {
    // Base64 is a transport encoding, not text tokens. This explicit fixed
    // application reserve is conservative accounting, not a vendor tokenizer.
    const estimatedTokens = Math.ceil(Buffer.byteLength(serialized, 'utf8') / 2) + imageCount*4096
    if (estimatedTokens + outputTokens + binding.contextPolicy.reservedTokens > binding.contextTokens) throw new Error('agent_context_budget_exceeded')
  }
  if (binding.maxInputChars !== undefined) {
    // maxInputChars is the adapted single-prompt text restriction. It is not
    // the model context window: history, business-object tool receipts and
    // tool declarations use the separate complete-request budget above.
    const count = (value: unknown): number => typeof value === 'string' ? value.length : Array.isArray(value) ? value.reduce((sum, item) => sum + count(item), 0) : value && typeof value === 'object' ? count((value as Record<string, unknown>).text ?? (value as Record<string, unknown>).content) : 0
    const messages = Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []
    const latestUser = messages.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && item.role === 'user').at(-1)
    const prompt = latestUser?.content ?? (typeof body.input === 'string' ? body.input : undefined)
    if (count(prompt) > binding.maxInputChars) throw new Error('agent_input_character_budget_exceeded')
  }
}

export function openCodeAgentModelConfiguration(binding: AgentModelBinding) {
  return { name: 'Creative agent', tool_call: true, attachment: binding.supportsImages ?? false, modalities:{input:binding.supportsImages?['text','image']:['text'],output:['text']}, limit: { context: binding.contextTokens, output: binding.maxOutputTokens } }
}
