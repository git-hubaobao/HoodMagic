import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Service'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { StoryboardVideoBindingIdentity } from './StoryboardCellGenerationService'

/** Persist only stable public configuration identity and an exact capability fingerprint. */
export function storyboardVideoBindingIdentity(binding: MainOnlyResolvedProviderRuntimeBinding): StoryboardVideoBindingIdentity {
  if (binding.mediaKind !== 'video')
    throw new StoryboardInputError('storyboard_model_unavailable', 'The original video model binding is unavailable.')
  return Object.freeze({
    modelConfigId: binding.modelConfigId,
    providerProfileId: binding.providerProfileId,
    providerConnectionId: binding.providerConnectionId,
    adapterId: binding.adapterId,
    contractVersion: binding.contractVersion,
    upstreamModel: binding.upstreamModel,
    capabilityFingerprint: workbenchFingerprint({ schema: binding.capabilitySchemaId, values: binding.capabilityValues }),
  })
}

/** Queued runs and explicit retries must retain the accepted binding, including its exact capabilities. */
export function assertStoryboardVideoBindingIdentity(expected: unknown, binding: MainOnlyResolvedProviderRuntimeBinding): void {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected) ||
    workbenchFingerprint(expected) !== workbenchFingerprint(storyboardVideoBindingIdentity(binding)))
    throw new StoryboardInputError('storyboard_model_unavailable', 'The original video model binding changed. It was not replaced with the current draft model.')
}
