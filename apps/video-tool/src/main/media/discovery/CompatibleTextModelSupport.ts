import { isOfficialModelRetired } from '../registry/officialModelRetirements'
import { isValidProviderUpstreamModel } from '@hoodmagic/storage'
import type { ModelSupportDescriptor, ModelSupportRegistry } from './ModelSupportRegistry'

export const COMPATIBLE_TEXT_TEMPLATE_ID = 'openai-compatible-text-v1' as const
/** Explicit protocol admission grants basic text only, without proving upstream support. */
export const resolveCompatibleTextSupport = (
  providerDefinitionId: string,
  upstreamModel: string,
  registry?: ModelSupportRegistry,
): ModelSupportDescriptor | undefined => {
  if (
    !['openai-compatible', 'third-party-compatible'].includes(providerDefinitionId) ||
    !isValidProviderUpstreamModel(upstreamModel) ||
    ['gpt-image-1', 'gpt-image-1.5'].includes(upstreamModel) ||
    /^[a-z][a-z\d+.-]*:\/\//iu.test(upstreamModel)
  )
    return undefined
  const descriptor = registry?.matchRuntime({
    providerDefinitionId,
    upstreamModel,
    mediaKind: 'text',
    adapterId: 'openai.chat-completions',
    contractVersion: 1,
  })
  if (descriptor?.capabilityValues.textToText === true)
    return { ...descriptor, id: `template.${COMPATIBLE_TEXT_TEMPLATE_ID}`, upstreamModelIds: [upstreamModel] }
  // Known non-text contracts cannot be recast as text even on a relay connection.
  if (registry?.list().some((item) => item.upstreamModelIds.includes(upstreamModel) && item.mediaKind !== 'text'))
    return undefined
  // A reviewed identity bound to a different protocol is not an unknown model.
  if (registry?.list().some((item) => item.providerDefinitionId === providerDefinitionId && item.upstreamModelIds.includes(upstreamModel)))
    return undefined
  return Object.freeze({
    id: `template.${COMPATIBLE_TEXT_TEMPLATE_ID}`,
    providerDefinitionId,
    upstreamModelIds: Object.freeze([upstreamModel]),
    modelFamily: COMPATIBLE_TEXT_TEMPLATE_ID,
    adapterId: 'openai.chat-completions',
    contractVersion: 1,
    mediaKind: 'text',
    capabilitySchemaId: 'capability.openai.chat-completions.v1',
    capabilityValues: Object.freeze({
      textToText: true,
      supportsImageInput: false,
      tokenParameter: 'max_completion_tokens',
      supportsTemperature: false,
    }),
    requiredSurfaces: Object.freeze(['canvas'] as const),
    evidence: Object.freeze({
      sourceKind: 'protocol_template',
      sourceId: COMPATIBLE_TEXT_TEMPLATE_ID,
      contractRevision: 'basic-text-v1',
    }),
  })
}

/** Preset templates retain exact capabilities; the explicit basic template has its own bounded contract. */
export const resolveManualModelSupport = (
  providerDefinitionId: string,
  upstreamModel: string,
  templateId: string,
  registry: ModelSupportRegistry,
): ModelSupportDescriptor | undefined => {
  if (!isValidProviderUpstreamModel(upstreamModel) || isOfficialModelRetired(providerDefinitionId, upstreamModel)) return undefined
  if (templateId === COMPATIBLE_TEXT_TEMPLATE_ID)
    return resolveCompatibleTextSupport(providerDefinitionId, upstreamModel, registry)
  if (!templateId.startsWith('preset:')) return undefined
  const descriptor = registry
    .list()
    .find(
      (item) =>
        item.id === templateId.slice(7) &&
        item.providerDefinitionId === providerDefinitionId &&
        item.upstreamModelIds.includes(upstreamModel),
    )
  if (!descriptor || !['text', 'image'].includes(descriptor.mediaKind)) return undefined
  return { ...descriptor, id: `template.${templateId}`, upstreamModelIds: [upstreamModel] }
}
