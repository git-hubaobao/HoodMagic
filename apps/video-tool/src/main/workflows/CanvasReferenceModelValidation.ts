import {
  getVideoModelOperationContract,
  getVideoModelInputRules,
  getVideoOperationAvailability,
  getVideoOperationDurationPolicy,
  workflowFrameInputEdge,
  textGenerationInputLimits,
  type WorkflowDocument,
  type WorkflowEdge,
} from '@hoodmagic/video-core'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Service'
import { isTextRuntimeAdapterId } from '../features/generation/text/TextRequestMapper'
import {
  isAudioAdapterId,
  normalizeAudioExecutionCapabilities,
} from '../features/generation/audio/AudioProviderAdapter'
import { mainImageAdapterContract } from '../media/imageSizingCapabilities'
import { resolveTextInputPolicy } from '../media/textModelCapabilities'

type Facts = Readonly<{ identity: string; durationSeconds?: number | undefined }>
type Dependencies = Readonly<{
  getCatalog(): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
  resolveFacts(workflow: WorkflowDocument, edge: WorkflowEdge): Promise<Facts>
  resolveAssetFacts(assetId: string): Promise<Facts>
  unavailableEdgeIds?: readonly string[]
  unavailableAssetIds?: readonly string[]
}>

/** Shared graph admission for pointer links and Canvas picking; no remote account probe. */
export async function validateCanvasReferenceModels(
  workflow: WorkflowDocument,
  targetNodeIds: readonly string[],
  dependencies: Dependencies,
): Promise<void> {
  const catalog = await dependencies.getCatalog()
  for (const id of targetNodeIds) {
    try {
      const node = workflow.nodes.find((value) => value.id === id)
      if (!node || !['image_generation', 'video_generation', 'audio_generation', 'text_generation'].includes(node.type))
        throw Error('Select a supported model before adding a media reference.')
      // A video-to-sound draft owns one exact video even before model selection.
      // This admission path never supplies an execution model or relaxes generation preflight.
      if (node.type === 'audio_generation' && node.data.audioIntent === 'video_to_sound') {
        const references = workflow.edges.filter((edge) => edge.targetNodeId === id && edge.sourceHandle !== 'text')
        if (
          references.length > 1 ||
          node.data.sourceAsset ||
          node.data.audioReferenceAssets?.length ||
          references.some((edge) => edge.sourceHandle !== 'video' || edge.targetHandle !== 'referenceVideos')
        )
          throw Error('A video-to-sound draft accepts one video reference only.')
        for (const edge of references) {
          if (dependencies.unavailableEdgeIds?.includes(edge.id)) continue
          if (!edge.binding || !['asset', 'pinned', 'imported'].includes(edge.binding.mode))
            throw Error('Choose a fixed original video version before saving this reference.')
          const facts = await dependencies.resolveFacts(workflow, edge)
          if (!facts.identity.trim() || !Number.isFinite(facts.durationSeconds) || facts.durationSeconds! <= 0)
            throw Error('Reference original or duration is unavailable. Retry reading the original.')
        }
      }
      const modelConfigId = 'modelConfigId' in node.data ? node.data.modelConfigId : undefined
      const candidates = catalog.mediaModelConfigs.filter((value) =>
        modelConfigId
          ? value.id === modelConfigId
          : node.type === 'text_generation' &&
            value.mediaKind === 'text' &&
            value.upstreamModel === node.data.model &&
            isTextRuntimeAdapterId(value.adapterId) &&
            value.contractVersion === 1 &&
            catalog.providerConnections.some(
              (connection) =>
                connection.id === value.providerConnectionId &&
                connection.enabled &&
                connection.providerProfileId === node.data.providerId,
            ),
      )
      const model = candidates.length === 1 ? candidates[0] : undefined
      if (!model || !model.enabled || model.buildStatus.state !== 'supported') continue // Recoverable model binding draft; execution remains strict.
      if (model.mediaKind !== node.type.replace('_generation', ''))
        throw Error('The selected model cannot consume this reference.')
      // A shot is a document binding, not an audio/video original with a duration.
      // Its aggregate inputs are validated by the storyboard compiler at preflight.
      const incoming = workflow.edges.filter((edge) => edge.targetNodeId === id && edge.sourceHandle !== 'text' && edge.targetHandle !== 'shotInput' && edge.binding?.mode !== 'storyboard_row')
      const edges =
        node.type === 'video_generation' &&
        ['first_frame', 'first_last_frame'].includes(node.data.generationMode ?? '') &&
        node.data.frameInputs
          ? node.data.frameInputs.slots.map((slot, index) => workflowFrameInputEdge(workflow, node, slot, index))
          : incoming
      if (!edges.length) continue
      // Compatibility fields may mirror an explicit edge. Count each exact asset once,
      // but never collapse distinct fixed artifacts or role-bearing frame edges.
      const edgeAssetIds = new Set(
        edges.flatMap((edge) => {
          if (edge.binding?.mode === 'asset') return [edge.binding.assetId]
          const source = workflow.nodes.find((source) => source.id === edge.sourceNodeId)
          return edge.binding?.mode !== 'pinned' && source && 'assetId' in source.data ? [source.data.assetId] : []
        }),
      )
      const direct = new Map<string, { assetId: string; mediaType: string }>()
      const frameModeDraft =
        node.type === 'video_generation' && ['first_frame', 'first_last_frame'].includes(node.data.generationMode ?? '')
      if (!frameModeDraft) {
        const retained =
          node.type === 'image_generation'
            ? node.data.imageReferenceAssets
            : node.type === 'audio_generation'
              ? node.data.audioReferenceAssets
              : node.type === 'video_generation'
                ? node.data.operationReferenceAssets
                : []
        for (const asset of retained ?? []) if (!edgeAssetIds.has(asset.assetId)) direct.set(asset.assetId, asset)
        if (
          (node.type === 'image_generation' || node.type === 'audio_generation' || node.type === 'video_generation') &&
          node.data.sourceAsset &&
          !edgeAssetIds.has(node.data.sourceAsset.assetId)
        )
          direct.set(node.data.sourceAsset.assetId, {
            ...node.data.sourceAsset,
            mediaType:
              node.type === 'image_generation' ? 'Image' : node.type === 'audio_generation' ? 'Audio' : 'Video',
          })
      }
      const count = (kind: string) =>
        edges.filter((edge) => edge.sourceHandle === kind).length +
        [...direct.values()].filter((asset) => asset.mediaType.toLowerCase() === kind).length
      const values = model.capabilityValues
      if (node.type === 'video_generation') {
        const contract = getVideoModelOperationContract(model.upstreamModel)
        const mode =
          node.data.generationMode ??
          (node.data.functionMode === 'video_editor'
            ? 'edit'
            : node.data.functionMode === 'video_extender'
              ? 'extend'
              : 'reference')
        if (!contract || getVideoOperationAvailability(model.upstreamModel, mode) !== 'ready' || mode === 'text_only')
          throw Error('This video mode cannot consume references.')
        const rules = getVideoModelInputRules(model.upstreamModel)
        const frameMode = mode === 'first_frame' || mode === 'first_last_frame'
        // Candidate frame edges remain in the graph; only selected slots compile.
        if (
          count('image') > (frameMode ? (mode === 'first_frame' ? 1 : 2) : rules.imageMax) ||
          count('video') > (frameMode ? 0 : rules.videoMax) ||
          count('audio') > (frameMode ? 0 : rules.audioMax)
        )
          throw Error('The selected model reference limit is reached.')
        const facts = new Map<string, { kind: string; durationSeconds?: number | undefined }>()
        for (const edge of edges) {
          if (dependencies.unavailableEdgeIds?.includes(edge.id)) continue
          if (edge.sourceHandle === 'image' || !edge.binding || edge.binding.mode === 'follow_active') continue
          const fact = await dependencies.resolveFacts(workflow, edge)
          if (!Number.isFinite(fact.durationSeconds) || fact.durationSeconds! <= 0)
            throw Error('Reference duration is unavailable. Retry reading the original.')
          facts.set(fact.identity, { kind: edge.sourceHandle, durationSeconds: fact.durationSeconds })
        }
        if (node.data.sourceAsset?.assetId && !dependencies.unavailableAssetIds?.includes(node.data.sourceAsset.assetId) && (mode === 'edit' || mode === 'extend')) {
          const fact = await dependencies.resolveAssetFacts(node.data.sourceAsset.assetId)
          if (!Number.isFinite(fact.durationSeconds) || fact.durationSeconds! <= 0)
            throw Error('Source duration is unavailable. Retry reading the original.')
          facts.set(fact.identity, { kind: 'video', durationSeconds: fact.durationSeconds })
        }
        for (const asset of direct.values()) {
          if (dependencies.unavailableAssetIds?.includes(asset.assetId)) continue
          const kind = asset.mediaType.toLowerCase()
          if (kind === 'image') continue
          const fact = await dependencies.resolveAssetFacts(asset.assetId)
          if (!Number.isFinite(fact.durationSeconds) || fact.durationSeconds! <= 0)
            throw Error('Reference duration is unavailable. Retry reading the original.')
          facts.set(fact.identity, { kind, durationSeconds: fact.durationSeconds })
        }
        const sum = (kind: string) =>
          [...facts.values()]
            .filter((item) => item.kind === kind)
            .reduce((total, item) => total + item.durationSeconds!, 0)
        const inputSeconds = sum('video'),
          audioSeconds = sum('audio')
        const duration = getVideoOperationDurationPolicy(model.upstreamModel, mode, inputSeconds)
        if (
          inputSeconds > rules.referenceDurationMax ||
          audioSeconds > rules.referenceDurationMax ||
          (!duration.followsSource && node.data.duration > 0 && node.data.duration > duration.max)
        )
          throw Error('Reference and output durations exceed this model budget.')
      } else if (node.type === 'text_generation') {
        // The catalog projection carries the connection-resolved protocol.
        // Resolve the same policy here for safe defaults, but do not use a
        // model's execution mode as a document-save admission gate. A text
        // node must be able to retain references while its model is changed;
        // TextGenerationRuntime applies the strict capability check at start.
        const protocol =
          model.textInputPolicy?.image.representation === 'input_image' || values.protocol === 'responses'
            ? 'responses'
            : 'chat-completions'
        const policy = resolveTextInputPolicy(
          model.upstreamModel,
          {
            textToText: true,
            supportsImageInput: model.capabilityValues.supportsImageInput === true,
          },
          {
            adapterId: model.adapterId,
            protocol,
            basicCompatible: model.textCompatibility === 'unverified',
          },
        )
        const originals = new Map<
          string,
          { kind: 'image' | 'video' | 'audio' | 'markdown' | 'document'; durationSeconds?: number }
        >()
        let requestedVideoFrames = 0
        let documentPages = 0
        for (const attachment of node.data.attachments ?? []) {
          const key = `${attachment.kind}\u0000${attachment.contentIdentity}`
          if (originals.has(key)) continue
          originals.set(key, {
            kind: attachment.kind,
            ...(attachment.kind === 'video' ? { durationSeconds: attachment.durationSeconds } : {}),
          })
          if (attachment.kind === 'video') requestedVideoFrames += attachment.processing.maxFrames
          if (attachment.kind === 'document') documentPages += attachment.pageCount ?? 0
        }
        for (const edge of edges) {
          if (dependencies.unavailableEdgeIds?.includes(edge.id)) continue
          if (edge.sourceHandle !== 'image' && edge.sourceHandle !== 'video' && edge.sourceHandle !== 'audio') continue
          const fact = await dependencies.resolveFacts(workflow, edge)
          if (!fact.identity.trim()) throw Error('Reference original identity is unavailable. Retry reading the original.')
          const key = `${edge.sourceHandle}\u0000${fact.identity}`
          if (originals.has(key)) continue
          const durationSeconds = fact.durationSeconds
          const original: {
            kind: 'image' | 'video' | 'audio'
            durationSeconds?: number
          } = { kind: edge.sourceHandle as 'image' | 'video' | 'audio' }
          if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds))
            original.durationSeconds = durationSeconds
          originals.set(key, original)
          if (edge.sourceHandle !== 'video') continue
          const processing = node.data.videoContextProcessing
          const maxFrames =
            processing?.maxFrames ?? Math.min(policy.video.maxSampledFrames, textGenerationInputLimits.maxVideoFrames)
          requestedVideoFrames += maxFrames
          if (processing) {
            if (
              processing.maxFrames > textGenerationInputLimits.maxVideoFrames ||
              processing.endSeconds - processing.startSeconds > textGenerationInputLimits.maxVideoSampleSeconds
            )
              throw Error('Text video frame-analysis range exceeds the safe processing limit.')
            if (
              Number.isFinite(fact.durationSeconds) &&
              processing.endSeconds > (fact.durationSeconds as number)
            )
              throw Error('Text video frame-analysis range exceeds the original duration.')
          }
        }
        const count = (kind: 'image' | 'video' | 'audio' | 'markdown') =>
          [...originals.values()].filter((item) => item.kind === kind).length
        if (
          originals.size > textGenerationInputLimits.maxAttachments ||
          count('video') > textGenerationInputLimits.maxVideoReferences ||
          count('image') + requestedVideoFrames + documentPages > textGenerationInputLimits.maxAttachments
        )
          throw Error('Text reference limits exceed the safe retained-input budget.')
      } else {
        const audioPolicy =
          node.type === 'audio_generation' && isAudioAdapterId(model.adapterId)
            ? normalizeAudioExecutionCapabilities(model.adapterId, values).referencePolicy
            : undefined
        if (audioPolicy && !audioPolicy.allowsMixedMedia && ['image', 'video', 'audio'].filter((kind) => count(kind) > 0).length > 1)
          throw Error('The selected audio model cannot combine reference media.')
        const limits =
          node.type === 'image_generation'
            ? {
                image:
                  values.referenceImage === true
                    ? (mainImageAdapterContract(model.adapterId, model.upstreamModel)?.maxReferenceImages ?? 0)
                    : 0,
                video: 0,
                audio: 0,
              }
            : node.type === 'audio_generation'
              ? {
                  image: audioPolicy?.acceptedMedia.includes('image') ? (audioPolicy.maxByMedia.image ?? 0) : 0,
                  video: audioPolicy?.acceptedMedia.includes('video') ? (audioPolicy.maxByMedia.video ?? 0) : 0,
                  audio: audioPolicy?.acceptedMedia.includes('audio') ? (audioPolicy.maxByMedia.audio ?? 0) : 0,
                }
              : { image: 0, video: 0, audio: 0 }
        if (Object.entries(limits).some(([kind, max]) => count(kind) > max))
          throw Error('The selected model does not support this reference type or count.')
      }
    } catch (cause) {
      throw Object.assign(
        new Error(cause instanceof Error ? cause.message : 'The target model cannot accept this reference.', { cause }),
        {
          code: 'canvas_reference_invalid',
          stage: 'reference_validation',
          nodeId: id,
          field: 'data.modelConfigId',
          committed: false,
        },
      )
    }
  }
}
