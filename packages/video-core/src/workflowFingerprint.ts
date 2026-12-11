import { parseVideoOperationParameters } from './videoOperationParameters'
import type { WorkflowAssetInputReferenceSnapshot, WorkflowInputSnapshot } from './shared/types/workflow'
import * as workflowAudioReference from './workflowAudioReference'
import { isWorkflowGeneratedImageInputReference, isWorkflowRunInputReference } from './workflowGeneratedReference'

const normalizePromptForFingerprint = (prompt: string): string => prompt.trim().replace(/\s+/g, ' ')

const fnv1a = (value: string): string => {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export const getWorkflowInputFingerprint = (snapshot: WorkflowInputSnapshot): string => {
  const normalizedReferences = snapshot.references.map((reference) => {
    if (isWorkflowGeneratedImageInputReference(reference)) {
      return {
        mediaType: reference.mediaType,
        sourceKind: reference.source.kind,
        workflowId: reference.source.workflowId,
        runId: reference.source.runId,
        outputId: reference.source.outputId,
        artifactId: reference.source.artifactId,
        contentHash: reference.contentHash,
      }
    }
    if (isWorkflowRunInputReference(reference)) {
      return {
        mediaType: reference.mediaType,
        ...workflowAudioReference.getWorkflowRunReferenceIdentity(reference),
        contentIdentity: reference.contentIdentity,
      }
    }
    return {
      mediaType:
        (
          reference as WorkflowAssetInputReferenceSnapshot & {
            mediaType?: 'Image' | 'Video' | 'Audio'
          }
        ).mediaType ?? 'Image',
      assetId: reference.assetId,
      contentIdentity: reference.contentIdentity,
    }
  })
  const includesNonImageReference = normalizedReferences.some((reference) => reference.mediaType !== 'Image')
  const semanticInput = {
    ...parseVideoOperationParameters(snapshot as unknown as Record<string, unknown>),
    prompt: normalizePromptForFingerprint(snapshot.prompt),
    provider: snapshot.provider,
    model: snapshot.model,
    ...(snapshot.generationMode ? { generationMode: snapshot.generationMode } : {}),
    ...(snapshot.modelConfigId ? { modelConfigId: snapshot.modelConfigId } : {}),
    ...(snapshot.routingSnapshot ? { routingSnapshot: snapshot.routingSnapshot } : {}),
    resolution: snapshot.resolution,
    ratio: snapshot.ratio,
    duration: snapshot.duration,
    generateAudio: snapshot.generateAudio,
    enableWebSearch: snapshot.enableWebSearch,
    watermark: snapshot.watermark,
    returnLastFrame: snapshot.returnLastFrame,
    references: normalizedReferences.map((reference) =>
      includesNonImageReference
        ? reference
        : 'assetId' in reference
          ? {
              assetId: reference.assetId,
              contentIdentity: reference.contentIdentity,
            }
          : reference,
    ),
    ...(snapshot.tokenEstimateSnapshot ? { tokenEstimateSnapshot: snapshot.tokenEstimateSnapshot } : {}),
    ...(snapshot.generationMode && ['first_frame', 'last_frame', 'first_last_frame'].includes(snapshot.generationMode)
      ? { frameRoles: snapshot.references.map(reference => 'role' in reference ? reference.role : undefined) } : {}),
  }

  return `workflow-input-v1-${fnv1a(JSON.stringify(semanticInput))}`
}
