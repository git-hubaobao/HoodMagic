import type { MediaKind } from './providerConfigurationV5'
import {
  MAX_DISCOVERY_IDENTIFIER_LENGTH,
  MAX_DISCOVERY_LABEL_LENGTH,
  MAX_DISCOVERY_REASON_COUNT,
  MAX_MODEL_DISCOVERY_COUNT,
  MAX_PROVIDER_DISCOVERY_COUNT,
  PROVIDER_MODEL_DISCOVERY_V1,
} from './providerModelDiscoveryContracts'
import type {
  ModelDiscoveryState,
  ProviderDiscoveryState,
  ProviderModelDiscoveryMergeInput,
  ProviderModelDiscoveryRemoval,
  ProviderModelDiscoveryV1,
  ProviderModelRemoteState,
  ProviderModelDiscoveryStrategy,
  ProviderModelSyncState,
} from './providerModelDiscoveryContracts'

export * from './providerModelDiscoveryContracts'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nonBlankString = (value: unknown, maxLength = MAX_DISCOVERY_IDENTIFIER_LENGTH): string | undefined => {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim()
  return normalized.length > 0 && normalized.length <= maxLength ? normalized : undefined
}

const isStrategy = (value: unknown): value is ProviderModelDiscoveryStrategy =>
  value === 'remote' || value === 'builtin' || value === 'hybrid'

const isSyncState = (value: unknown): value is ProviderModelSyncState =>
  value === 'succeeded' || value === 'partial' || value === 'failed'

const isRemoteState = (value: unknown): value is ProviderModelRemoteState =>
  value === 'present' || value === 'remote_missing_pending' || value === 'withdrawn'

const asIsoTimestamp = (value: unknown): string | undefined => {
  const result = nonBlankString(value, 64)
  return result && !Number.isNaN(Date.parse(result)) ? result : undefined
}

const reasonCodes = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value
            .map((item) => nonBlankString(item, MAX_DISCOVERY_IDENTIFIER_LENGTH))
            .filter((item): item is string => Boolean(item)),
        ),
      ].slice(0, MAX_DISCOVERY_REASON_COUNT)
    : []

const compareStrings = (left: string, right: string): number => left.localeCompare(right, 'en')

export const providerModelDiscoveryIdentity = (
  value: Pick<
    ModelDiscoveryState,
    'providerInstallationId' | 'providerConnectionId' | 'adapterId' | 'contractVersion' | 'upstreamModel'
  >,
): string =>
  JSON.stringify([
    value.providerInstallationId,
    value.providerConnectionId,
    value.adapterId,
    value.contractVersion,
    value.upstreamModel,
  ])

/**
 * A user removal is intentionally scoped to an installation connection and
 * upstream model. Adapter/contract identifiers describe a runtime binding and
 * may be revised after a contract review; they must not revive a model the
 * user explicitly removed.
 */
export const providerModelDiscoveryRemovalIdentity = (
  value: Pick<ModelDiscoveryState, 'providerInstallationId' | 'providerConnectionId' | 'upstreamModel'>,
): string => JSON.stringify([value.providerInstallationId, value.providerConnectionId, value.upstreamModel])

type ProviderModelDiscoveryIdentityParts = Readonly<{
  providerInstallationId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: number
  upstreamModel: string
}>

type ProviderModelDiscoveryRemovalIdentityParts = Readonly<{
  providerInstallationId: string
  providerConnectionId: string
  upstreamModel: string
  adapterId?: string
  contractVersion?: number
}>

const sanitizeDiscoveryIdentity = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > 1_024) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed) || parsed.length !== 5) return undefined
  const [providerInstallationId, providerConnectionId, adapterId, contractVersion, upstreamModel] = parsed
  if (
    !nonBlankString(providerInstallationId) ||
    !nonBlankString(providerConnectionId) ||
    !nonBlankString(adapterId) ||
    typeof contractVersion !== 'number' ||
    !Number.isSafeInteger(contractVersion) ||
    contractVersion <= 0 ||
    !nonBlankString(upstreamModel)
  ) {
    return undefined
  }
  return providerModelDiscoveryIdentity({
    providerInstallationId,
    providerConnectionId,
    adapterId,
    contractVersion,
    upstreamModel,
  } satisfies ProviderModelDiscoveryIdentityParts)
}

const parseProviderModelDiscoveryRemovalIdentity = (
  value: unknown,
): ProviderModelDiscoveryRemovalIdentityParts | undefined => {
  if (typeof value !== 'string' || value.length > 1_024) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed)) return undefined
  if (parsed.length === 3) {
    const [providerInstallationId, providerConnectionId, upstreamModel] = parsed
    if (
      !nonBlankString(providerInstallationId) ||
      !nonBlankString(providerConnectionId) ||
      !nonBlankString(upstreamModel)
    ) {
      return undefined
    }
    return { providerInstallationId, providerConnectionId, upstreamModel }
  }
  const fullIdentity = sanitizeDiscoveryIdentity(value)
  if (!fullIdentity) return undefined
  const [providerInstallationId, providerConnectionId, adapterId, contractVersion, upstreamModel] = JSON.parse(
    fullIdentity,
  ) as readonly [string, string, string, number, string]
  return { providerInstallationId, providerConnectionId, upstreamModel, adapterId, contractVersion }
}

const canonicalProviderModelDiscoveryRemovalIdentity = (value: ProviderModelDiscoveryRemovalIdentityParts): string =>
  value.adapterId === undefined || value.contractVersion === undefined
    ? providerModelDiscoveryRemovalIdentity(value)
    : providerModelDiscoveryIdentity({
        providerInstallationId: value.providerInstallationId,
        providerConnectionId: value.providerConnectionId,
        adapterId: value.adapterId,
        contractVersion: value.contractVersion,
        upstreamModel: value.upstreamModel,
      })

const logicalProviderModelDiscoveryRemovalIdentity = (value: unknown): string | undefined => {
  const parts = parseProviderModelDiscoveryRemovalIdentity(value)
  return parts === undefined ? undefined : providerModelDiscoveryRemovalIdentity(parts)
}

const sanitizeRemoval = (value: unknown): ProviderModelDiscoveryRemoval | undefined => {
  if (!isRecord(value)) return undefined
  const parts = parseProviderModelDiscoveryRemovalIdentity(value.identity)
  const identity = parts === undefined ? undefined : canonicalProviderModelDiscoveryRemovalIdentity(parts)
  const removedAt = asIsoTimestamp(value.removedAt)
  if (!identity || !removedAt) return undefined
  return { identity, removedAt }
}

const sortRemovals = (removals: readonly ProviderModelDiscoveryRemoval[]): readonly ProviderModelDiscoveryRemoval[] =>
  [...removals].sort((left, right) => compareStrings(left.identity, right.identity))

const sanitizeProviderState = (value: unknown): ProviderDiscoveryState | undefined => {
  if (!isRecord(value)) return undefined
  const providerInstallationId = nonBlankString(value.providerInstallationId)
  const completedAt = asIsoTimestamp(value.completedAt)
  if (!providerInstallationId || !completedAt || !isStrategy(value.strategy) || !isSyncState(value.lastSyncState)) {
    return undefined
  }
  return {
    providerInstallationId,
    strategy: value.strategy,
    lastSyncState: value.lastSyncState,
    completedAt,
    reasonCodes: reasonCodes(value.reasonCodes),
  }
}

const sanitizeModelState = (value: unknown): ModelDiscoveryState | undefined => {
  if (!isRecord(value)) return undefined
  const providerInstallationId = nonBlankString(value.providerInstallationId)
  const providerConnectionId = nonBlankString(value.providerConnectionId)
  const adapterId = nonBlankString(value.adapterId)
  const upstreamModel = nonBlankString(value.upstreamModel)
  const displayLabel = nonBlankString(value.displayLabel, MAX_DISCOVERY_LABEL_LENGTH)
  const contractVersion =
    typeof value.contractVersion === 'number' &&
    Number.isSafeInteger(value.contractVersion) &&
    value.contractVersion > 0
      ? value.contractVersion
      : undefined
  const missingConfirmationCount =
    value.missingConfirmationCount === 0 || value.missingConfirmationCount === 1 || value.missingConfirmationCount === 2
      ? value.missingConfirmationCount
      : undefined
  if (
    !providerInstallationId ||
    !providerConnectionId ||
    !adapterId ||
    !upstreamModel ||
    !displayLabel ||
    !contractVersion ||
    missingConfirmationCount === undefined ||
    !isStrategy(value.strategy) ||
    !isRemoteState(value.remoteState) ||
    typeof value.supported !== 'boolean'
  ) {
    return undefined
  }
  const supportDescriptorId = nonBlankString(value.supportDescriptorId)
  const contractEvidenceRevision = nonBlankString(value.contractEvidenceRevision)
  const modelConfigId = nonBlankString(value.modelConfigId)
  const modelFamily = nonBlankString(value.modelFamily)
  const reasonCode = nonBlankString(value.reasonCode)
  const remoteDirectoryScope =
    typeof value.remoteDirectoryScope === 'string' && /^[a-f0-9]{64}$/u.test(value.remoteDirectoryScope)
      ? value.remoteDirectoryScope
      : undefined
  if (value.supported && (!supportDescriptorId || !contractEvidenceRevision || !modelConfigId)) return undefined
  if (!value.supported && (supportDescriptorId || contractEvidenceRevision || modelConfigId)) return undefined
  if (value.remoteState === 'present' && missingConfirmationCount !== 0) return undefined
  if (value.remoteState === 'remote_missing_pending' && missingConfirmationCount !== 1) return undefined
  if (value.remoteState === 'withdrawn' && missingConfirmationCount !== 2) return undefined

  return {
    providerInstallationId,
    providerConnectionId,
    adapterId,
    contractVersion,
    upstreamModel,
    displayLabel,
    ...(modelFamily ? { modelFamily } : {}),
    strategy: value.strategy,
    ...(remoteDirectoryScope ? { remoteDirectoryScope } : {}),
    remoteState: value.remoteState,
    missingConfirmationCount,
    supported: value.supported,
    ...(supportDescriptorId ? { supportDescriptorId } : {}),
    ...(contractEvidenceRevision ? { contractEvidenceRevision } : {}),
    ...(modelConfigId ? { modelConfigId } : {}),
    ...(reasonCode ? { reasonCode } : {}),
  }
}

const sortModels = (models: readonly ModelDiscoveryState[]): readonly ModelDiscoveryState[] =>
  [...models].sort((left, right) =>
    compareStrings(providerModelDiscoveryIdentity(left), providerModelDiscoveryIdentity(right)),
  )

export const createDefaultProviderModelDiscoveryV1 = (): ProviderModelDiscoveryV1 => ({
  version: PROVIDER_MODEL_DISCOVERY_V1,
  providers: [],
  models: [],
})

export const isEmptyProviderModelDiscoveryV1 = (value: ProviderModelDiscoveryV1): boolean =>
  value.providers.length === 0 && value.models.length === 0 && (value.removedModels?.length ?? 0) === 0

export const sanitizeProviderModelDiscoveryV1 = (value: unknown): ProviderModelDiscoveryV1 => {
  if (!isRecord(value) || value.version !== PROVIDER_MODEL_DISCOVERY_V1) return createDefaultProviderModelDiscoveryV1()
  const providers = new Map<string, ProviderDiscoveryState>()
  for (const item of Array.isArray(value.providers) ? value.providers : []) {
    const sanitized = sanitizeProviderState(item)
    if (sanitized) providers.set(sanitized.providerInstallationId, sanitized)
    if (providers.size >= MAX_PROVIDER_DISCOVERY_COUNT) break
  }
  const models = new Map<string, ModelDiscoveryState>()
  for (const item of Array.isArray(value.models) ? value.models : []) {
    const sanitized = sanitizeModelState(item)
    if (sanitized) models.set(providerModelDiscoveryIdentity(sanitized), sanitized)
    if (models.size >= MAX_MODEL_DISCOVERY_COUNT) break
  }
  const removals = new Map<string, ProviderModelDiscoveryRemoval>()
  for (const item of Array.isArray(value.removedModels) ? value.removedModels : []) {
    const sanitized = sanitizeRemoval(item)
    if (sanitized) removals.set(sanitized.identity, sanitized)
    if (removals.size >= MAX_MODEL_DISCOVERY_COUNT) break
  }
  return {
    version: PROVIDER_MODEL_DISCOVERY_V1,
    providers: [...providers.values()].sort((left, right) =>
      compareStrings(left.providerInstallationId, right.providerInstallationId),
    ),
    models: sortModels([...models.values()]),
    ...(removals.size === 0 ? {} : { removedModels: sortRemovals([...removals.values()]) }),
  }
}

export const isProviderModelDiscoveryRemoved = (
  value: ProviderModelDiscoveryV1,
  identity: Pick<
    ModelDiscoveryState,
    'providerInstallationId' | 'providerConnectionId' | 'adapterId' | 'contractVersion' | 'upstreamModel'
  >,
): boolean => {
  const expected = providerModelDiscoveryRemovalIdentity(identity)
  return (value.removedModels ?? []).some(
    (removal) => logicalProviderModelDiscoveryRemovalIdentity(removal.identity) === expected,
  )
}

export const addProviderModelDiscoveryRemoval = (
  value: ProviderModelDiscoveryV1,
  identity: Pick<
    ModelDiscoveryState,
    'providerInstallationId' | 'providerConnectionId' | 'adapterId' | 'contractVersion' | 'upstreamModel'
  >,
  removedAt: string,
): ProviderModelDiscoveryV1 => {
  const current = sanitizeProviderModelDiscoveryV1(value)
  const normalizedRemovedAt = asIsoTimestamp(removedAt)
  if (!normalizedRemovedAt) throw new Error('provider_model_discovery_removal_timestamp_invalid')
  const removalIdentity = providerModelDiscoveryRemovalIdentity(identity)
  const removals = new Map((current.removedModels ?? []).map((removal) => [removal.identity, removal]))
  if (isProviderModelDiscoveryRemoved(current, identity)) return current
  removals.set(removalIdentity, { identity: removalIdentity, removedAt: normalizedRemovedAt })
  return {
    ...current,
    removedModels: sortRemovals([...removals.values()]),
  }
}

export const removeProviderModelDiscoveryRemoval = (
  value: ProviderModelDiscoveryV1,
  identity: Pick<
    ModelDiscoveryState,
    'providerInstallationId' | 'providerConnectionId' | 'adapterId' | 'contractVersion' | 'upstreamModel'
  >,
): ProviderModelDiscoveryV1 => {
  const current = sanitizeProviderModelDiscoveryV1(value)
  const removalIdentity = providerModelDiscoveryRemovalIdentity(identity)
  const removedModels = (current.removedModels ?? []).filter(
    (removal) => logicalProviderModelDiscoveryRemovalIdentity(removal.identity) !== removalIdentity,
  )
  if (removedModels.length === 0) {
    const { removedModels: _removedModels, ...withoutRemovals } = current
    return withoutRemovals
  }
  return {
    ...current,
    removedModels: sortRemovals(removedModels),
  }
}

const markMissing = (model: ModelDiscoveryState): ModelDiscoveryState => {
  if (model.remoteState === 'withdrawn') return model
  const withdrawn = model.remoteState === 'remote_missing_pending'
  return {
    ...model,
    remoteState: withdrawn ? 'withdrawn' : 'remote_missing_pending',
    missingConfirmationCount: withdrawn ? 2 : 1,
    reasonCode: withdrawn ? 'model_withdrawn' : 'remote_missing_pending',
  }
}

/**
 * Merges one installation's successful connection observations without
 * deleting history-bearing records. A model must be absent from two completed
 * observations before it becomes withdrawn.
 */
export const mergeProviderModelDiscoveryV1 = (
  current: ProviderModelDiscoveryV1,
  input: ProviderModelDiscoveryMergeInput,
): ProviderModelDiscoveryV1 => {
  const provider = sanitizeProviderState(input.provider)
  if (!provider) return sanitizeProviderModelDiscoveryV1(current)
  const sanitizedCurrent = sanitizeProviderModelDiscoveryV1(current)
  const successfulConnectionIds = new Set(
    input.successfulConnectionIds.map((id) => nonBlankString(id)).filter((id): id is string => Boolean(id)),
  )
  const completeRemoteScopesByConnectionId = new Map<string, string>()
  const ambiguousRemoteScopeConnectionIds = new Set<string>()
  for (const observation of input.completeRemoteConnectionScopes ?? []) {
    const providerConnectionId = nonBlankString(observation?.providerConnectionId)
    const scope =
      typeof observation?.scope === 'string' && /^[a-f0-9]{64}$/u.test(observation.scope)
        ? observation.scope
        : undefined
    if (!providerConnectionId || !scope || ambiguousRemoteScopeConnectionIds.has(providerConnectionId)) continue
    const existingScope = completeRemoteScopesByConnectionId.get(providerConnectionId)
    if (existingScope === undefined || existingScope === scope) {
      completeRemoteScopesByConnectionId.set(providerConnectionId, scope)
      continue
    }
    completeRemoteScopesByConnectionId.delete(providerConnectionId)
    ambiguousRemoteScopeConnectionIds.add(providerConnectionId)
  }
  const discoveredModels = input.discoveredModels
    .map(sanitizeModelState)
    .filter((model): model is ModelDiscoveryState => Boolean(model))
    .filter((model) => model.providerInstallationId === provider.providerInstallationId)
    .filter((model) => successfulConnectionIds.has(model.providerConnectionId))
  const discoveredByIdentity = new Map(discoveredModels.map((model) => [providerModelDiscoveryIdentity(model), model]))
  const completeRemoteDiscoveredByIdentity = new Map(
    discoveredModels
      .filter(
        (model) =>
          model.remoteDirectoryScope !== undefined &&
          completeRemoteScopesByConnectionId.get(model.providerConnectionId) === model.remoteDirectoryScope,
      )
      .map((model) => [providerModelDiscoveryIdentity(model), model]),
  )
  const models = new Map(sanitizedCurrent.models.map((model) => [providerModelDiscoveryIdentity(model), model]))
  const removalIdentities = new Set(
    (sanitizedCurrent.removedModels ?? [])
      .map((removal) => logicalProviderModelDiscoveryRemovalIdentity(removal.identity))
      .filter((identity): identity is string => identity !== undefined),
  )
  const addedIdentityCount = [...discoveredByIdentity.keys()].filter((identity) => !models.has(identity)).length
  if (models.size + addedIdentityCount > MAX_MODEL_DISCOVERY_COUNT) {
    throw new RangeError('provider_model_discovery_capacity_exceeded')
  }

  for (const [identity, model] of models) {
    if (
      model.providerInstallationId === provider.providerInstallationId &&
      successfulConnectionIds.has(model.providerConnectionId) &&
      model.remoteDirectoryScope !== undefined &&
      completeRemoteScopesByConnectionId.get(model.providerConnectionId) === model.remoteDirectoryScope &&
      !completeRemoteDiscoveredByIdentity.has(identity) &&
      !removalIdentities.has(providerModelDiscoveryRemovalIdentity(model))
    ) {
      models.set(identity, markMissing(model))
    }
  }
  for (const [identity, model] of discoveredByIdentity) {
    const previous = models.get(identity)
    if (model.remoteDirectoryScope === undefined && previous?.remoteDirectoryScope !== undefined) {
      models.set(identity, {
        ...model,
        remoteDirectoryScope: previous.remoteDirectoryScope,
        remoteState: previous.remoteState,
        missingConfirmationCount: previous.missingConfirmationCount,
      })
      continue
    }
    models.set(identity, model)
  }

  const providers = new Map(sanitizedCurrent.providers.map((state) => [state.providerInstallationId, state]))
  if (!providers.has(provider.providerInstallationId) && providers.size >= MAX_PROVIDER_DISCOVERY_COUNT) {
    throw new RangeError('provider_model_discovery_capacity_exceeded')
  }
  providers.set(provider.providerInstallationId, provider)

  return {
    version: PROVIDER_MODEL_DISCOVERY_V1,
    providers: [...providers.values()].sort((left, right) =>
      compareStrings(left.providerInstallationId, right.providerInstallationId),
    ),
    models: sortModels([...models.values()]),
    ...(sanitizedCurrent.removedModels?.length ? { removedModels: sortRemovals(sanitizedCurrent.removedModels) } : {}),
  }
}

export type { MediaKind }
