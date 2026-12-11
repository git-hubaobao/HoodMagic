import type { CanvasGenerationNode, WorkflowDocument } from '@hoodmagic/video-core'

import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Service'

type RuntimeCatalogProfile = ProviderConfigurationV5RuntimeCatalogPublicDto['providerProfiles'][number]
type RuntimeCatalogConnection = ProviderConfigurationV5RuntimeCatalogPublicDto['providerConnections'][number]
type RuntimeCatalogModel = ProviderConfigurationV5RuntimeCatalogPublicDto['mediaModelConfigs'][number]

type ReadyCatalogCandidate = Readonly<{
  profile: RuntimeCatalogProfile
  connection: RuntimeCatalogConnection
  model: RuntimeCatalogModel
}>

export type CanvasGenerationModelConfigMigrationResult = Readonly<{
  workflow: WorkflowDocument
  migratedNodeIds: readonly string[]
  blockedNodeIds: readonly string[]
  retiredNodeIds: readonly string[]
}>

const isCanvasReady = (model: RuntimeCatalogModel): boolean =>
  model.enabled &&
  model.buildStatus.state === 'supported' &&
  model.configurationStatus.state === 'complete' &&
  model.runtimeReadiness.state === 'ready' &&
  (model.surfaceAvailability === undefined || model.surfaceAvailability.canvas.state === 'ready')

const isConnectionReady = (connection: RuntimeCatalogConnection): boolean =>
  connection.enabled &&
  connection.endpoint.status === 'configured' &&
  connection.credential.complete &&
  connection.credential.usable &&
  connection.configurationStatus.state === 'complete'

const readyCandidates = (catalog: ProviderConfigurationV5RuntimeCatalogPublicDto): readonly ReadyCatalogCandidate[] => {
  const profiles = new Map(catalog.providerProfiles.map((profile) => [profile.id, profile]))
  const connections = new Map(catalog.providerConnections.map((connection) => [connection.id, connection]))
  const candidates: ReadyCatalogCandidate[] = []
  for (const model of catalog.mediaModelConfigs) {
    if (!isCanvasReady(model)) continue
    const connection = connections.get(model.providerConnectionId)
    if (!connection || !isConnectionReady(connection)) continue
    const profile = profiles.get(connection.providerProfileId)
    if (!profile?.enabled) continue
    candidates.push(Object.freeze({ profile, connection, model }))
  }
  return candidates
}

const legacyIdentityFor = (
  node: CanvasGenerationNode,
): Readonly<{
  mediaKind: 'text' | 'image' | 'video' | 'audio'
  providerId: string | undefined
  upstreamModel: string | undefined
}> => {
  if (node.type === 'text_generation' || node.type === 'audio_generation') {
    return Object.freeze({
      mediaKind: node.type === 'text_generation' ? 'text' : 'audio',
      providerId: node.data.providerId,
      upstreamModel: node.data.model,
    })
  }
  if (node.type === 'video_generation') {
    return Object.freeze({ mediaKind: 'video', providerId: node.data.provider, upstreamModel: node.data.model })
  }
  return Object.freeze({ mediaKind: 'image', providerId: node.data.providerProfileId, upstreamModel: undefined })
}

const hasDeclaredModelConfigId = (node: CanvasGenerationNode): boolean => Object.hasOwn(node.data, 'modelConfigId')

const providerMatches = (candidate: ReadyCatalogCandidate, providerId: string | undefined): boolean =>
  providerId !== undefined &&
  (candidate.profile.id === providerId || candidate.profile.providerDefinitionId === providerId)

const uniqueReadyModelConfigId = (
  node: CanvasGenerationNode,
  candidates: readonly ReadyCatalogCandidate[],
): string | undefined => {
  const identity = legacyIdentityFor(node)
  if (!identity.upstreamModel?.trim() || !identity.providerId?.trim()) return undefined
  const matches = candidates.filter(
    (candidate) =>
      candidate.model.mediaKind === identity.mediaKind &&
      candidate.model.upstreamModel === identity.upstreamModel &&
      providerMatches(candidate, identity.providerId),
  )
  return matches.length === 1 ? matches[0]?.model.id : undefined
}

const withModelConfigId = (node: CanvasGenerationNode, modelConfigId: string): CanvasGenerationNode =>
  Object.freeze({
    ...node,
    data: Object.freeze({
      ...node.data,
      modelConfigId,
    }),
  }) as CanvasGenerationNode

/**
 * Computes an idempotent, Main-owned migration. The result deliberately
 * preserves legacy fields, selections, nodes, runs, and command journal data.
 * Persistence is performed by WorkflowRepository under its document lock.
 */
export const migrateCanvasGenerationModelConfigIds = (
  workflow: WorkflowDocument,
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
): CanvasGenerationModelConfigMigrationResult => {
  const candidates = readyCandidates(catalog)
  const migratedNodeIds: string[] = []
  const blockedNodeIds: string[] = []
  const retiredNodeIds: string[] = []
  const nodes = workflow.nodes.map((node) => {
    if (
      node.type !== 'text_generation' &&
      node.type !== 'image_generation' &&
      node.type !== 'video_generation' &&
      node.type !== 'audio_generation'
    ) {
      return node
    }
    // New Canvas nodes persist an explicit (possibly empty) modelConfigId.
    // Only legacy documents with no identity field may receive a unique Main
    // migration; an unconfigured new node must never acquire a guessed default.
    if (hasDeclaredModelConfigId(node)) return node
    const modelConfigId = uniqueReadyModelConfigId(node, candidates)
    if (modelConfigId) {
      migratedNodeIds.push(node.id)
      return withModelConfigId(node, modelConfigId)
    }
    // Public tombstones contain only a display label and media kind. They do
    // not expose the provider identity or upstream model needed for a safe
    // legacy match, so an unresolved node must remain blocked.
    blockedNodeIds.push(node.id)
    return node
  }) as WorkflowDocument['nodes']
  const changed = nodes.some((node, index) => node !== workflow.nodes[index])
  return Object.freeze({
    workflow: changed ? { ...workflow, nodes } : workflow,
    migratedNodeIds: Object.freeze(migratedNodeIds),
    blockedNodeIds: Object.freeze(blockedNodeIds),
    retiredNodeIds: Object.freeze(retiredNodeIds),
  })
}
