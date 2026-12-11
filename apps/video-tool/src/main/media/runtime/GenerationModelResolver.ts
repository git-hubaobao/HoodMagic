import { resolveManualModelSupport } from '../discovery/CompatibleTextModelSupport'
import type { ModelSupportDescriptor } from '../discovery/ModelSupportRegistry'
import { ModelSupportRegistry } from '../discovery/ModelSupportRegistry'
import type {
  ProviderConfigurationV5MediaModelConfig,
  ProviderConfigurationV5ProviderProfile,
} from '../mediaConfigurationV5Contracts'
import type { ModelSurfaceAvailability, ProtocolSurfaceAvailability } from './ProviderGenerationContracts'
import type { ProviderProtocolAvailabilityMatrix } from './ProviderProtocolAvailabilityMatrix'
import { matchesModelSupportCapabilityContract } from '../textProtocolCapabilityContract'

export type { ModelSupportDescriptor } from '../discovery/ModelSupportRegistry'
export type { ModelSurfaceAvailability } from './ProviderGenerationContracts'

export type ResolvedGenerationModel = Readonly<{
  supported: boolean
  reasonCode?: string
  surfaces: ModelSurfaceAvailability
}>

const unavailable = (reasonCode: string): ProtocolSurfaceAvailability => ({ state: 'unavailable', reasonCode })

/**
 * Makes explicit that a remotely or manually named model is not runnable
 * without an audited support descriptor and a composed provider runtime.
 */
export class GenerationModelResolver {
  readonly #supportRegistry: ModelSupportRegistry

  constructor(
    supports: readonly ModelSupportDescriptor[],
    private readonly availability: ProviderProtocolAvailabilityMatrix,
  ) {
    this.#supportRegistry = new ModelSupportRegistry(supports)
  }

  resolve(
    profile: ProviderConfigurationV5ProviderProfile,
    model: ProviderConfigurationV5MediaModelConfig,
  ): ResolvedGenerationModel {
    // Persistence normalization is not evidence that an old official snapshot
    // was valid. Retain this refusal even if later edits happen to match the
    // current descriptor; ordinary rename/enable operations do not repair it.
    if (model.arkRevision3RepairBlocked === true) {
      const reasonCode = 'model_support_evidence_conflict'
      return { supported: false, reasonCode, surfaces: {
        chat: unavailable(reasonCode), canvas: unavailable(reasonCode),
      } }
    }
    const template =
      model.templateId !== undefined && model.templateVersion === 1
        ? resolveManualModelSupport(
            profile.providerDefinitionId,
            model.upstreamModel,
            model.templateId,
            this.#supportRegistry,
          )
        : undefined
    const validTemplate =
      template &&
      model.adapterId === template.adapterId &&
      model.contractVersion === template.contractVersion &&
      model.mediaKind === template.mediaKind &&
      model.capabilitySchemaId === template.capabilitySchemaId &&
      matchesModelSupportCapabilityContract(template, model.capabilityValues)
    const descriptor =
      model.templateId !== undefined
        ? validTemplate
          ? template
          : undefined
        : this.#supportRegistry.matchRuntime({
            providerDefinitionId: profile.providerDefinitionId,
            upstreamModel: model.upstreamModel,
            adapterId: model.adapterId,
            contractVersion: model.contractVersion,
            mediaKind: model.mediaKind,
          })
    if (!descriptor || model.capabilitySchemaId !== descriptor.capabilitySchemaId ||
      !matchesModelSupportCapabilityContract(descriptor, model.capabilityValues)) {
      const reasonCode = descriptor ? 'model_support_evidence_conflict' :
        this.#supportRegistry.getAdmissionReason({ providerDefinitionId: profile.providerDefinitionId, upstreamModel: model.upstreamModel,
          adapterId: model.adapterId, contractVersion: model.contractVersion, mediaKind: model.mediaKind }) ?? 'model_support_evidence_conflict'
      return {
        supported: false,
        reasonCode,
        surfaces: {
          chat: unavailable(reasonCode),
          canvas: unavailable(reasonCode),
        },
      }
    }
    const protocol = this.availability.get(model.adapterId, model.contractVersion)
    if (!protocol) {
      return {
        supported: false,
        reasonCode: 'adapter_runtime_missing',
        surfaces: { chat: unavailable('adapter_runtime_missing'), canvas: unavailable('adapter_runtime_missing') },
      }
    }
    const surfaces: ModelSurfaceAvailability = {
      chat: descriptor.requiredSurfaces.includes('chat') ? protocol.surfaces.chat : { state: 'not_applicable' },
      canvas: descriptor.requiredSurfaces.includes('canvas') ? protocol.surfaces.canvas : { state: 'not_applicable' },
    }
    const requiredSurfaceStates = descriptor.requiredSurfaces.map((surface) => surfaces[surface])
    if (requiredSurfaceStates.some((surface) => surface.state === 'ready')) {
      return { supported: true, surfaces }
    }
    const unavailableSurface = requiredSurfaceStates.find((surface) => surface.state === 'unavailable')
    return {
      supported: false,
      reasonCode: unavailableSurface?.reasonCode ?? 'adapter_surface_unavailable',
      surfaces,
    }
  }
}
