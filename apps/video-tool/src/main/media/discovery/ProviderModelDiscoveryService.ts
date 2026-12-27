import { createHash, randomUUID } from 'node:crypto'
import {
  createDefaultProviderModelDiscoveryV1,
  isProviderModelDiscoveryRemoved,
  type ModelDiscoveryState,
  mergeProviderModelDiscoveryV1,
  type ProviderDiscoveryState,
  type ProviderModelDiscoveryV1,
  providerModelDiscoveryIdentity,
  removeProviderModelDiscoveryRemoval,
} from '@hoodmagic/storage'
import type {
  ProviderModelPreviewItemPublicDto,
  ProviderModelPreviewPublicDto,
} from '../../../shared/providerInstallationContracts'
import { audioIntentForAdapter, isAudioAdapterId } from '../../features/generation/audio/AudioProviderAdapter'
import { isRunnableVideoConnection } from '../installations/ProviderInstallationConnectionScopes'
import type {
  ProviderConfigurationV5Catalog,
  ProviderConfigurationV5ProviderConnection,
  ProviderConfigurationV5ProviderProfile,
} from '../mediaConfigurationV5Contracts'
import { COMPATIBLE_TEXT_TEMPLATE_ID, resolveManualModelSupport } from './CompatibleTextModelSupport'
import { discoveryConnectionEvidenceScope } from './DiscoveryEvidenceScope'
import {
  findExactModelSupportDescriptor,
  type ModelSupportDescriptor,
  type ModelSupportRegistry,
} from './ModelSupportRegistry'
import type {
  ProviderModelDiscoveryAdapterRegistry,
  ProviderModelDiscoveryCandidate,
} from './ProviderModelDiscoveryAdapterRegistry'
import { sanitizeDiscoveryFailure } from './ProviderModelDiscoveryAdapterRegistry'
import {
  aggregateStrategy,
  disableWithdrawnModels,
  NoKnownLegacyCapabilitySnapshotError,
  type ProviderInstallationDiscoveryConnection,
  reconcileKnownLegacyCapabilitySnapshots,
  type SuccessfulConnectionObservation,
  type SupportedDiscoveredModel,
  sameDiscoveryConnection,
  sameModelIdentity,
  toDiscoveredState,
  toUnsupportedState,
  uniqueReasonCodes,
  upsertCatalogModel,
} from './ProviderModelDiscoveryCatalogOperations'

export type { ProviderInstallationDiscoveryConnection } from './ProviderModelDiscoveryCatalogOperations'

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

export type ProviderInstallationDiscoveryTarget = Readonly<{
  providerInstallationId: string
  providerProfile: ProviderConfigurationV5ProviderProfile
  connections: readonly ProviderInstallationDiscoveryConnection[]
}>

export type ProviderInstallationDiscoveryResolver = Readonly<{
  resolve(providerInstallationId: string): Promise<ProviderInstallationDiscoveryTarget | undefined>
}>

/**
 * The integrating Main façade must persist both values through a single
 * VideoToolDataStore transaction. The discovery service never writes a partial
 * catalog after a discovery failure.
 */
export type ProviderModelDiscoveryPersistence = Readonly<{
  read(): Promise<ProviderModelDiscoveryV1>
  transact(
    mutator: (
      snapshot: Readonly<{
        catalog: ProviderConfigurationV5Catalog
        discovery: ProviderModelDiscoveryV1
      }>,
    ) =>
      | Readonly<{
          catalog: ProviderConfigurationV5Catalog
          discovery: ProviderModelDiscoveryV1
        }>
      | Promise<
          Readonly<{
            catalog: ProviderConfigurationV5Catalog
            discovery: ProviderModelDiscoveryV1
          }>
        >,
  ): Promise<Readonly<{ catalog: ProviderConfigurationV5Catalog; discovery: ProviderModelDiscoveryV1 }>>
}>

export type ProviderModelLegacyCapabilityReconciliationResult = Readonly<{
  updatedCount: number
}>

export type ProviderModelDiscoveryServiceDependencies = Readonly<{
  installationResolver: ProviderInstallationDiscoveryResolver
  discoveryAdapters: ProviderModelDiscoveryAdapterRegistry
  supportRegistry: ModelSupportRegistry
  supportRegistryForConnection?(profile: ProviderConfigurationV5ProviderProfile, connection: ProviderConfigurationV5ProviderConnection): ModelSupportRegistry
  persistence: ProviderModelDiscoveryPersistence
  createModelConfigId(): string
  now(): string
}>

const hasConflictingDirectory = (
  candidate: ProviderModelDiscoveryCandidate,
  descriptor: ModelSupportDescriptor,
): boolean => {
  if (candidate.directoryConflict) return true
  const directory = candidate.directory
  if (!directory) return false
  const mediaKind = descriptor.mediaKind
  if (mediaKind === 'text' && directory.audioCategory !== undefined) return true
  if (directory.mediaKind !== 'unclassified' && directory.mediaKind !== mediaKind) return true
  const intent = isAudioAdapterId(descriptor.adapterId) ? audioIntentForAdapter(descriptor.adapterId) : undefined
  const allowedOperations: Record<string, readonly string[]> = {
    text: ['TG', 'Reasoning', 'VU', 'Realtime-Chatting'],
    image: ['IG', 'VU'],
    video: ['VG', 'VU'],
    audio: intent === 'music' ? ['Music'] : ['TTS', 'Realtime-Text-to-Speech'],
  }
  const declaredOperations = directory.capabilities.filter((value) =>
    [
      'TG',
      'IG',
      'VG',
      'TTS',
      'Music',
      'ME',
      'TR',
      'ASR',
      'Realtime-ASR',
      'Realtime-Audio-Translate',
      'Realtime-Text-to-Speech',
      '3D-generation',
    ].includes(value),
  )
  if (
    declaredOperations.length > 0 &&
    (mediaKind === 'text'
      ? declaredOperations.some((value) => !allowedOperations.text?.includes(value))
      : !declaredOperations.some((value) => allowedOperations[mediaKind]?.includes(value)))
  )
    return true
  if (mediaKind === 'audio' && directory.audioCategory === 'audio_understanding') return true
  if (mediaKind === 'audio' && directory.audioCategory === 'speech' && intent !== 'speech') return true
  const expected = ({ text: 'Text', image: 'Image', video: 'Video', audio: 'Audio' } as Record<string, string>)[
    mediaKind
  ]
  return directory.responseModalities.length > 0 && (mediaKind === 'text'
    ? directory.responseModalities.some((value) => value !== expected)
    : !directory.responseModalities.some((value) => value === expected))
}

function protocolLabel({ descriptor, connection }: Pick<SupportedDiscoveredModel, 'descriptor' | 'connection'>) {
  const { adapterId } = descriptor
  if (adapterId === 'openai.chat-completions') {
    const protocol = descriptor.capabilityValues.protocol ?? connection.connection.endpointConfig.textProtocol
    return protocol === 'responses' ? 'Responses' : 'Chat Completions'
  }
  const labels: Record<string, string> = {
    'chat-completions': 'Chat Completions', responses: 'Responses', anthropic: 'Anthropic Messages',
    dashscope: 'DashScope', 'openai.images': 'OpenAI Images', 'google.gemini-images': 'Gemini Images',
    'google.gemini-text': 'Gemini', 'volcengine.ark-images': 'Ark Images', 'volcengine.seedance': 'Seedance',
    'minimax.h3': 'MiniMax H3', 'bailian.wan': 'Wan', 'minimax.speech': 'MiniMax Speech',
  }
  return labels[adapterId] ?? labels[adapterId.split('.').at(-1)!] ?? adapterId.replace(/[.-]/g, ' ')
}

const explicitlyDeclaresText = (candidate: ProviderModelDiscoveryCandidate): boolean =>
  candidate.directory?.mediaKind === 'text' || candidate.directory?.capabilities.includes('TG') === true
const sameGenerationAdapterIds = (current: readonly string[], observed: readonly string[]): boolean =>
  current.length === observed.length && current.every((adapterId, index) => adapterId === observed[index])

const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * The persisted scope is one-way and does not expose an endpoint, credential,
 * request, response, or raw provider identifier. A credential rotation
 * changes its binding id, so a later response cannot evidence absence for the
 * previous URL/key scope.
 */
const completeRemoteDirectoryScope = (
  providerInstallationId: string,
  observation: ProviderInstallationDiscoveryConnection,
): string =>
  createHash('sha256')
    .update(
      stableJson({
        providerInstallationId,
        providerConnectionId: observation.connection.id,
        discoveryAdapterId: observation.discoveryAdapterId,
        endpointSchemaId: observation.connection.endpointSchemaId,
        endpointConfig: observation.connection.endpointConfig,
        credentialSchemaId: observation.connection.credentialSchemaId,
        credentialBindingId: observation.connection.credentialBindingId,
      }),
      'utf8',
    )
    .digest('hex')

const hasUniqueConnectionIds = (
  connections: readonly Readonly<{ connection: ProviderConfigurationV5ProviderConnection }>[],
): boolean => {
  const ids = new Set<string>()
  for (const { connection } of connections) {
    if (!connection.id.trim() || ids.has(connection.id)) return false
    ids.add(connection.id)
  }
  return true
}

const hasUniqueCatalogConnectionIds = (connections: readonly ProviderConfigurationV5ProviderConnection[]): boolean =>
  hasUniqueConnectionIds(connections.map((connection) => ({ connection })))

const sameDiscoveryProfile = (
  current: ProviderConfigurationV5ProviderProfile | undefined,
  observed: ProviderConfigurationV5ProviderProfile,
): boolean =>
  current !== undefined &&
  current.id === observed.id &&
  current.providerDefinitionId === observed.providerDefinitionId &&
  current.connectionKind === observed.connectionKind &&
  current.enabled === observed.enabled

const sameRuntimeDiscoveryConnection = (
  current: ProviderInstallationDiscoveryConnection | undefined,
  observed: ProviderInstallationDiscoveryConnection,
): boolean =>
  current !== undefined &&
  sameDiscoveryConnection(current.connection, observed.connection) &&
  current.discoveryAdapterId === observed.discoveryAdapterId &&
  current.directoryScope === observed.directoryScope &&
  sameGenerationAdapterIds(current.generationAdapterIds, observed.generationAdapterIds) &&
  current.endpointConfigured === observed.endpointConfigured &&
  current.credentialConfigured === observed.credentialConfigured

const sameDiscoveryTargetSnapshot = (
  current: ProviderInstallationDiscoveryTarget | undefined,
  observed: ProviderInstallationDiscoveryTarget,
): boolean => {
  if (
    !current ||
    current.providerInstallationId !== observed.providerInstallationId ||
    !sameDiscoveryProfile(current.providerProfile, observed.providerProfile) ||
    !hasUniqueConnectionIds(current.connections) ||
    !hasUniqueConnectionIds(observed.connections) ||
    current.connections.length !== observed.connections.length
  ) {
    return false
  }
  const currentConnections = new Map(current.connections.map((connection) => [connection.connection.id, connection]))
  return observed.connections.every((connection) =>
    sameRuntimeDiscoveryConnection(currentConnections.get(connection.connection.id), connection),
  )
}

const catalogMatchesDiscoveryTarget = (
  catalog: ProviderConfigurationV5Catalog,
  target: ProviderInstallationDiscoveryTarget,
): boolean => {
  const currentProfiles = catalog.providerProfiles.filter((profile) => profile.id === target.providerProfile.id)
  if (
    currentProfiles.length !== 1 ||
    !sameDiscoveryProfile(currentProfiles[0], target.providerProfile) ||
    !hasUniqueConnectionIds(target.connections)
  ) {
    return false
  }
  const currentConnections = catalog.providerConnections.filter(
    (connection) => connection.providerProfileId === target.providerProfile.id,
  )
  if (!hasUniqueCatalogConnectionIds(currentConnections) || currentConnections.length !== target.connections.length) {
    return false
  }
  const currentConnectionsById = new Map(currentConnections.map((connection) => [connection.id, connection]))
  return target.connections.every((observed) =>
    sameDiscoveryConnection(currentConnectionsById.get(observed.connection.id), observed.connection),
  )
}

export class ProviderModelDiscoveryService {
  private readonly previews = new Map<
    string,
    {
      target: ProviderInstallationDiscoveryTarget
      supported: Map<string, SupportedDiscoveredModel>
      templates?: Map<string, SupportedDiscoveredModel>
      submission?: { signature: string; operation: Promise<number> }
      expiresAt: number
      result: ProviderModelPreviewPublicDto
    }
  >()

  private readonly conflictingCandidates = new Map<string, string>()

  private readonly previewGenerations = new Map<string, number>()
  private readonly previewControllers = new Map<string, AbortController>()
  cancelProviderModelPreview(providerInstallationId: string, previewToken?: string): void {
    this.previewControllers.get(providerInstallationId)?.abort('cancelled')
    this.previewControllers.delete(providerInstallationId)
    this.previewGenerations.set(providerInstallationId, (this.previewGenerations.get(providerInstallationId) ?? 0) + 1)
    for (const [token, preview] of this.previews)
      if (
        preview.target.providerInstallationId === providerInstallationId &&
        (previewToken === undefined || token === previewToken)
      )
        this.previews.delete(token)
  }

  async renameManagedModel(modelConfigId: string, displayName: string): Promise<void> {
    await this.dependencies.persistence.transact((snapshot) => {
      if (!snapshot.catalog.mediaModelConfigs.some((model) => model.id === modelConfigId))
        throw new Error('provider_installation_not_found')
      return {
        ...snapshot,
        catalog: {
          ...snapshot.catalog,
          mediaModelConfigs: snapshot.catalog.mediaModelConfigs.map((model) =>
            model.id === modelConfigId ? { ...model, label: displayName } : model,
          ),
        },
      }
    })
  }

  async previewProviderModels(providerInstallationId: string): Promise<ProviderModelPreviewPublicDto> {
    this.cancelProviderModelPreview(providerInstallationId)
    const controller = new AbortController()
    this.previewControllers.set(providerInstallationId, controller)
    const timer = setTimeout(() => controller.abort('timeout'), 20_000)
    const token = randomUUID()
    const generation = this.previewGenerations.get(providerInstallationId) ?? 0
    try {
      await this.sync(providerInstallationId, token, controller.signal)
      if ((this.previewGenerations.get(providerInstallationId) ?? 0) !== generation) {
        this.previews.delete(token)
        throw new Error('provider_model_preview_cancelled')
      }
      const preview = this.previews.get(token)
      if (!preview) throw new Error('provider_installation_not_found')
      return preview.result
    } finally {
      clearTimeout(timer)
      if (this.previewControllers.get(providerInstallationId) === controller)
        this.previewControllers.delete(providerInstallationId)
    }
  }

  async addSelectedProviderModels(
    providerInstallationId: string,
    previewToken: string,
    selectedModelIds: readonly string[],
    source?: 'manual',
    selectedTemplates: Readonly<Record<string, string>> = {},
  ): Promise<number> {
    const preview = this.previews.get(previewToken)
    if (!preview || preview.target.providerInstallationId !== providerInstallationId || preview.expiresAt < Date.now())
      throw new Error('provider_model_preview_expired')
    if (
      !Array.isArray(selectedModelIds) ||
      selectedModelIds.some((id) => typeof id !== 'string') ||
      selectedTemplates === null ||
      typeof selectedTemplates !== 'object' ||
      Array.isArray(selectedTemplates)
    )
      throw new Error('provider_model_selection_invalid')
    const signature = stableJson({ ids: [...new Set(selectedModelIds)].sort(), templates: selectedTemplates, source })
    if (preview.submission) {
      if (preview.submission.signature !== signature) throw new Error('provider_model_selection_conflict')
      return preview.submission.operation
    }
    const operation = this.commitSelectedProviderModels(
      providerInstallationId,
      previewToken,
      selectedModelIds,
      source,
      selectedTemplates,
    )
    preview.submission = { signature, operation }
    try {
      return await operation
    } catch (error) {
      delete preview.submission
      throw error
    }
  }

  private async commitSelectedProviderModels(
    providerInstallationId: string,
    previewToken: string,
    selectedModelIds: readonly string[],
    source?: 'manual',
    selectedTemplates: Readonly<Record<string, string>> = {},
  ): Promise<number> {
    const preview = this.previews.get(previewToken)
    if (!preview) throw new Error('provider_model_preview_expired')
    const bindings = new Map(preview.supported)
    for (const [id, templateId] of Object.entries(selectedTemplates)) {
      const candidate = preview.templates?.get(id)
      if (!candidate || templateId !== COMPATIBLE_TEXT_TEMPLATE_ID || !selectedModelIds.includes(id))
        throw new Error('provider_model_selection_invalid')
      bindings.set(id, candidate)
    }
    if (!Array.isArray(selectedModelIds) || selectedModelIds.some((id) => typeof id !== 'string' || !bindings.has(id)))
      throw new Error('provider_model_selection_invalid')
    const target = await this.dependencies.installationResolver.resolve(providerInstallationId)
    if (!sameDiscoveryTargetSnapshot(target, preview.target)) throw new Error('provider_model_discovery_target_changed')
    if (!preview.target.providerProfile.enabled) throw new Error('provider_installation_model_runtime_unavailable')
    let addedCount = 0
    await this.dependencies.persistence.transact((snapshot) => {
      if (!catalogMatchesDiscoveryTarget(snapshot.catalog, preview.target))
        throw new Error('provider_model_discovery_target_changed')
      let catalog = snapshot.catalog
      let discovery = snapshot.discovery
      let count = 0
      for (const id of new Set(selectedModelIds)) {
        const model = bindings.get(id)
        if (!model) throw new Error('provider_model_selection_invalid')
        const supportRegistry = this.dependencies.supportRegistryForConnection?.(preview.target.providerProfile, model.connection.connection) ?? this.dependencies.supportRegistry
        const reviewed = model.descriptor.id === `template.${COMPATIBLE_TEXT_TEMPLATE_ID}`
          ? resolveManualModelSupport(
              preview.target.providerProfile.providerDefinitionId,
              model.candidate.upstreamModel,
              COMPATIBLE_TEXT_TEMPLATE_ID,
              this.dependencies.supportRegistry,
            )
          : supportRegistry.matchRuntime({
          providerDefinitionId: preview.target.providerProfile.providerDefinitionId,
          upstreamModel: model.candidate.upstreamModel,
          adapterId: model.descriptor.adapterId,
          mediaKind: model.descriptor.mediaKind,
          contractVersion: model.descriptor.contractVersion,
        })
        if (
          !reviewed ||
          stableJson(reviewed.capabilityValues) !== stableJson(model.descriptor.capabilityValues) ||
          reviewed.adapterId !== model.descriptor.adapterId ||
          reviewed.mediaKind !== model.descriptor.mediaKind ||
          reviewed.capabilitySchemaId !== model.descriptor.capabilitySchemaId ||
          hasConflictingDirectory(model.candidate, reviewed) ||
          this.conflictingCandidates.get(
            [providerInstallationId, model.connection.connection.id, model.candidate.upstreamModel].join('\u0000'),
          ) === discoveryConnectionEvidenceScope(providerInstallationId, model.connection.connection) ||
          snapshot.discovery.models.some(
            (item) =>
              item.providerInstallationId === providerInstallationId &&
              item.providerConnectionId === model.connection.connection.id &&
              item.upstreamModel === model.candidate.upstreamModel &&
              item.reasonCode === 'model_support_evidence_conflict' &&
              item.remoteDirectoryScope ===
                discoveryConnectionEvidenceScope(providerInstallationId, model.connection.connection),
          )
        )
          throw new Error('provider_model_selection_invalid')
        if (
          !model.connection.connection.enabled ||
          !model.connection.endpointConfigured ||
          !model.connection.credentialConfigured ||
          (model.descriptor.mediaKind === 'video' &&
            !isRunnableVideoConnection(preview.target.providerProfile, model.connection.connection))
        )
          throw new Error('provider_installation_model_runtime_unavailable')
        const identity = {
          providerInstallationId,
          providerConnectionId: model.connection.connection.id,
          adapterId: model.descriptor.adapterId,
          contractVersion: model.descriptor.contractVersion,
          upstreamModel: model.candidate.upstreamModel,
        }
        const existing = catalog.mediaModelConfigs.find((m) =>
          sameModelIdentity(m, [
            identity.providerConnectionId,
            identity.adapterId,
            identity.contractVersion,
            identity.upstreamModel,
          ]),
        )
        if (
          existing &&
          (existing.mediaKind !== model.descriptor.mediaKind ||
            existing.capabilitySchemaId !== model.descriptor.capabilitySchemaId ||
            existing.capabilityValues.operation !== model.descriptor.capabilityValues.operation)
        )
          throw new Error('provider_installation_model_not_supported')
        const removed = isProviderModelDiscoveryRemoved(discovery, identity)
        if (existing && !removed) continue
        const upsert = existing
          ? { catalog, modelConfigId: existing.id }
          : upsertCatalogModel(catalog, model, this.dependencies.createModelConfigId)
        catalog = {
          ...upsert.catalog,
          mediaModelConfigs: upsert.catalog.mediaModelConfigs.map((m) =>
            m.id === upsert.modelConfigId
              ? {
                  ...m,
                  enabled: true,
                  catalogSource: m.catalogSource ?? source ?? model.strategy,
                  ...(model.descriptor.id.startsWith('template.')
                    ? { templateId: model.descriptor.id.slice(9), templateVersion: 1 as const }
                    : {}),
                }
              : m,
          ),
        }
        discovery = removeProviderModelDiscoveryRemoval(discovery, identity)
        const state = toDiscoveredState(providerInstallationId, model, upsert.modelConfigId)
        if (source !== 'manual')
          discovery = {
            ...discovery,
            models: [
              ...discovery.models.filter(
                (m) => providerModelDiscoveryIdentity(m) !== providerModelDiscoveryIdentity(state),
              ),
              state,
            ],
          }
        count++
      }
      addedCount = count
      return { catalog, discovery }
    })
    return addedCount
  }

  async addManualModel(
    providerInstallationId: string,
    upstreamModel: string,
    displayName?: string,
    templateId?: string,
  ): Promise<string> {
    const target = await this.dependencies.installationResolver.resolve(providerInstallationId)
    if (!target) throw new Error('provider_installation_not_found')
    const previousDiscovery = await this.dependencies.persistence.read()
    if (
      previousDiscovery.models.some(
        (item) =>
          item.providerInstallationId === providerInstallationId &&
          item.upstreamModel === upstreamModel &&
          target.connections.some(
            (c) =>
              c.connection.id === item.providerConnectionId &&
              item.remoteDirectoryScope === discoveryConnectionEvidenceScope(providerInstallationId, c.connection),
          ) &&
          item.reasonCode === 'model_support_evidence_conflict',
      )
    )
      throw new Error('provider_installation_model_not_supported')
    const scopedDescriptors = target.connections.flatMap(connection => {
      const support = this.dependencies.supportRegistryForConnection?.(target.providerProfile, connection.connection) ?? this.dependencies.supportRegistry
      const descriptor = templateId !== undefined
        ? resolveManualModelSupport(target.providerProfile.providerDefinitionId, upstreamModel, templateId, support)
        : findExactModelSupportDescriptor(support.list().filter(item => connection.generationAdapterIds.includes(item.adapterId)), {
            providerDefinitionId: target.providerProfile.providerDefinitionId, upstreamModel,
          })
      return descriptor ? [descriptor] : []
    })
    const distinctDescriptors = [...new Map(scopedDescriptors.map(item => [item.id, item])).values()]
    const descriptor = distinctDescriptors.length === 1 ? distinctDescriptors[0] : undefined
    if (
      !descriptor ||
      target.connections.some(
        (c) =>
          this.conflictingCandidates.get([providerInstallationId, c.connection.id, upstreamModel].join('\u0000')) ===
          discoveryConnectionEvidenceScope(providerInstallationId, c.connection),
      )
    )
      throw new Error('provider_installation_model_not_supported')
    const connections = target.connections.filter(
      (c) =>
        (descriptor.mediaKind !== 'video' || isRunnableVideoConnection(target.providerProfile, c.connection)) &&
        c.generationAdapterIds.includes(descriptor.adapterId) &&
        c.endpointConfigured &&
        c.credentialConfigured &&
        c.connection.enabled,
    )
    if (!target.providerProfile.enabled || connections.length !== 1)
      throw new Error('provider_installation_model_runtime_unavailable')
    const token = randomUUID()
    const id = randomUUID()
    const connection = connections[0]
    if (!connection) throw new Error('provider_installation_model_runtime_unavailable')
    const supported: SupportedDiscoveredModel = {
      connection,
      descriptor,
      strategy: 'builtin',
      candidate: { upstreamModel, displayLabel: displayName ?? upstreamModel },
    }
    this.previews.set(token, {
      target,
      supported: new Map([[id, supported]]),
      expiresAt: Date.now() + 60000,
      result: {
        providerInstallationId,
        previewToken: token,
        state: 'succeeded',
        items: [],
        reasonCodes: [],
        completedAt: this.dependencies.now(),
      },
    })
    try {
      await this.addSelectedProviderModels(providerInstallationId, token, [id], 'manual')
      let modelConfigId: string | undefined
      await this.dependencies.persistence.transact((snapshot) => {
        modelConfigId = snapshot.catalog.mediaModelConfigs.find((model) =>
          sameModelIdentity(model, [
            connection.connection.id,
            descriptor.adapterId,
            descriptor.contractVersion,
            upstreamModel,
          ]),
        )?.id
        return snapshot
      })
      if (!modelConfigId) throw new Error('provider_installation_model_runtime_unavailable')
      return modelConfigId
    } finally {
      this.previews.delete(token)
    }
  }

  markPreviewAdded(
    preview: ProviderModelPreviewPublicDto,
    models: readonly Readonly<{
      id: string
      providerConnectionId: string
      adapterId: string
      contractVersion: 1
      upstreamModel: string
    }>[],
    removedIds: ReadonlySet<string>,
  ): ProviderModelPreviewPublicDto {
    const cached = this.previews.get(preview.previewToken)
    return {
      ...preview,
      items: preview.items.map((item) => {
        const binding = cached?.supported.get(item.id) ?? cached?.templates?.get(item.id)
        const match =
          binding &&
          models.find(
            (model) =>
              model.providerConnectionId === binding.connection.connection.id &&
              model.adapterId === binding.descriptor.adapterId &&
              model.contractVersion === binding.descriptor.contractVersion &&
              model.upstreamModel === binding.candidate.upstreamModel,
          )
        return { ...item, alreadyAdded: !!match && !removedIds.has(match.id) }
      }),
    }
  }

  private readonly inFlight = new Map<string, Promise<ProviderModelSyncResultPublicDto>>()

  constructor(private readonly dependencies: ProviderModelDiscoveryServiceDependencies) {}

  async listDiscoveryState(): Promise<ProviderModelDiscoveryV1> {
    return this.dependencies.persistence.read()
  }

  /**
   * Reconciles only a fully identified historical capability snapshot. This
   * performs no discovery or network activity, so startup can repair the known
   * local V1 record while the provider is offline or not yet configured.
   */
  async reconcileKnownLegacyCapabilities(): Promise<ProviderModelLegacyCapabilityReconciliationResult> {
    let updatedCount = 0
    try {
      await this.dependencies.persistence.transact((snapshot) => {
        const reconciliation = reconcileKnownLegacyCapabilitySnapshots(
          snapshot.catalog,
          this.dependencies.supportRegistry,
        )
        if (reconciliation.updatedCount === 0) throw new NoKnownLegacyCapabilitySnapshotError()
        updatedCount = reconciliation.updatedCount
        return {
          catalog: reconciliation.catalog,
          discovery: snapshot.discovery,
        }
      })
    } catch (error) {
      if (error instanceof NoKnownLegacyCapabilitySnapshotError) return { updatedCount: 0 }
      throw error
    }
    return { updatedCount }
  }

  syncProviderModels(
    providerInstallationId: string,
    options: Readonly<{ force?: boolean }> = {},
  ): Promise<ProviderModelSyncResultPublicDto> {
    void options
    const normalizedId = providerInstallationId.trim()
    if (!normalizedId) return Promise.reject(new Error('provider_installation_id_invalid'))
    const active = this.inFlight.get(normalizedId)
    if (active) return active
    const operation = this.sync(normalizedId).finally(() => this.inFlight.delete(normalizedId))
    this.inFlight.set(normalizedId, operation)
    return operation
  }

  private async sync(
    providerInstallationId: string,
    previewToken?: string,
    signal?: AbortSignal,
  ): Promise<ProviderModelSyncResultPublicDto> {
    const resolvedTarget = await this.dependencies.installationResolver.resolve(providerInstallationId)
    if (!resolvedTarget) {
      const completedAt = this.dependencies.now()
      return {
        providerInstallationId,
        state: 'failed',
        discoveredCount: 0,
        supportedCount: 0,
        unsupportedCount: 0,
        addedCount: 0,
        updatedCount: 0,
        withdrawnCount: 0,
        completedAt,
        reasonCodes: ['provider_installation_not_found'],
      }
    }
    const target = structuredClone(resolvedTarget)

    const observations: SuccessfulConnectionObservation[] = []
    const reasonCodes: string[] = []
    if (target.connections.length === 0) {
      reasonCodes.push('provider_installation_connections_missing')
    }
    const directoryRequests = new Map<
      string,
      ReturnType<NonNullable<ReturnType<ProviderModelDiscoveryAdapterRegistry['get']>>['discover']>
    >()
    const discoveryAttempts = await Promise.all(
      target.connections.map(async (connection) => {
        if (!connection.endpointConfigured) {
          return { reasonCode: 'connection_endpoint_not_configured' as const }
        }
        if (!connection.credentialConfigured) {
          return { reasonCode: 'connection_credential_not_configured' as const }
        }
        const adapter = this.dependencies.discoveryAdapters.get(connection.discoveryAdapterId)
        if (!adapter) {
          return { reasonCode: 'provider_model_discovery_adapter_missing' as const }
        }
        try {
          let request = connection.directoryScope ? directoryRequests.get(connection.directoryScope) : undefined
          if (!request) {
            request = adapter.discover({
              providerInstallationId,
              providerProfile: target.providerProfile,
              providerConnection: connection.connection,
              ...(signal === undefined ? {} : { signal }),
            })
            if (connection.directoryScope) directoryRequests.set(connection.directoryScope, request)
          }
          const response = signal
            ? await new Promise<Awaited<typeof request>>((resolve, reject) => {
                const aborted = () => reject(new Error('provider_model_discovery_cancelled'))
                if (signal.aborted) return aborted()
                signal.addEventListener('abort', aborted, { once: true })
                request.then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted))
              })
            : await request
          return {
            warnings: response.warnings ?? [],
            observation: {
              connection,
              strategy: response.strategy,
              candidates: response.models,
              ...(response.remoteDirectoryComplete
                ? { remoteDirectoryScope: completeRemoteDirectoryScope(providerInstallationId, connection) }
                : {}),
            } satisfies SuccessfulConnectionObservation,
          }
        } catch (error) {
          return {
            reasonCode: signal?.aborted
              ? signal.reason === 'timeout'
                ? 'provider_model_discovery_timeout'
                : 'provider_model_discovery_cancelled'
              : sanitizeDiscoveryFailure(error, signal, 'provider_model_discovery_network_failed').reasonCode,
          }
        }
      }),
    )
    for (const attempt of discoveryAttempts) {
      if ('reasonCode' in attempt) {
        reasonCodes.push(attempt.reasonCode)
        continue
      }
      observations.push(attempt.observation)
      reasonCodes.push(...attempt.warnings)
    }

    const completedAt = this.dependencies.now()
    const discoveredCount = observations.reduce((count, observation) => count + observation.candidates.length, 0)
    const previousEvidence = await this.dependencies.persistence.read()
    const resolvedConflictIdentities = new Set<string>()
    const supported: SupportedDiscoveredModel[] = []
    const unsupported: ModelDiscoveryState[] = []
    for (const observation of observations) {
      const supportRegistry = this.dependencies.supportRegistryForConnection?.(target.providerProfile, observation.connection.connection) ?? this.dependencies.supportRegistry
      for (const candidate of observation.candidates) {
        const providerDescriptors = supportRegistry
          .list()
          .filter(
            (descriptor) =>
              descriptor.providerDefinitionId === target.providerProfile.providerDefinitionId &&
              descriptor.upstreamModelIds.includes(candidate.upstreamModel),
          )
        const compatibleText = resolveManualModelSupport(
          target.providerProfile.providerDefinitionId,
          candidate.upstreamModel,
          COMPATIBLE_TEXT_TEMPLATE_ID,
          this.dependencies.supportRegistry,
        )
        const evidenceKey = [
          providerInstallationId,
          observation.connection.connection.id,
          candidate.upstreamModel,
        ].join('\u0000')
        const currentConflict =
          candidate.directoryConflict ||
          (compatibleText !== undefined &&
            observation.connection.generationAdapterIds.includes(compatibleText.adapterId) &&
            hasConflictingDirectory(candidate, compatibleText)) ||
          providerDescriptors.some(
            (descriptor) =>
              observation.connection.generationAdapterIds.includes(descriptor.adapterId) &&
              hasConflictingDirectory(candidate, descriptor),
          )
        const priorConflicts = previousEvidence.models.filter(
          (item) =>
            item.providerInstallationId === providerInstallationId &&
            item.providerConnectionId === observation.connection.connection.id &&
            item.upstreamModel === candidate.upstreamModel &&
            item.reasonCode === 'model_support_evidence_conflict' &&
            item.remoteDirectoryScope ===
              discoveryConnectionEvidenceScope(providerInstallationId, observation.connection.connection),
        )
        const explicitCompatibleEvidence =
          !currentConflict &&
          candidate.directory !== undefined &&
          (candidate.directory.responseModalities.length > 0 || candidate.directory.capabilities.length > 0) &&
          (providerDescriptors.some((item) => observation.connection.generationAdapterIds.includes(item.adapterId)) ||
            (compatibleText !== undefined && explicitlyDeclaresText(candidate) &&
              observation.connection.generationAdapterIds.includes(compatibleText.adapterId)))
        if (explicitCompatibleEvidence)
          for (const item of priorConflicts) resolvedConflictIdentities.add(providerModelDiscoveryIdentity(item))
        const conflict = currentConflict || (priorConflicts.length > 0 && !explicitCompatibleEvidence)
        if (conflict)
          this.conflictingCandidates.set(
            evidenceKey,
            discoveryConnectionEvidenceScope(providerInstallationId, observation.connection.connection),
          )
        else this.conflictingCandidates.delete(evidenceKey)
        // A reviewed model from another service is not an unsupported candidate
        // of this service. Do not leak it into preview or allow manual promotion.
        if (
          providerDescriptors.length > 0 &&
          !providerDescriptors.some((descriptor) =>
            observation.connection.generationAdapterIds.includes(descriptor.adapterId),
          )
        )
          continue

        const matches = supportRegistry
          .list()
          .filter(
            (descriptor) =>
              descriptor.providerDefinitionId === target.providerProfile.providerDefinitionId &&
              descriptor.upstreamModelIds.includes(candidate.upstreamModel) &&
              observation.connection.generationAdapterIds.includes(descriptor.adapterId),
          )
        // These are separately reviewed protocol contracts for the same literal model.
        // Offer distinct selectable identities, never collapse them into a guessed default.
        if (['minimax','bailian'].includes(target.providerProfile.providerDefinitionId) && matches.length > 1 &&
          matches.every(item => item.mediaKind === 'text' && ['minimax.chat-completions', 'minimax.responses', 'minimax.anthropic', 'bailian.chat-completions', 'bailian.responses', 'bailian.anthropic', 'bailian.dashscope'].includes(item.adapterId))) {
          if (conflict || matches.some(item => hasConflictingDirectory(candidate, item))) {
            unsupported.push({ ...toUnsupportedState(providerInstallationId, observation, candidate, observation.remoteDirectoryScope), reasonCode: 'model_support_evidence_conflict' })
          } else {
            for (const descriptor of matches) {
              const protocolLabel = descriptor.adapterId.endsWith('.responses') ? 'Responses' : descriptor.adapterId.endsWith('.anthropic') ? 'Anthropic Messages' : descriptor.adapterId === 'bailian.dashscope' ? 'DashScope' : 'Chat Completions'
              supported.push({ connection: observation.connection, strategy: observation.strategy, descriptor,
                candidate: { ...candidate, displayLabel: candidate.upstreamModel + ' · ' + protocolLabel },
                ...(observation.remoteDirectoryScope === undefined ? {} : { remoteDirectoryScope: observation.remoteDirectoryScope }) })
            }
          }
          continue
        }
        const exactDescriptor = findExactModelSupportDescriptor(matches, {
          providerDefinitionId: target.providerProfile.providerDefinitionId,
          upstreamModel: candidate.upstreamModel,
        })
        const retainedCompatible = previousEvidence.models.some((item) =>
          item.providerInstallationId === providerInstallationId &&
          item.providerConnectionId === observation.connection.connection.id &&
          item.upstreamModel === candidate.upstreamModel && item.modelConfigId !== undefined && item.supported,
        )
        const descriptor = exactDescriptor ?? (
          compatibleText && (explicitlyDeclaresText(candidate) || retainedCompatible) &&
          (previewToken !== undefined || retainedCompatible) ? compatibleText : undefined
        )
        if (
          !descriptor ||
          conflict ||
          hasConflictingDirectory(candidate, descriptor) ||
          !observation.connection.generationAdapterIds.includes(descriptor.adapterId) ||
          (descriptor.mediaKind === 'video' &&
            !isRunnableVideoConnection(target.providerProfile, observation.connection.connection))
        ) {
          unsupported.push({
            ...toUnsupportedState(providerInstallationId, observation, candidate, observation.remoteDirectoryScope),
            ...(conflict
              ? {
                  reasonCode: 'model_support_evidence_conflict',
                  remoteDirectoryScope: discoveryConnectionEvidenceScope(
                    providerInstallationId,
                    observation.connection.connection,
                  ),
                }
              : {}),
          })
          continue
        }
        supported.push({
          connection: observation.connection,
          strategy: observation.strategy,
          candidate,
          descriptor,
          ...(observation.remoteDirectoryScope === undefined
            ? {}
            : { remoteDirectoryScope: observation.remoteDirectoryScope }),
        })
      }
    }

    const state: ProviderModelSyncResultPublicDto['state'] =
      observations.length === 0 ? 'failed' : reasonCodes.length > 0 ? 'partial' : 'succeeded'
    if (previewToken !== undefined) {
      // Persist only negative evidence. Preview never creates or enables a model.
      const conflicts = unsupported.filter((item) => item.reasonCode === 'model_support_evidence_conflict')
      if (conflicts.length > 0 || resolvedConflictIdentities.size > 0)
        await this.dependencies.persistence.transact((snapshot) => {
          if (!catalogMatchesDiscoveryTarget(snapshot.catalog, target))
            throw new Error('provider_model_discovery_target_changed')
          const conflictKeys = new Set(conflicts.map(providerModelDiscoveryIdentity))
          return {
            ...snapshot,
            discovery: {
              ...snapshot.discovery,
              models: [
                ...snapshot.discovery.models.filter(
                  (item) =>
                    !conflictKeys.has(providerModelDiscoveryIdentity(item)) &&
                    !resolvedConflictIdentities.has(providerModelDiscoveryIdentity(item)),
                ),
                ...conflicts,
              ],
            },
          }
        })
      const discovery = await this.dependencies.persistence.read()
      const rows = new Map<string, ProviderModelPreviewItemPublicDto>()
      const bindings = new Map<string, SupportedDiscoveredModel>()
      const templates = new Map<string, SupportedDiscoveredModel>()
      for (const model of supported) {
        const id = randomUUID()
        const identity = [
          model.connection.connection.id,
          model.descriptor.adapterId,
          model.descriptor.contractVersion,
          model.candidate.upstreamModel,
        ].join('\u0000')
        if (rows.has(identity)) continue
        bindings.set(id, model)
        const known = discovery.models.find(
          (m) =>
            m.providerInstallationId === providerInstallationId &&
            m.upstreamModel === model.candidate.upstreamModel &&
            m.providerConnectionId === model.connection.connection.id &&
            m.adapterId === model.descriptor.adapterId &&
            m.contractVersion === model.descriptor.contractVersion &&
            m.modelConfigId,
        )
        rows.set(identity, {
          id,
          upstreamModel: model.candidate.upstreamModel,
          displayName: model.candidate.displayLabel,
          mediaKind: model.descriptor.mediaKind,
          protocolLabel: protocolLabel(model),
          ...(model.candidate.directory ? { directory: model.candidate.directory } : {}),
          supportState: 'supported',
          ...(model.descriptor.evidence.sourceKind === 'protocol_template' ? { textCompatibility: 'unverified' as const } : {}),
          allowedTemplates: [],
          catalogSource: model.strategy,
          alreadyAdded: !!known && !isProviderModelDiscoveryRemoved(discovery, known),
        })
      }
      const resolvedIds = new Set(supported.map(model => model.candidate.upstreamModel))
      for (const model of unsupported) {
        // A shared directory may be observed on the image slot before the text slot.
        // Keep examining slots until we find a compatible protocol for this ID.
        if (resolvedIds.has(model.upstreamModel)) continue
        const id = randomUUID()
        const candidate = observations
          .find((observation) => observation.connection.connection.id === model.providerConnectionId)
          ?.candidates.find((candidate) => candidate.upstreamModel === model.upstreamModel)
        const directory = candidate?.directory
        const exactDescriptor = this.dependencies.supportRegistry.match({
          providerDefinitionId: target.providerProfile.providerDefinitionId,
          upstreamModel: model.upstreamModel,
        })
        const descriptor = resolveManualModelSupport(
          target.providerProfile.providerDefinitionId,
          model.upstreamModel,
          COMPATIBLE_TEXT_TEMPLATE_ID,
          this.dependencies.supportRegistry,
        )
        const connection =
          descriptor &&
          target.connections.find(
            (c) =>
              c.connection.id === model.providerConnectionId &&
              c.connection.enabled &&
              c.generationAdapterIds.includes(descriptor.adapterId) && c.endpointConfigured && c.credentialConfigured,
          )
        if (descriptor && connection && candidate && model.reasonCode !== 'model_support_evidence_conflict' && !hasConflictingDirectory(candidate, descriptor))
          templates.set(id, {
            connection,
            descriptor,
            strategy: model.strategy,
            candidate: { ...candidate, upstreamModel: model.upstreamModel, displayLabel: model.displayLabel },
          })
        if (templates.has(id)) resolvedIds.add(model.upstreamModel)
        else if (rows.has(model.upstreamModel)) continue
        rows.set(model.upstreamModel, {
          ...(templates.has(id) ? { protocolLabel: protocolLabel(templates.get(id)!) } : {}),
          id,
          upstreamModel: model.upstreamModel,
          displayName: model.displayLabel,
          mediaKind: directory?.mediaKind ?? 'unclassified',
          ...(directory ? { directory } : {}),
          supportState: 'unsupported',
          allowedTemplates: templates.has(id) ? [COMPATIBLE_TEXT_TEMPLATE_ID] : [],
          catalogSource: model.strategy,
          alreadyAdded: descriptor && connection ? discovery.models.some((known) =>
            known.providerConnectionId === connection.connection.id &&
            known.upstreamModel === model.upstreamModel &&
            known.adapterId === descriptor.adapterId && known.modelConfigId !== undefined &&
            !isProviderModelDiscoveryRemoved(discovery, known),
          ) : false,
          reasonCode:
            model.reasonCode === 'model_support_evidence_conflict' ||
            candidate?.directoryConflict ||
            (exactDescriptor && candidate && hasConflictingDirectory(candidate, exactDescriptor))
              ? 'model_support_evidence_conflict'
              : this.dependencies.supportRegistry
                    .list()
                    .some(
                      (descriptor) =>
                        descriptor.providerDefinitionId === target.providerProfile.providerDefinitionId &&
                        descriptor.upstreamModelIds.includes(model.upstreamModel) &&
                        descriptor.mediaKind === 'video',
                    )
                ? exactDescriptor ? 'official_video_service_required' : 'model_operation_contract_missing'
                : directory && directory.mediaKind !== 'unclassified'
                  ? 'model_operation_contract_missing'
                  : 'model_support_evidence_missing',
        })
      }
      for (const [key, value] of this.previews) if (value.expiresAt < Date.now()) this.previews.delete(key)
      const oldest = this.previews.keys().next().value
      if (this.previews.size >= 32 && oldest !== undefined) this.previews.delete(oldest)
      this.previews.set(previewToken, {
        target,
        supported: bindings,
        templates,
        expiresAt: Date.now() + 15 * 60 * 1000,
        result: {
          providerInstallationId,
          previewToken,
          state,
          items: [...rows.values()],
          reasonCodes: uniqueReasonCodes(reasonCodes),
          completedAt,
        },
      })
      return {
        providerInstallationId,
        state,
        discoveredCount: rows.size,
        supportedCount: bindings.size,
        unsupportedCount: rows.size - bindings.size,
        addedCount: 0,
        updatedCount: 0,
        withdrawnCount: 0,
        completedAt,
        reasonCodes,
      }
    }
    let addedCount = 0
    let updatedCount = 0
    let withdrawnCount = 0

    // Runtime endpoint/credential evaluation lives outside the persisted
    // catalog, so snapshot it again immediately before atomic publication.
    const publicationTarget = await this.dependencies.installationResolver.resolve(providerInstallationId)
    if (!sameDiscoveryTargetSnapshot(publicationTarget, target)) {
      throw new Error('provider_model_discovery_target_changed')
    }

    await this.dependencies.persistence.transact((snapshot) => {
      if (!catalogMatchesDiscoveryTarget(snapshot.catalog, target)) {
        throw new Error('provider_model_discovery_target_changed')
      }

      let catalog = snapshot.catalog
      const discoveredModels: ModelDiscoveryState[] = [...unsupported]
      let transactionAddedCount = 0
      let transactionUpdatedCount = 0
      for (const model of supported) {
        const identity = {
          providerInstallationId,
          providerConnectionId: model.connection.connection.id,
          adapterId: model.descriptor.adapterId,
          contractVersion: model.descriptor.contractVersion,
          upstreamModel: model.candidate.upstreamModel,
        }
        const retainedModel = catalog.mediaModelConfigs.find((candidate) =>
          sameModelIdentity(candidate, [
            model.connection.connection.id,
            model.descriptor.adapterId,
            model.descriptor.contractVersion,
            model.candidate.upstreamModel,
          ]),
        )
        // Normal removal keeps the disabled binding in the catalog, where the
        // ordinary upsert preserves its identity and disabled state. A legacy
        // physical deletion has no trusted binding left to recreate, so the
        // tombstone wins until an explicit restore can be resolved.
        if (retainedModel === undefined && isProviderModelDiscoveryRemoved(snapshot.discovery, identity)) {
          continue
        }
        const upsert = upsertCatalogModel(catalog, model, this.dependencies.createModelConfigId)
        catalog = upsert.catalog
        transactionAddedCount += Number(upsert.added)
        transactionUpdatedCount += Number(upsert.updated)
        discoveredModels.push(
          toDiscoveredState(providerInstallationId, model, upsert.modelConfigId, model.remoteDirectoryScope),
        )
      }
      const previousProviderState = snapshot.discovery.providers.find(
        (provider) => provider.providerInstallationId === providerInstallationId,
      )
      const providerState: ProviderDiscoveryState = {
        providerInstallationId,
        strategy: aggregateStrategy(observations, previousProviderState),
        lastSyncState: state,
        completedAt,
        reasonCodes: uniqueReasonCodes(reasonCodes),
      }
      const discovery = mergeProviderModelDiscoveryV1(
        {
          ...(snapshot.discovery ?? createDefaultProviderModelDiscoveryV1()),
          models: snapshot.discovery.models.filter(
            (item) => !resolvedConflictIdentities.has(providerModelDiscoveryIdentity(item)),
          ),
        },
        {
          provider: providerState,
          successfulConnectionIds: observations.map((observation) => observation.connection.connection.id),
          completeRemoteConnectionScopes: observations.flatMap((observation) =>
            observation.remoteDirectoryScope === undefined
              ? []
              : [
                  {
                    providerConnectionId: observation.connection.connection.id,
                    scope: observation.remoteDirectoryScope,
                  },
                ],
          ),
          discoveredModels,
        },
      )
      const discoveryByIdentity = new Map(
        discovery.models.map((model) => [providerModelDiscoveryIdentity(model), model]),
      )
      for (const discoveredModel of discoveredModels) {
        const publishedModel = discoveryByIdentity.get(providerModelDiscoveryIdentity(discoveredModel))
        if (!publishedModel) throw new Error('provider_model_discovery_atomic_consistency_failed')
        if (!discoveredModel.supported) continue
        const catalogModel = catalog.mediaModelConfigs.find((model) => model.id === discoveredModel.modelConfigId)
        if (
          !catalogModel ||
          catalogModel.providerConnectionId !== discoveredModel.providerConnectionId ||
          catalogModel.adapterId !== discoveredModel.adapterId ||
          catalogModel.contractVersion !== discoveredModel.contractVersion ||
          catalogModel.upstreamModel !== discoveredModel.upstreamModel
        ) {
          throw new Error('provider_model_discovery_atomic_consistency_failed')
        }
      }
      const withdrawal = disableWithdrawnModels(catalog, discovery, providerInstallationId)
      catalog = withdrawal.catalog
      addedCount = transactionAddedCount
      updatedCount = transactionUpdatedCount
      withdrawnCount = withdrawal.withdrawnCount
      return { catalog, discovery }
    })

    return {
      providerInstallationId,
      state,
      discoveredCount,
      supportedCount: supported.length,
      unsupportedCount: unsupported.length,
      addedCount,
      updatedCount,
      withdrawnCount,
      completedAt,
      reasonCodes: uniqueReasonCodes(reasonCodes),
    }
  }
}

