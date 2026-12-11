import { createHash } from 'node:crypto'
import { thirdPartyOperationUrl } from '@hoodmagic/provider-adapters'
import { textGenerationInputLimits } from '@hoodmagic/video-core'
import {
  createBuiltInModelSupportDescriptors,
  findExactModelSupportDescriptor,
} from '../../../media/discovery/ModelSupportRegistry'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Contracts'
import { builtInModelPresets } from '../../../media/registry/builtInProviderPresets'
import { resolveTextModelCapabilities, type TextModelCapabilityInput } from '../../../media/textModelCapabilities'
import type { TextExecutionScope } from './TextExecutionScope'
import { isTextRuntimeAdapterId, type TextRuntimeBindingSnapshot } from './TextRequestMapper'

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const reviewedDescriptors = createBuiltInModelSupportDescriptors(builtInModelPresets())
const fail = (
  code: 'text_binding_scope_missing' | 'text_binding_scope_changed' | 'text_protocol_unsupported',
): never => {
  throw Object.assign(new Error('The immutable text execution binding is unavailable or changed.'), { code })
}

/** Main-only resolution. Never hashes or serializes a secret; credential rotations get new binding identities. */
export const resolveTextExecutionBinding = (binding: MainOnlyResolvedProviderRuntimeBinding) => {
  if (!isTextRuntimeAdapterId(binding.adapterId) || binding.contractVersion !== 1) {
    return fail('text_protocol_unsupported')
  }
  if (!binding.credentialBindingId) return fail('text_binding_scope_missing')
  const endpoint = binding.transport?.endpoint ?? binding.endpointConfig.baseUrl
  if (typeof endpoint !== 'string' || !endpoint) return fail('text_binding_scope_missing')
  const baseUrl =
    binding.providerDefinitionId === 'third-party-compatible' ? thirdPartyOperationUrl(endpoint, '/v1') : endpoint
  const reviewed = findExactModelSupportDescriptor(reviewedDescriptors, {
    providerDefinitionId: binding.providerDefinitionId ?? '',
    upstreamModel: binding.upstreamModel,
    adapterId: binding.adapterId,
    mediaKind: 'text',
    contractVersion: 1,
  })
  const savedMaxInputChars = binding.capabilityValues.maxInputChars
  if (
    savedMaxInputChars !== undefined &&
    (typeof savedMaxInputChars !== 'number' ||
      !Number.isSafeInteger(savedMaxInputChars) ||
      savedMaxInputChars < 1 ||
      savedMaxInputChars > textGenerationInputLimits.maxTotalInputCharacters)
  ) {
    return fail('text_protocol_unsupported')
  }
  const reviewedMaxInputChars = reviewed?.capabilityValues.maxInputChars
  // A generic installation template may retain a reviewed model identity.
  // Protocol is a user override, but generic token/advanced defaults cannot replace exact evidence.
  const values = reviewed
    ? {
        ...reviewed.capabilityValues,
        ...(binding.capabilityValues.protocol === undefined ? {} : { protocol: binding.capabilityValues.protocol }),
        // Saved capability restrictions remain authoritative. Exact model
        // evidence may grant adaptation, but cannot undo an explicit disable.
        ...(binding.capabilityValues.supportsImageInput === false ? { supportsImageInput: false } : {}),
        ...(typeof binding.capabilityValues.maxOutputTokens === 'number' ? { maxOutputTokens: Math.min(binding.capabilityValues.maxOutputTokens, typeof reviewed.capabilityValues.maxOutputTokens === 'number' ? reviewed.capabilityValues.maxOutputTokens : 1_000_000) } : {}),
        ...(savedMaxInputChars === undefined
          ? {}
          : {
              maxInputChars: Math.min(
                savedMaxInputChars,
                typeof reviewedMaxInputChars === 'number'
                  ? reviewedMaxInputChars
                  : textGenerationInputLimits.maxTotalInputCharacters,
              ),
            }),
      }
    : binding.capabilityValues
  const capabilities = resolveTextModelCapabilities(
    binding.upstreamModel,
    values as TextModelCapabilityInput,
    binding.endpointConfig,
    {
      // A relay's explicit connection contract is not an official model
      // parameter guarantee. Honor its saved Chat token choice, never retry
      // with the other field after an upstream rejection.
      inheritChatTokenParameter:
        (!reviewed ||
          (binding.providerDefinitionId === 'third-party-compatible' &&
            binding.endpointConfig.chatTokenParameter !== undefined)) &&
        binding.adapterId === 'openai.chat-completions',
    },
  )
  const protocol = capabilities.protocol ?? 'chat-completions'
  if (
    protocol === 'responses' &&
    binding.adapterId !== 'openai.chat-completions' &&
    binding.adapterId !== 'volcengine.ark-chat-completions' &&
    binding.adapterId !== 'minimax.responses' &&
    binding.adapterId !== 'bailian.responses'
  ) {
    return fail('text_protocol_unsupported')
  }
  const endpointRevision = digest([binding.endpointSchemaId, baseUrl])
  const accountRevision = digest(['text-account-v1', binding.providerConnectionId, binding.credentialBindingId])
  const identity = [
    binding.modelConfigId,
    binding.providerProfileId,
    binding.providerConnectionId,
    binding.adapterId,
    binding.contractVersion,
    binding.upstreamModel,
    protocol,
    capabilities.tokenParameter,
    endpointRevision,
    accountRevision,
    capabilities,
  ]
  const executionScope: TextExecutionScope = Object.freeze({
    version: 1,
    protocol: (binding.adapterId === 'minimax.anthropic' || binding.adapterId === 'bailian.anthropic') ? 'anthropic-messages' : binding.adapterId === 'bailian.dashscope' ? 'dashscope-generation' : (binding.adapterId === 'google.gemini-text') ? 'gemini-generate-content' : protocol,
    tokenParameter: capabilities.tokenParameter,
    endpointRevision,
    accountRevision,
    evidenceScope: digest(identity),
  })
  const snapshot: TextRuntimeBindingSnapshot = Object.freeze({
    modelConfigId: binding.modelConfigId,
    providerProfileId: binding.providerProfileId,
    providerConnectionId: binding.providerConnectionId,
    adapterId: binding.adapterId,
    contractVersion: 1,
    upstreamModel: binding.upstreamModel,
    executionScope,
  })
  return { snapshot, executionScope, capabilities, baseUrl }
}
