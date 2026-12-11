import {
  type CanvasCatalogModelCapability,
  compileWorkflowMaterialMentions,
  type GenerationInputSnapshot,
  parseWorkflowMaterialMentions,
  type WorkflowDocument,
  WORKFLOW_ASSET_MENTION_PREFIX,
  type WorkflowMaterialMentionReference,
} from '@hoodmagic/video-core'

import { resolveCanvasAudioExecutionConfiguration } from '../features/generation/canvas/CanvasAudioGenerationPreflight'

export type CanvasAudioFrozenMentionErrorCode =
  | 'material_mention_invalid'
  | 'material_mention_unbound'
  | 'material_mention_model_unsupported'
  | 'material_mention_reference_limit'
  | 'snapshot_mismatch'

/** No binding IDs, locators, or hashes in errors passed to the UI. */
export class CanvasAudioFrozenMentionError extends Error {
  constructor(readonly code: CanvasAudioFrozenMentionErrorCode) {
    super(code)
    this.name = 'CanvasAudioFrozenMentionError'
  }
}

const fail = (code: CanvasAudioFrozenMentionErrorCode): never => {
  throw new CanvasAudioFrozenMentionError(code)
}

export const sourceCanvasAudioMentionPrompt = (
  workflow: WorkflowDocument,
  snapshot: GenerationInputSnapshot,
): string => {
  const source = workflow.nodes.find((node) => node.id === snapshot.prompt.sourceNodeId)
  if (source?.id === snapshot.targetNodeId && source.type === 'audio_generation') return source.data.prompt
  if (source?.type === 'prompt') return source.data.text
  return fail('material_mention_unbound')
}

const sameMention = (
  left: NonNullable<GenerationInputSnapshot['prompt']['mentions']>[number],
  right: NonNullable<GenerationInputSnapshot['prompt']['mentions']>[number],
): boolean =>
  left.bindingId === right.bindingId &&
  left.mediaKind === right.mediaKind &&
  left.ordinal === right.ordinal &&
  left.sourceNodeId === right.sourceNodeId &&
  left.contentIdentity === right.contentIdentity &&
  left.contentHash === right.contentHash &&
  left.bindingMode === right.bindingMode

/**
 * A direct marker containing only a node ID is not a durable material identity:
 * replacing that node's sourceAsset would silently rebind the old prose. Refuse
 * it until the graph compiler and insertion transaction use asset-scoped IDs.
 */
const directBindingMatchesAsset = (
  reference: GenerationInputSnapshot['references'][number],
  targetNodeId: string,
): boolean => {
  if (!reference.bindingId?.startsWith('direct:')) return true
  if (reference.source.kind !== 'asset') return false
  return (
    reference.bindingId === `direct:${targetNodeId}:reference:${reference.source.assetId}` ||
    reference.bindingId === `direct:${targetNodeId}:asset:${reference.source.assetId}`
  )
}

/**
 * Recompile Main's authoritative serialized prompt against the immutable graph
 * snapshot before converting provider-neutral mentions to an exact adapter's
 * syntax. This cannot be reconstructed from snapshot.prompt.text alone: Core
 * intentionally removed the serialized markers from that field.
 *
 * sourcePrompt must be read by Main from the frozen prompt source (the inline
 * node, a prompt node, or the resolved text artifact), never from the renderer.
 */
export const compileCanvasAudioFrozenMentions = ({
  sourcePrompt,
  snapshot,
  capability,
}: Readonly<{
  sourcePrompt: string
  snapshot: GenerationInputSnapshot
  capability: CanvasCatalogModelCapability
}>): string => {
  if (typeof sourcePrompt !== 'string' || sourcePrompt.length > 128 * 1024) fail('material_mention_invalid')
  if (snapshot.outputMediaKind !== 'audio' || snapshot.prompt.sourceNodeId.length === 0) fail('snapshot_mismatch')

  const execution = resolveCanvasAudioExecutionConfiguration(capability)
  if (execution.state !== 'active') throw new CanvasAudioFrozenMentionError('snapshot_mismatch')
  if (
    snapshot.model.modelConfigId !== execution.model.id ||
    snapshot.model.modelId !== execution.model.upstreamModel ||
    snapshot.model.providerId !== capability.providerId
  )
    fail('snapshot_mismatch')

  const segments = (() => {
    try {
      return parseWorkflowMaterialMentions(sourcePrompt.trim())
    } catch {
      return fail('material_mention_invalid')
    }
  })()
  const hasMarkers = segments.some((segment) => segment.type === 'material')
  const frozenMentions = snapshot.prompt.mentions ?? []
  if (!hasMarkers && frozenMentions.length === 0) {
    if (sourcePrompt.includes(WORKFLOW_ASSET_MENTION_PREFIX)) fail('material_mention_invalid')
    if (sourcePrompt.trim() !== snapshot.prompt.text) fail('snapshot_mismatch')
    return snapshot.prompt.text
  }
  if (!hasMarkers) fail('snapshot_mismatch')
  if (frozenMentions.length === 0) fail('material_mention_unbound')
  if (
    snapshot.prompt.dialect !== 'ordered_audio_mentions' ||
    capability.promptMaterialMentionDialect !== 'ordered_audio_mentions' ||
    !capability.acceptedInputMediaKinds.includes('audio')
  )
    fail('material_mention_model_unsupported')

  const adapterId = execution.model.adapterId
  if (adapterId !== 'volcengine.seed-audio' && adapterId !== 'bailian.qwen-audio')
    fail('material_mention_model_unsupported')
  const audioReferences = snapshot.references.filter((reference) => reference.mediaKind === 'audio')
  if (audioReferences.length > 3 || frozenMentions.length > 3) fail('material_mention_reference_limit')
  if (
    snapshot.references.some((reference) => reference.mediaKind !== 'audio') ||
    audioReferences.some((reference) => !reference.bindingId || !reference.bindingMode) ||
    segments.some(
      (segment) =>
        segment.type === 'material' &&
        segment.bindingId.startsWith('direct:') &&
        !audioReferences.some(
          (reference) =>
            reference.bindingId === segment.bindingId && directBindingMatchesAsset(reference, snapshot.targetNodeId),
        ),
    )
  )
    fail('material_mention_unbound')

  let compiled: ReturnType<typeof compileWorkflowMaterialMentions>
  try {
    compiled = compileWorkflowMaterialMentions({
      text: sourcePrompt.trim(),
      dialect: 'ordered_audio_mentions',
      allowLegacyAssetMarkers: false,
      references: audioReferences.map(
        (reference): WorkflowMaterialMentionReference => ({
          bindingId: reference.bindingId as string,
          mediaKind: 'audio',
          order: reference.order,
          sourceNodeId: reference.sourceNodeId,
          contentIdentity: reference.contentIdentity,
          contentHash: reference.contentHash,
          bindingMode: reference.bindingMode as WorkflowMaterialMentionReference['bindingMode'],
        }),
      ),
    })
  } catch {
    return fail('material_mention_unbound')
  }
  if (
    compiled.mentions.length !== frozenMentions.length ||
    compiled.mentions.some((mention, index) => !frozenMentions[index] || !sameMention(mention, frozenMentions[index]))
  )
    fail('snapshot_mismatch')

  const byBinding = new Map(frozenMentions.map((mention) => [mention.bindingId, mention.ordinal]))
  const token = adapterId === 'volcengine.seed-audio' ? '@音频' : '@voice'
  const prompt = segments
    .map((segment) => {
      if (segment.type === 'text') return segment.text
      const ordinal = byBinding.get(segment.bindingId)
      if (!ordinal || ordinal > 3) return fail('material_mention_unbound')
      return `${token}${ordinal}`
    })
    .join('')
  if (snapshot.prompt.text !== compiled.text && snapshot.prompt.text !== prompt)
    fail('snapshot_mismatch')
  if (prompt.length > 9_999) fail('material_mention_invalid')
  return prompt
}
