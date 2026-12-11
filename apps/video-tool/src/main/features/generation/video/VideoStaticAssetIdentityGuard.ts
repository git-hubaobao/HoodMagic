import type { StartGenerationCommand } from '@hoodmagic/generation-core'
import type {
  CanvasMediaKind,
  GenerationInputReferenceSnapshot,
  GenerationInputSnapshot,
  WorkflowDocument,
} from '@hoodmagic/video-core'

import { isCanonicalVideoContentIdentity } from './VideoGenerationContentIdentity'
import { isWorkflowFrameMode, workflowExecutionInputEdges } from '@hoodmagic/video-core'

type StaticAssetNode = Extract<
  WorkflowDocument['nodes'][number],
  { type: 'image_asset' | 'video_asset' | 'audio_asset' }
>

export type VideoStaticAssetContentIdentityResolver = (
  input: Readonly<{
    workflowId: string
    assetId: string
    mediaKind: Exclude<CanvasMediaKind, 'text'>
  }>,
) => Promise<string | undefined>

export class VideoStaticAssetContentIdentityError extends Error {
  readonly code = 'video_content_identity_required'

  constructor() {
    super(
      'Video references must use a verified SHA-256 content identity. Re-import or promote the selected asset before submitting.',
    )
    this.name = 'VideoStaticAssetContentIdentityError'
  }
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const isStaticAssetNode = (node: WorkflowDocument['nodes'][number]): node is StaticAssetNode =>
  node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset'

const staticAssetMediaKind = (node: StaticAssetNode): Exclude<CanvasMediaKind, 'text'> =>
  node.type === 'image_asset' ? 'image' : node.type === 'video_asset' ? 'video' : 'audio'

const staticAssetsFor = (
  workflow: WorkflowDocument,
  targetNodeId: string,
): readonly Readonly<{ assetId: string; mediaKind: Exclude<CanvasMediaKind, 'text'> }>[] => {
  const assets = new Map<string, Exclude<CanvasMediaKind, 'text'> | null>()
  const add = (assetId: string, mediaKind: Exclude<CanvasMediaKind, 'text'>): void => {
    if (!assetId.trim()) return
    const existing = assets.get(assetId)
    // One durable identity cannot claim two media types, including when the
    // collision crosses embedded/direct inputs and ordinary graph edges.
    assets.set(assetId, existing !== undefined && existing !== mediaKind ? null : mediaKind)
  }
  const target = workflow.nodes.find((node) => node.id === targetNodeId)
  if (target?.type === 'video_generation' && !(target.data.frameInputs && isWorkflowFrameMode(target.data.generationMode))) {
    if (target.data.sourceAsset) add(target.data.sourceAsset.assetId, 'video')
    for (const reference of target.data.operationReferenceAssets ?? []) {
      add(
        reference.assetId,
        reference.mediaType === 'Image' ? 'image' : reference.mediaType === 'Audio' ? 'audio' : 'video',
      )
    }
  }
  for (const edge of workflowExecutionInputEdges(workflow, targetNodeId)) {
    if (edge.targetNodeId !== targetNodeId || edge.targetHandle === 'prompt') continue
    const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
    if (!source || !isStaticAssetNode(source) || !source.data.assetId.trim()) continue
    // A durable asset id cannot safely identify two media types. Omit an
    // ambiguous mapping so the submission boundary rejects it below.
    if (edge.binding?.mode !== 'pinned' && edge.binding?.mode !== 'imported') add(edge.binding?.mode === 'asset' ? edge.binding.assetId : source.data.assetId, staticAssetMediaKind(source))
  }
  const result: Array<Readonly<{ assetId: string; mediaKind: Exclude<CanvasMediaKind, 'text'> }>> = []
  for (const [assetId, mediaKind] of assets) {
    if (mediaKind !== null) result.push(Object.freeze({ assetId, mediaKind }))
  }
  return Object.freeze(result)
}

export const resolveVideoStaticAssetContentIdentities = async (
  workflow: WorkflowDocument,
  targetNodeId: string,
  resolver: VideoStaticAssetContentIdentityResolver | undefined,
): Promise<Readonly<Record<string, string | undefined>>> => {
  const assets = staticAssetsFor(workflow, targetNodeId)
  if (assets.length === 0 || !resolver) return Object.freeze({})
  const resolved = await Promise.all(
    assets.map(async (asset) => {
      let contentIdentity: string | undefined
      try {
        contentIdentity = await resolver({ workflowId: workflow.id, ...asset })
      } catch {
        throw new VideoStaticAssetContentIdentityError()
      }
      return isCanonicalVideoContentIdentity(contentIdentity) ? ([asset.assetId, contentIdentity] as const) : undefined
    }),
  )
  return Object.freeze(
    Object.fromEntries(resolved.filter((entry): entry is readonly [string, string] => entry !== undefined)),
  )
}

/** Kinds are admitted only alongside identities resolved for that exact media
 * kind by Main's catalog resolver, never from embedded URLs or claimed hashes. */
export const verifiedVideoStaticAssetMediaKinds = (
  workflow: WorkflowDocument,
  targetNodeId: string,
  identities: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, Exclude<CanvasMediaKind, 'text'>>> =>
  Object.freeze(
    Object.fromEntries(
      staticAssetsFor(workflow, targetNodeId)
        .filter((asset) => isCanonicalVideoContentIdentity(identities[asset.assetId]))
        .map((asset) => [asset.assetId, asset.mediaKind]),
    ),
  )

export const videoStaticAssetIdentitiesAreVerified = (
  snapshot: GenerationInputSnapshot,
  identities: Readonly<Record<string, string | undefined>>,
): boolean =>
  snapshot.references.every(
    (reference) =>
      isCanonicalVideoContentIdentity(reference.contentIdentity) &&
      (reference.assetId === undefined || identities[reference.assetId] === reference.contentIdentity),
  )

export const canonicalizeVideoStaticAssetClaims = (
  command: StartGenerationCommand,
  snapshot: GenerationInputSnapshot,
): StartGenerationCommand => {
  if (command.mediaKind !== 'video' || !Array.isArray(command.inputSnapshot.references)) return command
  const identities = new Map<
    string,
    Readonly<{
      origin: GenerationInputReferenceSnapshot['origin']
      contentIdentity: string
      contentHash: string
    }>
  >()
  for (const reference of snapshot.references) {
    if (reference.source.kind !== 'asset') continue
    identities.set(
      reference.source.assetId,
      Object.freeze({
        origin: reference.origin,
        contentIdentity: reference.contentIdentity,
        contentHash: reference.contentHash,
      }),
    )
  }
  if (identities.size === 0) return command
  const references = command.inputSnapshot.references.map((candidate) => {
    if (!isPlainRecord(candidate) || candidate.kind !== 'asset' || typeof candidate.assetId !== 'string') {
      return candidate
    }
    const identity = identities.get(candidate.assetId)
    return identity ? { ...candidate, ...identity } : candidate
  })
  return Object.freeze({
    ...command,
    inputSnapshot: Object.freeze({ ...command.inputSnapshot, references: Object.freeze(references) }),
  })
}
