import type { InterfaceLanguage } from '@hoodmagic/storage'

import type {
  AddManagedProviderModelRequest,
  AddSelectedProviderModelsRequest,
  AddSelectedProviderModelsResultPublicDto,
  ManagedProviderModelMediaKind,
  ManagedProviderModelPublicDto,
  ProviderCredentialUpdate,
  ProviderInstallationDefinitionPublicDto,
  ProviderInstallationEditorDataPublicDto,
  ProviderModelPreviewPublicDto,
  ProviderInstallationRemovalInspectionPublicDto,
  SetManagedProviderModelEnabledRequest,
  ProviderInstallationPublicDto as SharedProviderInstallationPublicDto,
  UpsertProviderInstallationRequest,
} from '../../../../shared/providerInstallationContracts'
import { getProviderInstallationLabel } from './providerInstallationLabels'

export type ProviderMediaKind = 'text' | 'image' | 'video' | 'audio'
export type ManagedModelMediaKind = ManagedProviderModelMediaKind

export type ProviderInstallationFieldPublicDto = Readonly<{
  key: string
  label: string
  control: 'text' | 'secret' | 'select'
  required: boolean
  advanced?: true
  defaultValue?: string
  options?: readonly Readonly<{ label: string; value: string }>[]
}>

export type ProviderDefinitionPublicDto = Readonly<{
  id: string
  label: string
  vendorGroupId: string
  vendorGroupLabel: string
  classification: 'official' | 'custom'
  officialSetup?: boolean
  compatibleProtocol?: boolean
  officialUrlPreset?: string
  mediaKinds: readonly ProviderMediaKind[]
  manualTemplates?: ProviderInstallationDefinitionPublicDto['manualTemplates']
  serviceScopes?: readonly Readonly<{ id: string; label: string; officialUrlPreset?: string }>[]
  fields: readonly ProviderInstallationFieldPublicDto[]
}>

export type ProviderInstallationPublicDto = Readonly<{
  id: string
  providerDefinitionId: string
  connectionKind?: 'official' | 'custom'
  serviceScope?: string
  vendorGroupId: string
  providerLabel: string
  label: string
  mediaKinds: readonly ProviderMediaKind[]
  modelCount: number
  configurationRevision?: string
  fieldStatuses: readonly Readonly<{ key: string; configured: boolean }>[]
  credentialState: 'missing' | 'configured' | 'unavailable'
  enabled: boolean
  lastTest?: Readonly<{
    state: 'succeeded' | 'failed' | 'unavailable' | 'confirmation_required' | 'unsupported'
    completedAt: string
  }>
  lastSync?: Readonly<{
    state: 'succeeded' | 'partial' | 'failed'
    completedAt: string
    reasonCodes: readonly string[]
  }>
}>

export type ManagedModelAvailability = ManagedProviderModelPublicDto['availability']
export type ManagedModelLifecycle = ManagedProviderModelPublicDto['lifecycle']
export type ManagedModelSupportState = ManagedProviderModelPublicDto['supportState']
export type ManagedModelCatalogSource = ManagedProviderModelPublicDto['catalogSource']

export type ManagedModelPublicDto = Readonly<{
  textExecution?: ManagedProviderModelPublicDto['textExecution']
  textCompatibility?: 'unverified'
  id: string
  installationId: string
  providerLabel: string
  label: string
  upstreamModel: string
  mediaKind: ManagedModelMediaKind
  audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound'
  availability: ManagedModelAvailability
  catalogSource: ManagedModelCatalogSource
  supportState: ManagedModelSupportState
  lifecycle: ManagedModelLifecycle
  runtimeReadiness: 'ready' | 'unavailable'
  reasonCode?: string
  surfaces?: readonly ('chat' | 'canvas')[]
  enabled: boolean
  isDefault: boolean
}>

export type ProviderInstallationUpsertRequest = Readonly<{
  providerInstallationId?: string
  providerDefinitionId: string
  connectionKind?: 'official' | 'custom'
  /**
   * Values live only for this save operation. The adapter partitions them from
   * the Main-reviewed manifest into URL/key or generic endpoint/secret maps.
   */
  configurationValues: Readonly<Record<string, string>>
  credentialUpdates?: Readonly<Record<string, ProviderCredentialUpdate>>
  serviceScope?: string
  label?: string
  enabled?: boolean
}>

export type ProviderModelSyncResultPublicDto = Readonly<{
  providerInstallationId: string
  state: 'succeeded' | 'partial' | 'failed'
  discoveredCount: number
  supportedCount: number
  unsupportedCount: number
  addedCount: number
  updatedCount: number
  withdrawnCount: number
  completedAt: string
  reasonCodes: readonly string[]
}>

export type ManagedModelFilters = Readonly<{
  installationId?: string
  mediaKind?: ManagedModelMediaKind
  availability?: ManagedModelAvailability
  lifecycle?: ManagedModelLifecycle
  search?: string
}>

export type ProviderInstallationSettingsApi = Readonly<{
  getProviderInstallationEditorData(request: {
    providerInstallationId: string
  }): Promise<ProviderInstallationEditorDataPublicDto>
  beginListRefresh(): void
  listProviderDefinitions(): Promise<readonly ProviderDefinitionPublicDto[]>
  listProviderInstallations(): Promise<readonly ProviderInstallationPublicDto[]>
  addProviderService?(request: {
    installationId: string
    mediaKind: 'video' | 'audio'
    apiKey?: string
  }): Promise<ProviderInstallationPublicDto>
  upsertProviderInstallation(request: ProviderInstallationUpsertRequest): Promise<ProviderInstallationPublicDto>
  setProviderInstallationEnabled(request: Readonly<{ installationId: string; enabled: boolean }>): Promise<void>
  inspectProviderInstallationRemoval(request: Readonly<{ installationId: string }>): Promise<ProviderInstallationRemovalInspectionPublicDto>
  removeProviderInstallation(request: Readonly<{ installationId: string; confirmationToken?: string }>): Promise<void>
  testProviderInstallation(
    request: Readonly<{ installationId: string }>,
  ): Promise<NonNullable<ProviderInstallationPublicDto['lastTest']>>
  listManagedModels(filters?: ManagedModelFilters): Promise<readonly ManagedModelPublicDto[]>
  setManagedModelEnabled(request: Readonly<{ modelConfigId: string; enabled: boolean }>): Promise<void>
  setManagedModelsEnabled(request: Readonly<{ modelConfigIds: readonly string[]; enabled: boolean }>): Promise<void>
  removeManagedModel(request: Readonly<{ modelConfigId: string }>): Promise<void>
  removeManagedModels(request: Readonly<{ modelConfigIds: readonly string[] }>): Promise<void>
  cancelProviderModelPreview(
    request: Readonly<{ providerInstallationId: string; previewToken?: string }>,
  ): Promise<void>
  renameManagedModel(request: Readonly<{ modelConfigId: string; displayName: string }>): Promise<unknown>
  previewProviderModels(request: Readonly<{ installationId: string }>): Promise<ProviderModelPreviewPublicDto>
  addSelectedProviderModels(
    request: Omit<AddSelectedProviderModelsRequest, 'registryFingerprint'>,
  ): Promise<AddSelectedProviderModelsResultPublicDto>
  addManagedModel(
    request: Readonly<{
      installationId: string
      upstreamModel: string
      displayName?: string
      templateId?: string
    }>,
  ): Promise<unknown>
  restoreManagedModel(request: Readonly<{ modelConfigId: string }>): Promise<void>
  setDefaultManagedModel(request: Readonly<{
    modelConfigId?: string
    mediaKind: ProviderMediaKind
    audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound'
  }>): Promise<void>
}>

type ProviderInstallationFacadeSource = Readonly<{
  getProviderInstallationEditorData?: (request: {
    providerInstallationId: string
  }) => Promise<ProviderInstallationEditorDataPublicDto>
  listProviderInstallationDefinitions?: () => Promise<{
    registryFingerprint: string
    definitions: readonly ProviderInstallationDefinitionPublicDto[]
    setupTemplates?: readonly { id: string; officialUrlPreset?: string }[]
    protocolOptions?: readonly { id: string }[]
  }>
  listProviderInstallations?: () => Promise<readonly SharedProviderInstallationPublicDto[]>
  upsertProviderInstallation?: (request: UpsertProviderInstallationRequest) => Promise<unknown>
  setProviderInstallationEnabled?: (request: {
    registryFingerprint: string
    providerInstallationId: string
    enabled: boolean
  }) => Promise<unknown>
  inspectProviderInstallationRemoval?: (request: { registryFingerprint: string; providerInstallationId: string }) => Promise<ProviderInstallationRemovalInspectionPublicDto>
  removeProviderInstallation?: (request: {
    confirmationToken?: string
    registryFingerprint: string
    providerInstallationId: string
  }) => Promise<void>
  restoreManagedProviderModel?: (request: { registryFingerprint: string; modelConfigId: string }) => Promise<void>
  removeManagedProviderModel?: (request: { registryFingerprint: string; modelConfigId: string }) => Promise<void>
  removeManagedProviderModels?: (request: {
    registryFingerprint: string
    modelConfigIds: readonly string[]
  }) => Promise<void>
  addManagedProviderModel?: (request: AddManagedProviderModelRequest) => Promise<unknown>
  testProviderInstallation?: (request: {
    registryFingerprint: string
    providerInstallationId: string
  }) => Promise<{ state: string }>
  cancelProviderModelPreview?: (request: { providerInstallationId: string; previewToken?: string }) => Promise<void>
  renameManagedProviderModel?: (request: {
    registryFingerprint: string
    modelConfigId: string
    displayName: string
  }) => Promise<unknown>
  previewProviderModels?: (request: { providerInstallationId: string }) => Promise<ProviderModelPreviewPublicDto>
  addSelectedProviderModels?: (
    request: AddSelectedProviderModelsRequest,
  ) => Promise<AddSelectedProviderModelsResultPublicDto>
  syncProviderModels?: (request: { providerInstallationId: string }) => Promise<ProviderModelSyncResultPublicDto>
  listManagedProviderModels?: () => Promise<readonly ManagedProviderModelPublicDto[]>
  setManagedProviderModelEnabled?: (request: SetManagedProviderModelEnabledRequest) => Promise<unknown>
  setDefaultManagedProviderModel?: (request: {
    registryFingerprint: string
    mediaKind: ProviderMediaKind
    audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound'
    modelConfigId?: string
  }) => Promise<unknown>
}>

export class ProviderInstallationSettingsApiUnavailableError extends Error {
  constructor() {
    super('provider_installation_settings_api_unavailable')
  }
}

const unavailable = async (): Promise<never> => {
  throw new ProviderInstallationSettingsApiUnavailableError()
}

const requireMethod = <T>(method: T | undefined): T => method ?? (unavailable as T)

const normalizeDefinition = (
  definition: ProviderInstallationDefinitionPublicDto,
  language: InterfaceLanguage,
): ProviderDefinitionPublicDto => ({
  id: definition.id,
  label: getProviderInstallationLabel(language, definition.displayNameKey, 'provider'),
  vendorGroupId: definition.vendorGroupId,
  vendorGroupLabel: getProviderInstallationLabel(language, definition.vendorGroupLabelKey, 'provider'),
  classification: definition.classification,
  ...(definition.officialUrlPreset === undefined ? {} : { officialUrlPreset: definition.officialUrlPreset }),
  mediaKinds: definition.mediaKinds,
  ...(definition.connectionScopes && definition.connectionScopes.length > 1
    ? {
        serviceScopes: definition.connectionScopes.map((scope) => ({
          id: scope.id,
          label: getProviderInstallationLabel(language, scope.labelKey, 'option'),
          ...(scope.officialUrlPreset ? { officialUrlPreset: scope.officialUrlPreset } : {}),
        })),
      }
    : {}),
  ...(definition.manualTemplates
    ? {
        manualTemplates: definition.manualTemplates.map((item) => ({
          ...item,
          labelKey: getProviderInstallationLabel(language, item.labelKey, 'protocol'),
        })),
      }
    : {}),
  fields: (definition.connectionScopes === undefined || definition.connectionScopes.length === 0
    ? definition.setupFields
    : [
        {
          key: 'baseUrl',
          labelKey: 'endpoint.baseUrl',
          control: 'text' as const,
          required: true,
        },
        {
          key: 'apiKey',
          labelKey: 'credential.apiKey',
          control: 'secret_text' as const,
          required: true,
        },
        ...definition.setupFields.filter((field) => field.advanced),
      ]
  ).map((field) => ({
    key: field.key,
    label: getProviderInstallationLabel(language, field.labelKey, 'field'),
    control: field.control === 'secret_text' ? 'secret' : field.control,
    required: field.required,
    ...(field.advanced ? { advanced: field.advanced } : {}),
    ...(field.defaultValue === undefined ? {} : { defaultValue: field.defaultValue }),
    ...(field.options === undefined
      ? {}
      : {
          options: field.options.map((option) => ({
            value: option.value,
            label: getProviderInstallationLabel(language, option.labelKey, 'option'),
          })),
        }),
  })),
})

const normalizeInstallation = (
  installation: SharedProviderInstallationPublicDto,
  definition: ProviderDefinitionPublicDto | undefined,
): ProviderInstallationPublicDto => ({
  id: installation.id,
  providerDefinitionId: installation.providerDefinitionId,
  ...(installation.connectionKind ? { connectionKind: installation.connectionKind } : {}),
  ...(installation.serviceScope ? { serviceScope: installation.serviceScope } : {}),
  vendorGroupId: installation.vendorGroupId,
  providerLabel: definition?.vendorGroupLabel ?? definition?.label ?? 'Unknown provider',
  label: installation.displayName,
  mediaKinds: installation.mediaKinds,
  modelCount: installation.modelCount,
  ...(installation.configurationRevision === undefined
    ? {}
    : { configurationRevision: installation.configurationRevision }),
  fieldStatuses: installation.fieldStatuses,
  credentialState:
    installation.configurationStatus.state === 'ready'
      ? 'configured'
      : installation.configurationStatus.state === 'incomplete'
        ? 'missing'
        : 'unavailable',
  enabled: installation.enabled,
  ...(installation.lastSync === undefined
    ? {}
    : {
        lastSync: {
          state: installation.lastSync.state,
          completedAt: installation.lastSync.completedAt,
          reasonCodes: installation.lastSync.reasonCodes,
        },
      }),
})

export const createProviderInstallationSettingsApi = (
  source: object,
  language: InterfaceLanguage,
): ProviderInstallationSettingsApi => {
  const publicSource = source as ProviderInstallationFacadeSource
  let definitionsInFlight:
    | Promise<{
        registryFingerprint: string
        definitions: readonly ProviderInstallationDefinitionPublicDto[]
        setupTemplates?: readonly { id: string; officialUrlPreset?: string }[]
        protocolOptions?: readonly { id: string }[]
      }>
    | undefined
  let installationsInFlight: Promise<readonly SharedProviderInstallationPublicDto[]> | undefined

  const loadDefinitions = async () => {
    if (definitionsInFlight) return definitionsInFlight
    const request = requireMethod(publicSource.listProviderInstallationDefinitions)()
    definitionsInFlight = request
    try {
      return await request
    } finally {
      if (definitionsInFlight === request) definitionsInFlight = undefined
    }
  }
  const loadInstallations = async () => {
    if (installationsInFlight) return installationsInFlight
    const request = requireMethod(publicSource.listProviderInstallations)()
    installationsInFlight = request
    try {
      return await request
    } finally {
      if (installationsInFlight === request) installationsInFlight = undefined
    }
  }
  const fingerprint = async () => (await loadDefinitions()).registryFingerprint
  const definitions = async () => {
    const response = await loadDefinitions()
    return response.definitions.map((definition) => ({
      ...normalizeDefinition(definition, language),
      officialSetup:
        response.setupTemplates?.some((item) => item.id === definition.id) ?? definition.classification === 'official',
      compatibleProtocol:
        response.protocolOptions?.some((item) => item.id === definition.id) ?? definition.classification === 'custom',
      ...(response.setupTemplates?.find((item) => item.id === definition.id)?.officialUrlPreset
        ? {
            officialUrlPreset:
              response.setupTemplates.find((item) => item.id === definition.id)?.officialUrlPreset ?? '',
          }
        : {}),
    }))
  }
  const installations = async () => {
    const [definitionList, installationList] = await Promise.all([definitions(), loadInstallations()])
    const byId = new Map(definitionList.map((definition) => [definition.id, definition]))
    return installationList.map((installation) =>
      normalizeInstallation(installation, byId.get(installation.providerDefinitionId)),
    )
  }
  return {
    getProviderInstallationEditorData: (request) =>
      requireMethod(publicSource.getProviderInstallationEditorData)(request),
    beginListRefresh: () => {
      definitionsInFlight = undefined
      installationsInFlight = undefined
    },
    listProviderDefinitions: definitions,
    listProviderInstallations: installations,
    addProviderService: async (request) => {
      const result = await requireMethod(publicSource.upsertProviderInstallation)({
        registryFingerprint: await fingerprint(),
        providerInstallationId: request.installationId,
        addService: request.mediaKind,
        ...(request.apiKey ? { apiKey: request.apiKey } : {}),
      })
      const definition = (await definitions()).find((item) => item.id === 'minimax')
      if (!definition || !result || typeof result !== 'object' || !('id' in result)) return unavailable()
      return normalizeInstallation(result as SharedProviderInstallationPublicDto, definition)
    },
    upsertProviderInstallation: async (request) => {
      const response = await loadDefinitions()
      const definition = response.definitions.find((candidate) => candidate.id === request.providerDefinitionId)
      if (!definition) return unavailable()
      const setupFieldByKey = new Map(definition.setupFields.map((field) => [field.key, field] as const))
      const endpointValues: Record<string, string> = {}
      const writeOnlySecretValues: Record<string, string> = {}
      for (const [key, rawValue] of Object.entries(request.configurationValues)) {
        const field = setupFieldByKey.get(key)
        if (!field || typeof rawValue !== 'string') continue
        if (rawValue.trim().length === 0) {
          if (key === 'textOutputTokenLimit') endpointValues[key] = ''
          continue
        }
        if (field.control === 'secret_text') writeOnlySecretValues[key] = rawValue
        else endpointValues[key] = rawValue.trim()
      }
      const usesReviewedUrlKeyScope = (definition.connectionScopes?.length ?? 0) > 0
      const scopedUrl = endpointValues.baseUrl
      const scopedApiKey = writeOnlySecretValues.apiKey
      const scopedInputPresent = scopedUrl !== undefined || scopedApiKey !== undefined
      const result = await requireMethod(publicSource.upsertProviderInstallation)({
        registryFingerprint: response.registryFingerprint,
        ...(request.credentialUpdates ? { credentialUpdates: request.credentialUpdates } : {}),
        ...(request.providerInstallationId === undefined
          ? {}
          : { providerInstallationId: request.providerInstallationId }),
        providerDefinitionId: request.providerDefinitionId,
        ...(request.connectionKind ? { connectionKind: request.connectionKind } : {}),
        ...(request.serviceScope ? { connectionScope: request.serviceScope } : {}),
        ...(usesReviewedUrlKeyScope && Object.keys(endpointValues).some((key) => key !== 'baseUrl')
          ? { endpointValues: Object.fromEntries(Object.entries(endpointValues).filter(([key]) => key !== 'baseUrl')) }
          : {}),
        ...(usesReviewedUrlKeyScope && scopedInputPresent
          ? {
              ...(scopedUrl === undefined ? {} : { url: scopedUrl }),
              ...(scopedApiKey === undefined ? {} : { apiKey: scopedApiKey }),
            }
          : usesReviewedUrlKeyScope
            ? {}
            : {
                ...(Object.keys(endpointValues).length === 0 ? {} : { endpointValues }),
                ...(Object.keys(writeOnlySecretValues).length === 0 ? {} : { writeOnlySecretValues }),
              }),
        ...(request.label === undefined ? {} : { displayName: request.label }),
        ...(request.enabled === undefined ? {} : { enabled: request.enabled }),
      })
      if (result && typeof result === 'object' && 'id' in result) {
        return normalizeInstallation(
          result as SharedProviderInstallationPublicDto,
          normalizeDefinition(definition, language),
        )
      }
      return unavailable()
    },
    setProviderInstallationEnabled: async ({ installationId, enabled }) => {
      await requireMethod(publicSource.setProviderInstallationEnabled)({
        registryFingerprint: await fingerprint(),
        providerInstallationId: installationId,
        enabled,
      })
    },
    inspectProviderInstallationRemoval: async ({ installationId }) => requireMethod(publicSource.inspectProviderInstallationRemoval)({
      registryFingerprint: await fingerprint(),
      providerInstallationId: installationId,
    }),
    removeProviderInstallation: async ({ installationId, confirmationToken }) => {
      await requireMethod(publicSource.removeProviderInstallation)({
        ...(confirmationToken ? { confirmationToken } : {}),
        registryFingerprint: await fingerprint(),
        providerInstallationId: installationId,
      })
    },
    testProviderInstallation: async ({ installationId }) => {
      const result = await requireMethod(publicSource.testProviderInstallation)({
        registryFingerprint: await fingerprint(),
        providerInstallationId: installationId,
      })
      return {
        state:
          result.state === 'succeeded' ||
          result.state === 'failed' ||
          result.state === 'confirmation_required' ||
          result.state === 'unsupported'
            ? result.state
            : 'unavailable',
        completedAt: new Date().toISOString(),
      }
    },
    cancelProviderModelPreview: (request) => requireMethod(publicSource.cancelProviderModelPreview)(request),
    renameManagedModel: async (request) =>
      requireMethod(publicSource.renameManagedProviderModel)({ ...request, registryFingerprint: await fingerprint() }),
    previewProviderModels: ({ installationId }) =>
      requireMethod(publicSource.previewProviderModels)({ providerInstallationId: installationId }),
    addSelectedProviderModels: async (request) =>
      requireMethod(publicSource.addSelectedProviderModels)({ ...request, registryFingerprint: await fingerprint() }),
    listManagedModels: async () => {
      const [models, installationList] = await Promise.all([
        requireMethod(publicSource.listManagedProviderModels)(),
        loadInstallations(),
      ])
      const installationById = new Map(installationList.map((installation) => [installation.id, installation]))
      return models.map((model) => ({
        id: model.id,
        installationId: model.providerInstallationId,
        providerLabel: installationById.get(model.providerInstallationId)?.displayName ?? model.providerInstallationId,
        label: model.displayName,
        upstreamModel: model.upstreamModel,
        mediaKind: model.mediaKind,
        ...(model.audioIntent ? { audioIntent: model.audioIntent } : {}),
        availability: model.availability,
        catalogSource: model.catalogSource,
        supportState: model.supportState,
        ...(model.textCompatibility ? { textCompatibility: model.textCompatibility } : {}),
        ...(model.textExecution ? { textExecution: model.textExecution } : {}),
        lifecycle: model.lifecycle,
        runtimeReadiness: model.runtimeReadiness,
        ...(model.reasonCode ? { reasonCode: model.reasonCode } : {}),
        ...(model.surfaces ? { surfaces: model.surfaces } : {}),
        enabled: model.enabled,
        isDefault: model.isDefault,
      }))
    },
    setManagedModelEnabled: async ({ modelConfigId, enabled }) => {
      await requireMethod(publicSource.setManagedProviderModelEnabled)({
        registryFingerprint: await fingerprint(),
        modelConfigId,
        enabled,
      })
    },
    setManagedModelsEnabled: async ({ modelConfigIds, enabled }) => {
      await requireMethod(publicSource.setManagedProviderModelEnabled)({
        registryFingerprint: await fingerprint(),
        modelConfigIds,
        enabled,
      })
    },
    removeManagedModel: async ({ modelConfigId }) => {
      await requireMethod(publicSource.removeManagedProviderModel)({
        registryFingerprint: await fingerprint(),
        modelConfigId,
      })
    },
    removeManagedModels: async ({ modelConfigIds }) => {
      await requireMethod(publicSource.removeManagedProviderModels)({
        registryFingerprint: await fingerprint(),
        modelConfigIds,
      })
    },
    addManagedModel: async ({ installationId, upstreamModel, displayName, templateId }) => {
      return requireMethod(publicSource.addManagedProviderModel)({
        registryFingerprint: await fingerprint(),
        providerInstallationId: installationId,
        upstreamModel,
        ...(displayName ? { displayName } : {}),
        ...(templateId ? { templateId } : {}),
      })
    },
    restoreManagedModel: async ({ modelConfigId }) => {
      await requireMethod(publicSource.restoreManagedProviderModel)({
        registryFingerprint: await fingerprint(),
        modelConfigId,
      })
    },
    setDefaultManagedModel: async ({ modelConfigId, mediaKind, audioIntent }) => {
      await requireMethod(publicSource.setDefaultManagedProviderModel)({
        registryFingerprint: await fingerprint(),
        mediaKind,
        ...(audioIntent ? { audioIntent } : {}),
        ...(modelConfigId === undefined ? {} : { modelConfigId }),
      })
    },
  }
}
