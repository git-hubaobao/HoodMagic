import type { MediaKind } from './domainTypes'
import { GenerationDomainError, generationInvariant } from './errors'
import { immutableJsonSnapshot, type JsonObject } from './json'
import type { Clock } from './ports/Clock'
import type { IdGenerator } from './ports/IdGenerator'
import type { GenerationRun } from './run'

export type ArtifactLocator =
  | Readonly<{ kind: 'controlled_local'; url: string }>
  | Readonly<{ kind: 'inline_text'; text: string }>
  | Readonly<{ kind: 'provider_asset'; assetId: string }>
  | Readonly<{ kind: 'remote_reference'; url: string; expiresAt?: string }>

export type ArtifactAvailability = 'available' | 'missing' | 'quarantined'

/** A transferred generation remains an output, never an uploaded input baseline. */
export type GenerationArtifactOrigin = 'provider_generation' | 'uploaded_asset' | 'transferred_generation'

export type RemoteAssetLinkStatus = 'pending' | 'uploading' | 'submitting' | 'processing' | 'ready' | 'failed'

export type RemoteAssetCreateState = 'not_started' | 'submitting' | 'bound' | 'outcome_unknown'

export type RemoteAssetLink = Readonly<{
  targetKey: string
  targetKind: 'public_url' | 'provider_asset'
  contentHash: string
  status: RemoteAssetLinkStatus
  createState: RemoteAssetCreateState
  revision: number
  storage: Readonly<{
    vendor: string
    accountScope: string
    bucket: string
    objectKey: string
  }>
  remoteAsset?: Readonly<{
    provider: string
    accountScope: string
    groupId: number
    assetId: string
  }>
  publicUrl?: string
  lease?: Readonly<{ owner: string; expiresAt: string }>
  cleanup?: Readonly<{
    policy: 'retain' | 'delete_after_remote_active'
    status: 'not_required' | 'pending' | 'completed' | 'failed'
    errorCode?: string
  }>
  errorCode?: string
  retryable?: boolean
  updatedAt: string
}>

/** A derived companion is never a primary output or an independently selectable audio artifact. */
export type GenerationAssociatedArtifact = Readonly<{
  version: 1
  id: string
  parentArtifactId: string
  runId: string
  workflowId: string
  nodeId: string
  mediaKind: 'video'
  role: 'soundtrack_video'
  locator: ArtifactLocator
  contentIdentity: string
  metadata: JsonObject
  availability: ArtifactAvailability
  createdAt: string
}>

export type GenerationArtifact = Readonly<{
  id: string
  runId: string
  workflowId: string
  nodeId: string
  mediaKind: MediaKind
  /** Absent only in legacy records; treat it as provider_generation through generationArtifactOrigin(). */
  origin?: GenerationArtifactOrigin
  role: string
  outputIndex: number
  isPrimary: boolean
  availability: ArtifactAvailability
  locator: ArtifactLocator
  contentIdentity: string
  metadata: JsonObject
  createdAt: string
  /** Absent only on legacy V2 documents; all newly created artifacts persist an array. */
  remoteAssetLinks?: readonly RemoteAssetLink[]
  legacyProjection?: boolean
  associatedArtifacts?: readonly GenerationAssociatedArtifact[]
}>

export type CreateGenerationArtifactInput = Readonly<{
  run: GenerationRun
  role: string
  outputIndex: number
  isPrimary: boolean
  availability?: ArtifactAvailability
  locator: ArtifactLocator
  contentIdentity: string
  metadata: JsonObject
  origin?: GenerationArtifactOrigin
}>

export const generationArtifactOrigin = (artifact: Pick<GenerationArtifact, 'origin'>): GenerationArtifactOrigin => {
  const origin = artifact.origin ?? 'provider_generation'
  generationInvariant(
    ['provider_generation', 'uploaded_asset', 'transferred_generation'].includes(origin),
    'artifact_invariant',
    'Unknown generation artifact origin.',
  )
  return origin
}

export const createGenerationArtifact = (
  input: CreateGenerationArtifactInput,
  dependencies: Readonly<{ clock: Clock; ids: IdGenerator }>,
): GenerationArtifact => {
  const artifact = Object.freeze({
    id: dependencies.ids.nextId('artifact'),
    runId: input.run.id,
    workflowId: input.run.workflowId,
    nodeId: input.run.nodeId,
    mediaKind: input.run.mediaKind,
    origin: input.origin ?? 'provider_generation',
    role: input.role,
    outputIndex: input.outputIndex,
    isPrimary: input.isPrimary,
    availability: input.availability ?? 'available',
    locator: Object.freeze({ ...input.locator }) as ArtifactLocator,
    contentIdentity: input.contentIdentity,
    metadata: immutableJsonSnapshot(input.metadata),
    createdAt: dependencies.clock.now(),
    remoteAssetLinks: Object.freeze([]),
  })
  assertArtifactInvariant(artifact)
  return artifact
}

export const artifactBelongsToRun = (artifact: GenerationArtifact, run: GenerationRun): boolean =>
  artifact.runId === run.id &&
  artifact.workflowId === run.workflowId &&
  artifact.nodeId === run.nodeId &&
  artifact.mediaKind === run.mediaKind

export const assertArtifactInvariant = (artifact: GenerationArtifact): void => {
  generationArtifactOrigin(artifact)
  generationInvariant(artifact.id.trim().length > 0, 'artifact_invariant', 'Artifact id is required.')
  generationInvariant(artifact.runId.trim().length > 0, 'artifact_invariant', 'Artifact runId is required.')
  generationInvariant(
    Number.isSafeInteger(artifact.outputIndex) && artifact.outputIndex >= 0,
    'artifact_invariant',
    'Artifact outputIndex must be a non-negative safe integer.',
  )
  generationInvariant(
    artifact.contentIdentity.trim().length > 0,
    'artifact_invariant',
    'Artifact contentIdentity is required.',
  )
  immutableJsonSnapshot(artifact.metadata)
  assertAssociatedArtifactsInvariant(artifact)
  const targetKeys = new Set<string>()
  for (const link of artifact.remoteAssetLinks ?? []) {
    assertRemoteAssetLinkInvariant(link)
    generationInvariant(
      !targetKeys.has(link.targetKey),
      'artifact_invariant',
      'Artifact remote asset target is duplicated.',
    )
    targetKeys.add(link.targetKey)
  }
  if (artifact.locator.kind === 'inline_text') {
    generationInvariant(artifact.locator.text.length > 0, 'artifact_invariant', 'Text artifact content is required.')
  } else {
    const identity = artifact.locator.kind === 'provider_asset' ? artifact.locator.assetId : artifact.locator.url
    generationInvariant(identity.trim().length > 0, 'artifact_invariant', 'Artifact locator identity is required.')
    if (artifact.locator.kind === 'remote_reference') {
      generationInvariant(
        !artifact.locator.url.includes('?') && !artifact.locator.url.includes('#'),
        'artifact_invariant',
        'Persisted remote artifact locators must not contain query or fragment data.',
      )
    }
  }
}

export const assertAssociatedArtifactsInvariant = (artifact: GenerationArtifact): void => {
  const ids = new Set<string>()
  for (const item of artifact.associatedArtifacts ?? []) {
    generationInvariant(artifact.mediaKind === 'audio' && item.version === 1 && item.mediaKind === 'video' && item.role === 'soundtrack_video',
      'artifact_invariant', 'Only audio outputs may own soundtrack video companions.')
    generationInvariant(item.parentArtifactId === artifact.id && item.runId === artifact.runId && item.workflowId === artifact.workflowId && item.nodeId === artifact.nodeId,
      'artifact_invariant', 'Associated artifact ownership must match the exact parent output.')
    generationInvariant(item.id.trim().length > 0 && item.id !== artifact.id && !ids.has(item.id),
      'artifact_invariant', 'Associated artifacts require unique independent identities.')
    ids.add(item.id)
    generationInvariant(item.contentIdentity.trim().length > 0 && item.createdAt.trim().length > 0 &&
      ['available', 'missing', 'quarantined'].includes(item.availability), 'artifact_invariant', 'Associated artifact content identity is required.')
    immutableJsonSnapshot(item.metadata)
    generationInvariant(item.locator.kind === 'controlled_local', 'artifact_invariant', 'Associated video must be materialized locally before publication.')
    generationInvariant(item.locator.kind === 'controlled_local' && item.locator.url.trim().length > 0, 'artifact_invariant', 'Associated video locator is required.')
  }
}

const requiredLinkText = (value: string, label: string): void =>
  generationInvariant(value.trim().length > 0, 'artifact_invariant', `${label} is required.`)

export const assertRemoteAssetLinkInvariant = (link: RemoteAssetLink): void => {
  requiredLinkText(link.targetKey, 'Remote asset targetKey')
  requiredLinkText(link.contentHash, 'Remote asset contentHash')
  generationInvariant(
    /^[a-f0-9]{64}$/u.test(link.contentHash),
    'artifact_invariant',
    'Remote asset contentHash must be a SHA-256 digest.',
  )
  generationInvariant(
    Number.isSafeInteger(link.revision) && link.revision >= 0,
    'artifact_invariant',
    'Remote asset revision must be a non-negative safe integer.',
  )
  requiredLinkText(link.storage.vendor, 'Remote asset storage vendor')
  requiredLinkText(link.storage.accountScope, 'Remote asset storage accountScope')
  requiredLinkText(link.storage.bucket, 'Remote asset storage bucket')
  requiredLinkText(link.storage.objectKey, 'Remote asset storage objectKey')
  requiredLinkText(link.updatedAt, 'Remote asset updatedAt')
  if (link.publicUrl !== undefined) {
    let parsed: URL
    try {
      parsed = new URL(link.publicUrl)
    } catch {
      throw new GenerationDomainError('artifact_invariant', 'Remote asset publicUrl is invalid.')
    }
    generationInvariant(
      parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash,
      'artifact_invariant',
      'Persisted remote asset publicUrl must be a stable HTTPS URL without credentials or query data.',
    )
  }
  if (link.remoteAsset !== undefined) {
    requiredLinkText(link.remoteAsset.provider, 'Remote asset provider')
    requiredLinkText(link.remoteAsset.accountScope, 'Remote asset accountScope')
    requiredLinkText(link.remoteAsset.assetId, 'Remote asset id')
    generationInvariant(
      Number.isSafeInteger(link.remoteAsset.groupId) && link.remoteAsset.groupId > 0,
      'artifact_invariant',
      'Remote asset groupId must be a positive safe integer.',
    )
  }
  if (link.lease !== undefined) {
    requiredLinkText(link.lease.owner, 'Remote asset lease owner')
    requiredLinkText(link.lease.expiresAt, 'Remote asset lease expiresAt')
  }
  if (link.createState === 'bound') {
    generationInvariant(
      link.remoteAsset !== undefined,
      'artifact_invariant',
      'A bound remote asset link requires a remote identity.',
    )
  }
  if (link.status === 'ready' && link.targetKind === 'provider_asset') {
    generationInvariant(
      link.createState === 'bound' && link.remoteAsset !== undefined,
      'artifact_invariant',
      'A ready provider asset link requires a bound remote identity.',
    )
  }
}

export const upsertArtifactRemoteAssetLink = (
  artifact: GenerationArtifact,
  expectedContentIdentity: string,
  expectedLinkRevision: number | undefined,
  link: RemoteAssetLink,
): GenerationArtifact => {
  generationInvariant(
    artifact.contentIdentity === expectedContentIdentity,
    'artifact_invariant',
    'Artifact content identity changed before remote link persistence.',
  )
  assertRemoteAssetLinkInvariant(link)
  const links = [...(artifact.remoteAssetLinks ?? [])]
  const index = links.findIndex((candidate) => candidate.targetKey === link.targetKey)
  const current = links[index]
  generationInvariant(
    current?.revision === expectedLinkRevision,
    'artifact_invariant',
    'Remote asset link revision conflict.',
  )
  generationInvariant(
    link.revision === (current?.revision ?? -1) + 1,
    'artifact_invariant',
    'Remote asset link revision must advance exactly once.',
  )
  generationInvariant(
    current === undefined || current.contentHash === link.contentHash,
    'artifact_invariant',
    'Remote asset link content hash cannot change.',
  )
  if (index < 0) links.push(Object.freeze(structuredClone(link)))
  else links[index] = Object.freeze(structuredClone(link))
  const updated = Object.freeze({ ...artifact, remoteAssetLinks: Object.freeze(links) })
  assertArtifactInvariant(updated)
  return updated
}

export const assertRunArtifactInvariant = (run: GenerationRun, artifacts: readonly GenerationArtifact[]): void => {
  const ids = new Set<string>()
  for (const artifact of artifacts) {
    assertArtifactInvariant(artifact)
    if (!artifactBelongsToRun(artifact, run)) {
      throw new GenerationDomainError('artifact_invariant', `Artifact ${artifact.id} does not belong to run ${run.id}.`)
    }
    if (ids.has(artifact.id)) {
      throw new GenerationDomainError('artifact_invariant', `Artifact ${artifact.id} is duplicated.`)
    }
    ids.add(artifact.id)
  }

  if (run.status === 'succeeded') {
    generationInvariant(run.artifactIds.length > 0, 'artifact_invariant', 'A succeeded run must identify an artifact.')
    generationInvariant(
      new Set(run.artifactIds).size === run.artifactIds.length,
      'artifact_invariant',
      'A succeeded run cannot reference a duplicate artifact identity.',
    )
    for (const artifactId of run.artifactIds) {
      const artifact = artifacts.find((candidate) => candidate.id === artifactId)
      generationInvariant(
        artifact?.availability === 'available',
        'artifact_invariant',
        `Succeeded run ${run.id} references a missing or unavailable artifact.`,
        { artifactId },
      )
    }
  }
}
