import { lstat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'

import type { GenerationArtifact, RemoteAssetLink } from '@hoodmagic/generation-core'
import { parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'

import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import type {
  ArtifactPromotionIdentity,
  ArtifactPromotionRepository,
  ArtifactRemoteLinkMatch,
  ArtifactRemoteLinkQuery,
  PromotableMediaKind,
  ResolvedLocalArtifact,
} from './assetPromotionTypes'

export type LocalPromotionArtifact = Readonly<{
  filePath: string
  mimeType: string
  sizeBytes: number
  contentHash?: string
}>

export type ControlledPromotionLocator =
  | Readonly<{ kind: 'artifact'; artifactId: string }>
  | Readonly<{ kind: 'generation_image_content'; contentHash: string }>
  | Readonly<{ kind: 'workbench_content'; contentId: string; contentHash: string }>

export type GenerationArtifactPromotionRepositoryOptions = Readonly<{
  host: Pick<
    GenerationRuntimeHost,
    'findRemoteAssetLink' | 'getArtifact' | 'listRecoverableRemoteAssetLinks' | 'upsertRemoteAssetLink'
  >
  resolveLocalArtifact(
    artifact: GenerationArtifact,
    controlledLocator: ControlledPromotionLocator,
  ): Promise<LocalPromotionArtifact | undefined>
}>

const promotableMediaKinds = new Set<GenerationArtifact['mediaKind']>(['audio', 'image', 'video'])
const sha256Pattern = /^[a-f0-9]{64}$/u
const nativeImageMetadataKeys = new Set([
  'storage',
  'contentHash',
  'mimeType',
  'width',
  'height',
  'sizeBytes',
  'outputIndex',
  'revisedPrompt',
])

const isPromotableMediaKind = (value: GenerationArtifact['mediaKind']): value is PromotableMediaKind =>
  promotableMediaKinds.has(value)

const exactIdentity = (artifact: GenerationArtifact, identity: ArtifactPromotionIdentity): boolean =>
  artifact.workflowId === identity.workflowId &&
  artifact.runId === identity.runId &&
  artifact.nodeId === identity.nodeId &&
  artifact.id === identity.artifactId &&
  artifact.mediaKind === identity.mediaKind &&
  artifact.contentIdentity === identity.contentIdentity

const sourceIdentity = (artifact: GenerationArtifact): ArtifactPromotionIdentity | undefined =>
  isPromotableMediaKind(artifact.mediaKind)
    ? Object.freeze({
        workflowId: artifact.workflowId,
        runId: artifact.runId,
        nodeId: artifact.nodeId,
        artifactId: artifact.id,
        mediaKind: artifact.mediaKind,
        contentIdentity: artifact.contentIdentity,
      })
    : undefined

const controlledLocator = (artifact: GenerationArtifact): ControlledPromotionLocator | undefined => {
  if (artifact.locator.kind !== 'controlled_local') return undefined
  let url: URL
  try {
    url = new URL(artifact.locator.url)
  } catch {
    return undefined
  }
  const expectedProtocol = artifact.mediaKind === 'image' ? 'hoodmagic-image:' : 'hoodmagic-media:'
  if (url.protocol !== expectedProtocol || url.username || url.password || url.port || url.search || url.hash) {
    return undefined
  }
  const managed = parseManagedContentLocator(artifact.locator.url)
  if (managed) {
    const contentHash = managed.id.slice(0, 64)
    if (
      managed.presentation !== (artifact.mediaKind === 'image' ? 'image' : 'media') ||
      artifact.contentIdentity !== `sha256:${contentHash}` ||
      artifact.metadata.contentId !== managed.id ||
      (artifact.metadata.sha256 !== undefined && artifact.metadata.sha256 !== contentHash) ||
      (artifact.metadata.contentHash !== undefined && artifact.metadata.contentHash !== contentHash) ||
      (artifact.metadata.sha256 === undefined && artifact.metadata.contentHash === undefined) ||
      metadataNumber(artifact, 'sizeBytes') === undefined ||
      !metadataText(artifact, 'mimeType')?.startsWith(`${artifact.mediaKind}/`)
    ) return undefined
    return Object.freeze({ kind: 'workbench_content', contentId: managed.id, contentHash })
  }
  if (artifact.mediaKind === 'image' && url.hostname === 'generation-content') {
    const match = /^\/([a-f0-9]{64})$/u.exec(url.pathname)
    const contentHash = match?.[1]
    const metadataHash = metadataText(artifact, 'contentHash')
    const metadataMimeType = metadataText(artifact, 'mimeType')
    const metadataSize = metadataNumber(artifact, 'sizeBytes')
    const metadataWidth = metadataNumber(artifact, 'width')
    const metadataHeight = metadataNumber(artifact, 'height')
    const revisedPrompt = artifact.metadata.revisedPrompt
    if (
      !contentHash ||
      artifact.legacyProjection === true ||
      Object.keys(artifact.metadata).some((key) => !nativeImageMetadataKeys.has(key)) ||
      artifact.metadata.storage !== 'managed_local' ||
      contentHashFromIdentity(artifact.contentIdentity) !== contentHash ||
      metadataHash !== contentHash ||
      (metadataMimeType !== 'image/png' && metadataMimeType !== 'image/jpeg' && metadataMimeType !== 'image/webp') ||
      metadataSize === undefined ||
      metadataWidth === undefined ||
      metadataHeight === undefined ||
      artifact.metadata.outputIndex !== artifact.outputIndex ||
      (revisedPrompt !== undefined &&
        (typeof revisedPrompt !== 'string' || !revisedPrompt.trim() || revisedPrompt.length > 16_384))
    ) {
      return undefined
    }
    return Object.freeze({ kind: 'generation_image_content', contentHash })
  }
  if (url.hostname !== 'artifact') return undefined
  const match = /^\/([^/]+)$/u.exec(url.pathname)
  if (!match?.[1] || /%2f|%5c/iu.test(match[1])) return undefined
  try {
    const decoded = decodeURIComponent(match[1])
    return decoded.trim() ? Object.freeze({ kind: 'artifact', artifactId: decoded }) : undefined
  } catch {
    return undefined
  }
}

const contentHashFromIdentity = (identity: string): string | undefined => {
  const candidate = identity.startsWith('sha256:') ? identity.slice('sha256:'.length) : identity
  return sha256Pattern.test(candidate) ? candidate : undefined
}

const metadataText = (artifact: GenerationArtifact, key: string): string | undefined => {
  const value = artifact.metadata[key]
  return typeof value === 'string' && value.trim() ? value : undefined
}

const metadataNumber = (artifact: GenerationArtifact, key: string): number | undefined => {
  const value = artifact.metadata[key]
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

const mediaMimeMatches = (mediaKind: PromotableMediaKind, mimeType: string): boolean =>
  new RegExp(`^${mediaKind}/[A-Za-z0-9][A-Za-z0-9.+-]*$`, 'u').test(mimeType)

const sameQuery = (link: RemoteAssetLink, query: ArtifactRemoteLinkQuery): boolean =>
  link.contentHash === query.contentHash && link.targetKind === query.targetKind && link.targetKey === query.targetKey

export class GenerationArtifactPromotionRepository implements ArtifactPromotionRepository {
  constructor(private readonly options: GenerationArtifactPromotionRepositoryOptions) {}

  async resolve(identity: ArtifactPromotionIdentity): Promise<ResolvedLocalArtifact | undefined> {
    const artifact = await this.exactArtifact(identity)
    if (!artifact || artifact.availability !== 'available') return undefined
    const locator = controlledLocator(artifact)
    if (!locator) return undefined
    const local = await this.options.resolveLocalArtifact(artifact, locator)
    if (!local || !isAbsolute(local.filePath) || !mediaMimeMatches(identity.mediaKind, local.mimeType)) return undefined

    const canonicalPath = resolve(local.filePath)
    const info = await lstat(canonicalPath).catch(() => undefined)
    if (!info?.isFile() || info.isSymbolicLink() || info.size !== local.sizeBytes) return undefined

    const metadataMimeType = metadataText(artifact, 'mimeType')
    const metadataSize = metadataNumber(artifact, 'sizeBytes')
    if (
      (metadataMimeType !== undefined && metadataMimeType !== local.mimeType) ||
      (metadataSize !== undefined && metadataSize !== local.sizeBytes)
    ) {
      return undefined
    }

    const identityHash = contentHashFromIdentity(artifact.contentIdentity)
    const metadataHash = metadataText(artifact, 'contentHash') ?? metadataText(artifact, 'sha256')
    if (
      (local.contentHash !== undefined && !sha256Pattern.test(local.contentHash)) ||
      (identityHash !== undefined && local.contentHash !== undefined && identityHash !== local.contentHash) ||
      (metadataHash !== undefined && local.contentHash !== undefined && metadataHash !== local.contentHash)
    ) {
      return undefined
    }

    const contentHash = local.contentHash ?? identityHash
    return Object.freeze({
      identity,
      filePath: canonicalPath,
      mimeType: local.mimeType,
      sizeBytes: local.sizeBytes,
      ...(contentHash === undefined ? {} : { contentHash }),
    })
  }

  async getRemoteLinks(identity: ArtifactPromotionIdentity): Promise<readonly RemoteAssetLink[]> {
    const artifact = await this.exactArtifact(identity)
    return artifact ? Object.freeze([...(artifact.remoteAssetLinks ?? [])]) : Object.freeze([])
  }

  async findRemoteLink(query: ArtifactRemoteLinkQuery): Promise<ArtifactRemoteLinkMatch | undefined> {
    const match = await this.options.host.findRemoteAssetLink(query)
    const source = match && sourceIdentity(match.artifact)
    if (!match || !source || !sameQuery(match.link, query)) return undefined
    return Object.freeze({ source, link: match.link })
  }

  async listRecoverableRemoteLinks(): Promise<readonly ArtifactRemoteLinkMatch[]> {
    const matches = await this.options.host.listRecoverableRemoteAssetLinks()
    return Object.freeze(
      matches.flatMap((match) => {
        const source = sourceIdentity(match.artifact)
        return source ? [Object.freeze({ source, link: match.link })] : []
      }),
    )
  }

  async compareAndSetRemoteLink(
    identity: ArtifactPromotionIdentity,
    expectedContentIdentity: string,
    expectedLinkRevision: number | undefined,
    link: RemoteAssetLink,
  ): Promise<RemoteAssetLink | undefined> {
    if (expectedContentIdentity !== identity.contentIdentity) return undefined
    const artifact = await this.exactArtifact(identity)
    if (!artifact || artifact.contentIdentity !== expectedContentIdentity) return undefined
    const current = artifact.remoteAssetLinks?.find((candidate) => candidate.targetKey === link.targetKey)
    if (current?.revision !== expectedLinkRevision) return undefined

    try {
      const updated = await this.options.host.upsertRemoteAssetLink(
        identity.workflowId,
        identity.runId,
        identity.artifactId,
        expectedContentIdentity,
        expectedLinkRevision,
        link,
      )
      if (!exactIdentity(updated, identity)) return undefined
      const persisted = updated.remoteAssetLinks?.find((candidate) => candidate.targetKey === link.targetKey)
      return persisted?.revision === link.revision ? persisted : undefined
    } catch (error) {
      let latest: GenerationArtifact | undefined
      try {
        latest = await this.options.host.getArtifact(identity.workflowId, identity.runId, identity.artifactId)
      } catch {
        throw error
      }
      const latestLink = latest?.remoteAssetLinks?.find((candidate) => candidate.targetKey === link.targetKey)
      if (
        !latest ||
        !exactIdentity(latest, identity) ||
        latest.contentIdentity !== expectedContentIdentity ||
        latestLink?.revision !== expectedLinkRevision
      ) {
        return undefined
      }
      throw error
    }
  }

  private async exactArtifact(identity: ArtifactPromotionIdentity): Promise<GenerationArtifact | undefined> {
    const artifact = await this.options.host.getArtifact(identity.workflowId, identity.runId, identity.artifactId)
    return artifact && exactIdentity(artifact, identity) ? artifact : undefined
  }
}
