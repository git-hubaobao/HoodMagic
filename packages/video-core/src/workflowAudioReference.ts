import type {
  WorkflowAudioGenerationNode,
  WorkflowAudioResultNode,
  WorkflowRunInputReferenceSnapshot,
} from './shared/types/workflow'
import {
  type ResolvedWorkflowGeneratedAudioReference,
  resolveCompiledWorkflowGeneratedAudioReference,
  WorkflowGeneratedReferenceError,
} from './workflowGeneratedReference'
import { WorkflowAssetMentionError } from './workflowMention'

type WorkflowAudioRunInputReferenceSnapshot = Extract<WorkflowRunInputReferenceSnapshot, { mediaType: 'Audio' }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasExactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
}

const isNonBlankString = (value: unknown, maxLength = Number.MAX_SAFE_INTEGER): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength

export const sanitizeWorkflowAudioRunInputReference = (
  value: unknown,
): WorkflowAudioRunInputReferenceSnapshot | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['nodeId', 'source', 'contentIdentity', 'resolvedUrl', 'order', 'mediaType', 'role']) ||
    !isNonBlankString(value.nodeId, 256) ||
    !isRecord(value.source) ||
    !hasExactKeys(value.source, ['kind', 'workflowId', 'runId', 'ownerNodeId', 'artifactId']) ||
    value.source.kind !== 'node_run' ||
    !isNonBlankString(value.source.workflowId, 256) ||
    !isNonBlankString(value.source.runId, 256) ||
    !isNonBlankString(value.source.ownerNodeId, 256) ||
    !isNonBlankString(value.source.artifactId, 256) ||
    !isNonBlankString(value.contentIdentity) ||
    !isNonBlankString(value.resolvedUrl) ||
    !Number.isSafeInteger(value.order) ||
    (value.order as number) < 0 ||
    value.mediaType !== 'Audio' ||
    value.role !== 'reference_audio'
  ) {
    return undefined
  }
  return {
    nodeId: value.nodeId,
    source: {
      kind: 'node_run',
      workflowId: value.source.workflowId,
      runId: value.source.runId,
      ownerNodeId: value.source.ownerNodeId,
      artifactId: value.source.artifactId,
    },
    contentIdentity: value.contentIdentity,
    resolvedUrl: value.resolvedUrl,
    order: value.order as number,
    mediaType: 'Audio',
    role: 'reference_audio',
  }
}

export const getWorkflowRunReferenceIdentity = (
  reference: WorkflowRunInputReferenceSnapshot,
): Readonly<Record<string, string>> => ({
  sourceKind: reference.source.kind,
  workflowId: reference.source.workflowId,
  runId: reference.source.runId,
  ...(reference.mediaType === 'Audio'
    ? { ownerNodeId: reference.source.ownerNodeId, artifactId: reference.source.artifactId }
    : {}),
})

type CompiledWorkflowAudioReferenceBase = Readonly<{
  nodeId: string
  contentIdentity: string
  resolvedUrl: string
  order: number
  mediaType: 'Audio'
  role: 'reference_audio'
}>

export type CompiledWorkflowAudioReference =
  | (CompiledWorkflowAudioReferenceBase &
      Readonly<{
        assetId: string
        source?: never
      }>)
  | (CompiledWorkflowAudioReferenceBase &
      Readonly<{
        assetId?: never
        source: Readonly<{
          kind: 'node_run'
          workflowId: string
          runId: string
          ownerNodeId: string
          artifactId: string
        }>
      }>)

export const compileWorkflowAudioReference = (
  input: Readonly<{
    sourceNode: WorkflowAudioGenerationNode | WorkflowAudioResultNode
    workflowId: string
    edgeId: string
    order: number
    generatedReferences?: ReadonlyMap<string, ResolvedWorkflowGeneratedAudioReference>
  }>,
): CompiledWorkflowAudioReference => {
  const generated = resolveCompiledWorkflowGeneratedAudioReference({
    sourceNode: input.sourceNode,
    workflowId: input.workflowId,
    edgeId: input.edgeId,
    ...(input.generatedReferences ? { references: input.generatedReferences } : {}),
  })
  if (generated) {
    return {
      nodeId: input.sourceNode.id,
      source: {
        kind: 'node_run',
        workflowId: generated.workflowId,
        runId: generated.runId,
        ownerNodeId:
          input.sourceNode.type === 'audio_result' ? input.sourceNode.data.binding.sourceNodeId : input.sourceNode.id,
        artifactId: generated.artifactId,
      },
      contentIdentity: generated.contentIdentity,
      resolvedUrl: generated.resolvedUrl,
      order: input.order,
      mediaType: 'Audio',
      role: 'reference_audio',
    }
  }
  if (input.sourceNode.type !== 'audio_generation') {
    throw new WorkflowGeneratedReferenceError('upstream_run_required')
  }
  if (!input.sourceNode.data.outputAssetId || !input.sourceNode.data.outputUrl) {
    throw new WorkflowAssetMentionError('inactive_asset_reference', input.sourceNode.id)
  }
  return {
    nodeId: input.sourceNode.id,
    assetId: input.sourceNode.data.outputAssetId,
    contentIdentity: input.sourceNode.data.outputUrl,
    resolvedUrl: input.sourceNode.data.outputUrl,
    order: input.order,
    mediaType: 'Audio',
    role: 'reference_audio',
  }
}
