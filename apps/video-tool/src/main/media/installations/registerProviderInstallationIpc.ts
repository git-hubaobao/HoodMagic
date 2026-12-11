import { projectTextInputPolicyForIpc } from '../../../shared/textInputPolicy'
import type {
  AddManagedProviderModelRequest,
  AddSelectedProviderModelsRequest,
  CancelProviderModelPreviewRequest,
  ManagedProviderModelPublicDto,
  PreviewProviderModelsRequest,
  RemoveManagedProviderModelRequest,
  RemoveManagedProviderModelsRequest,
  RemoveProviderInstallationRequest,
  InspectProviderInstallationRemovalRequest,
  RenameManagedProviderModelRequest,
  RestoreManagedProviderModelRequest,
  SetDefaultManagedProviderModelRequest,
  SetManagedProviderModelEnabledRequest,
  SetProviderInstallationEnabledRequest,
  SyncProviderModelsRequest,
  TestProviderInstallationRequest,
  UpsertProviderInstallationRequest,
} from '../../../shared/providerInstallationContracts'
import { PROVIDER_INSTALLATION_IPC_CHANNELS } from '../../../shared/providerInstallationContracts'
import { MEDIA_IPC_CHANNELS } from '../../../shared/videoIpcChannels'
import type { ImageIpcHandler, ImageIpcRegistrar } from '../../images/registerImageIpcContracts'
import { ImageIpcValidationError } from '../../images/registerImageIpcContracts'
import { safeHandler } from '../../images/registerImageIpcSafety'
import { assertArgumentCount, assertJsonSize } from '../../images/registerImageIpcValidation'
import type { ProviderInstallationRemovalService } from './ProviderInstallationRemovalService'
import { type ProviderInstallationService, ProviderInstallationServiceError } from './ProviderInstallationService'
import {
  failProviderInstallation,
  validateProviderInstallationFingerprint,
  validateProviderInstallationIdentifier,
  validateProviderInstallationUpstreamModel,
} from './ProviderInstallationValidation'
import { ProviderPreviewWindowOwnership } from './ProviderPreviewWindowOwnership'
import type { TextModelExecutionPublicDto } from '../../../shared/textModelExecution'

export type ProviderInstallationIpcDependencies = Readonly<{
  resolveTextModelExecution?: (modelConfigId: string) => Promise<TextModelExecutionPublicDto | undefined>
  providerInstallationService: ProviderInstallationService
  providerInstallationRemovalService?: ProviderInstallationRemovalService
}>

const parseRequest = <T>(args: readonly unknown[]): T => {
  assertArgumentCount(args, 1)
  assertJsonSize(args[0])
  if (!args[0] || typeof args[0] !== 'object' || Array.isArray(args[0])) {
    throw new ImageIpcValidationError('request must be an object.')
  }
  return args[0] as T
}

const parseManualModelRequest = (args: readonly unknown[]): AddManagedProviderModelRequest => {
  const request = parseRequest<Record<string, unknown>>(args)
  if (
    Object.keys(request).some(
      (key) =>
        !['registryFingerprint', 'providerInstallationId', 'upstreamModel', 'displayName', 'templateId'].includes(key),
    )
  )
    return failProviderInstallation('provider_installation_invalid')
  validateProviderInstallationFingerprint(request.registryFingerprint)
  validateProviderInstallationIdentifier(request.providerInstallationId)
  validateProviderInstallationUpstreamModel(request.upstreamModel)
  return request as AddManagedProviderModelRequest
}

const parseManagedModelRemovalBatchRequest = (args: readonly unknown[]): RemoveManagedProviderModelsRequest => {
  const request = parseRequest<Record<string, unknown>>(args)
  if (
    Object.keys(request).length !== 2 ||
    Object.keys(request).some((key) => !['registryFingerprint', 'modelConfigIds'].includes(key))
  ) {
    return failProviderInstallation('provider_installation_invalid')
  }
  return request as RemoveManagedProviderModelsRequest
}

const publicManagedModelReasonCodes = new Set([
  'adapter_contract_invalid',
  'adapter_executor_missing',
  'adapter_runtime_missing',
  'adapter_runtime_not_initialized',
  'adapter_surface_unavailable',
  'configuration_incomplete',
  'configuration_invalid',
  'credential_unusable',
  'model_disabled',
  'model_protocol_retired',
  'model_runtime_unavailable',
  'model_support_descriptor_missing',
  'model_support_evidence_conflict',
  'model_support_evidence_missing',
  'official_video_service_required',
  'provider_connection_disabled',
  'provider_profile_disabled',
])

/** Retain reviewed readiness reasons without exposing arbitrary diagnostic strings. */
const projectManagedModelReasonForIpc = (
  model: ManagedProviderModelPublicDto,
): Pick<ManagedProviderModelPublicDto, 'reasonCode'> =>
  model.runtimeReadiness === 'unavailable' && model.reasonCode
    ? {
        reasonCode: publicManagedModelReasonCodes.has(model.reasonCode)
          ? model.reasonCode
          : 'model_runtime_unavailable',
      }
    : {}

/**
 * The service already produces public DTOs, but keep the IPC boundary
 * defensive so a future service-side projection regression cannot publish
 * Main-only transport or credential topology to a Renderer.
 */
const projectManagedModelsForIpc = (
  models: readonly ManagedProviderModelPublicDto[],
): readonly ManagedProviderModelPublicDto[] =>
  Object.freeze(
    models.map((model) =>
      Object.freeze({
        id: model.id,
        providerInstallationId: model.providerInstallationId,
        mediaKind: model.mediaKind,
        ...(model.textInputPolicy ? { textInputPolicy: projectTextInputPolicyForIpc(model.textInputPolicy) } : {}),
        ...(model.textCompatibility === 'unverified' ? { textCompatibility: 'unverified' as const } : {}),
        ...(model.textExecution ? {
          textExecution: {
            verificationScope: 'text-protocol-execution' as const,
            protocol: model.textExecution.protocol,
            tokenParameter: model.textExecution.tokenParameter,
            verification: model.textExecution.verification,
            ...(model.textExecution.lastExecution ? {
              lastExecution: {
                state: model.textExecution.lastExecution.state,
                completedAt: model.textExecution.lastExecution.completedAt,
              },
            } : {}),
          },
        } : {}),
        ...(model.surfaces ? { surfaces: model.surfaces.filter(surface => surface === 'chat' || surface === 'canvas') } : {}),
        ...(model.audioIntent ? { audioIntent: model.audioIntent } : {}),
        displayName: model.displayName,
        upstreamModel: model.upstreamModel,
        enabled: model.enabled,
        runtimeReadiness: model.runtimeReadiness,
        ...projectManagedModelReasonForIpc(model),
        availability: model.availability,
        catalogSource: model.catalogSource,
        supportState: model.supportState,
        lifecycle: model.lifecycle,
        isDefault: model.isDefault,
      }),
    ),
  )

export const registerProviderInstallationIpc = (
  registrar: ImageIpcRegistrar,
  dependencies: ProviderInstallationIpcDependencies,
): void => {
  const previews = new ProviderPreviewWindowOwnership((providerInstallationId) => {
    void dependencies.providerInstallationService.cancelProviderModelPreview({ providerInstallationId })
  })
  const handle = (channel: string, handler: ImageIpcHandler): void =>
    registrar.handle(
      channel,
      safeHandler(async (event, ...args) => {
        try {
          return await handler(event, ...args)
        } catch (error) {
          if (error instanceof ProviderInstallationServiceError) {
            throw new ImageIpcValidationError(error.code)
          }
          if (
            error instanceof Error &&
            [
              'provider_model_preview_expired',
              'provider_model_preview_cancelled',
              'provider_model_discovery_target_changed',
              'provider_model_selection_invalid',
              'provider_model_selection_conflict',
              'provider_model_preview_conflict',
              'provider_installation_model_not_supported',
              'provider_installation_model_runtime_unavailable',
            ].includes(error.message)
          )
            throw new ImageIpcValidationError(error.message)
          throw error
        }
      }),
    )

  handle(MEDIA_IPC_CHANNELS.listProviderInstallationDefinitions, async (_event, ...args) => {
    assertArgumentCount(args, 0)
    return dependencies.providerInstallationService.listProviderDefinitions()
  })
  handle(PROVIDER_INSTALLATION_IPC_CHANNELS.getProviderInstallationEditorData, async (_event, ...args) => {
    return dependencies.providerInstallationService.getProviderInstallationEditorData(parseRequest(args))
  })
  handle(MEDIA_IPC_CHANNELS.listProviderInstallations, async (_event, ...args) => {
    assertArgumentCount(args, 0)
    return dependencies.providerInstallationService.listProviderInstallations()
  })
  handle(MEDIA_IPC_CHANNELS.upsertProviderInstallation, async (_event, ...args) =>
    dependencies.providerInstallationService.upsertProviderInstallation(
      parseRequest<UpsertProviderInstallationRequest>(args),
    ),
  )
  handle(PROVIDER_INSTALLATION_IPC_CHANNELS.inspectProviderInstallationRemoval, async (_event, ...args) => {
    const request = parseRequest<InspectProviderInstallationRemovalRequest>(args)
    if (!dependencies.providerInstallationRemovalService) return failProviderInstallation('provider_installation_invalid')
    return dependencies.providerInstallationRemovalService.inspectProviderInstallationRemoval(request)
  })
  handle(MEDIA_IPC_CHANNELS.removeProviderInstallation, async (_event, ...args) => {
    const request = parseRequest<RemoveProviderInstallationRequest>(args)
    if (!dependencies.providerInstallationRemovalService) throw new ImageIpcValidationError('Removal is unavailable.')
    await dependencies.providerInstallationRemovalService.removeProviderInstallation(request)
  })
  handle(MEDIA_IPC_CHANNELS.removeManagedProviderModel, async (_event, ...args) => {
    const request = parseRequest<RemoveManagedProviderModelRequest>(args)
    if (!dependencies.providerInstallationRemovalService) throw new ImageIpcValidationError('Removal is unavailable.')
    await dependencies.providerInstallationRemovalService.removeManagedModel(request)
  })
  handle(MEDIA_IPC_CHANNELS.removeManagedProviderModels, async (_event, ...args) => {
    const request = parseManagedModelRemovalBatchRequest(args)
    if (!dependencies.providerInstallationRemovalService) throw new ImageIpcValidationError('Removal is unavailable.')
    await dependencies.providerInstallationRemovalService.removeManagedModels(request)
  })
  handle(PROVIDER_INSTALLATION_IPC_CHANNELS.previewProviderModels, async (event, ...args) => {
    const request = parseRequest<PreviewProviderModelsRequest>(args)
    const installationId = validateProviderInstallationIdentifier(request.providerInstallationId)
    const revision = previews.begin(event, installationId)
    const result = await dependencies.providerInstallationService.previewProviderModels(request)
    previews.complete(installationId, revision, result.previewToken)
    return result
  })
  handle(PROVIDER_INSTALLATION_IPC_CHANNELS.cancelProviderModelPreview, async (event, ...args) => {
    const request = parseRequest<CancelProviderModelPreviewRequest>(args)
    const installationId = validateProviderInstallationIdentifier(request.providerInstallationId)
    previews.release(event, installationId, request.previewToken)
  })
  handle(PROVIDER_INSTALLATION_IPC_CHANNELS.addSelectedProviderModels, async (event, ...args) => {
    const request = parseRequest<AddSelectedProviderModelsRequest>(args)
    previews.assert(event, request.providerInstallationId, request.previewToken)
    return dependencies.providerInstallationService.addSelectedProviderModels(request)
  })
  handle(PROVIDER_INSTALLATION_IPC_CHANNELS.renameManagedProviderModel, async (_event, ...args) =>
    dependencies.providerInstallationService.renameManagedModel(parseRequest<RenameManagedProviderModelRequest>(args)),
  )
  handle(PROVIDER_INSTALLATION_IPC_CHANNELS.addManagedProviderModel, async (_event, ...args) =>
    dependencies.providerInstallationService.addManagedModel(parseManualModelRequest(args)),
  )
  handle(PROVIDER_INSTALLATION_IPC_CHANNELS.restoreManagedProviderModel, async (_event, ...args) => {
    const request = parseRequest<RestoreManagedProviderModelRequest>(args)
    if (!dependencies.providerInstallationRemovalService) throw new ImageIpcValidationError('Removal is unavailable.')
    return dependencies.providerInstallationRemovalService.restoreManagedModel(request)
  })
  handle(MEDIA_IPC_CHANNELS.setProviderInstallationEnabled, async (_event, ...args) =>
    dependencies.providerInstallationService.setProviderInstallationEnabled(
      parseRequest<SetProviderInstallationEnabledRequest>(args),
    ),
  )
  handle(MEDIA_IPC_CHANNELS.testProviderInstallation, async (_event, ...args) =>
    dependencies.providerInstallationService.testProviderInstallation(
      parseRequest<TestProviderInstallationRequest>(args),
    ),
  )
  handle(MEDIA_IPC_CHANNELS.syncProviderModels, async (_event, ...args) =>
    dependencies.providerInstallationService.syncProviderModels(parseRequest<SyncProviderModelsRequest>(args)),
  )
  handle(MEDIA_IPC_CHANNELS.listManagedProviderModels, async (_event, ...args) => {
    assertArgumentCount(args, 0)
    const models = await dependencies.providerInstallationService.listManagedModels()
    return projectManagedModelsForIpc(await Promise.all(models.map(async (model) => {
      if (model.mediaKind !== 'text' || model.lifecycle !== 'managed' || !dependencies.resolveTextModelExecution) return model
      const textExecution = await dependencies.resolveTextModelExecution(model.id)
      return textExecution ? { ...model, textExecution } : model
    })))
  })
  handle(MEDIA_IPC_CHANNELS.setManagedProviderModelEnabled, async (_event, ...args) => {
    const request = parseRequest<SetManagedProviderModelEnabledRequest>(args)
    if (!dependencies.providerInstallationRemovalService) {
      throw new ImageIpcValidationError('Model management is unavailable.')
    }
    await dependencies.providerInstallationRemovalService.setManagedModelsEnabled(request)
    const firstModelConfigId = 'modelConfigId' in request ? request.modelConfigId : request.modelConfigIds[0]
    const updated = (await dependencies.providerInstallationService.listManagedModels()).find(
      (candidate) => candidate.id === firstModelConfigId,
    )
    if (!updated) throw new ImageIpcValidationError('Managed model is unavailable.')
    return projectManagedModelsForIpc([updated])[0]
  })
  handle(MEDIA_IPC_CHANNELS.setDefaultManagedProviderModel, async (_event, ...args) =>
    dependencies.providerInstallationService.setDefaultManagedModel(
      parseRequest<SetDefaultManagedProviderModelRequest>(args),
    ),
  )
}
