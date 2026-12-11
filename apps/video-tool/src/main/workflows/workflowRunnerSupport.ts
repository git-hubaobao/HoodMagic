import { createHash } from 'node:crypto'

import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type { ImageArtifact } from '@hoodmagic/image-core'
import {
  type ResolvedWorkflowGeneratedAudioReference,
  type VideoGenerationRequest,
  type VideoProviderConfig,
  type VideoTask,
  type VideoTaskError,
  type WorkflowAudioGenerationNode,
  type WorkflowAudioResultNode,
  type WorkflowDocument,
  type WorkflowEdgeBinding,
  WorkflowGeneratedReferenceError,
  type WorkflowImageArtifactSource,
  type WorkflowImageInputSnapshot,
  type WorkflowNodeRun,
  type WorkflowNodeRunStatus,
  type WorkflowRunInputReferenceSnapshot,
  type WorkflowRunOutput,
} from '@hoodmagic/video-core'
import { toControlledImageArtifactUrl } from '../images/registerImageArtifactProtocol'
import { redactSensitiveValue } from '../observability/ObservabilityRedaction'
import type { ResolvedVideoGenerationConfig } from '../videoTaskCoordinator'

export const isControlledImageArtifactUrl = (assetId: string, assetUrl: string): boolean =>
  assetUrl === toControlledImageArtifactUrl(assetId)

export const createWorkflowImageReconciliationDiagnostic = (taskId: string) =>
  Object.freeze({
    code: 'workflow_image_reconciliation_failed',
    severity: 'error',
    message: 'The image task could not update its workflow run.',
    action: 'Retry the workflow image run. If this repeats, restart the app and report the reference.',
    reference: createHash('sha256').update(taskId).digest('hex').slice(0, 16),
  })

export const createWorkflowVideoReconciliationDiagnostic = (error: unknown): unknown => redactSensitiveValue(error)

export type CommandDelivery = {
  signature: string
  result: Promise<WorkflowNodeRun>
}

export type RunBinding = {
  workflowId: string
  runId: string
}

export type ResolvedWorkflowInput = {
  inputSnapshot: import('@hoodmagic/video-core').WorkflowInputSnapshot
  inputFingerprint: string
  request: VideoGenerationRequest
}

export type ResolvedImageReference =
  | Readonly<{
      kind: 'artifact'
      nodeId: string
      source: WorkflowImageArtifactSource
      artifact: ImageArtifact
      order: number
    }>
  | Readonly<{
      kind: 'asset'
      nodeId: string
      assetId: string
      name: string
      url: string
      contentIdentity: string
      order: number
    }>

export type ResolvedImageWorkflowInput = Readonly<{
  inputSnapshot: WorkflowImageInputSnapshot
  inputFingerprint: string
  references: readonly ResolvedImageReference[]
}>

export type GenerationAudioQueries = Readonly<{
  getRun(runId: string): Promise<GenerationRun | undefined>
  getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  getSelection(workflowId: string, nodeId: string): Promise<GenerationSelection | undefined>
}>

export type GenerationArtifactTransportSource = Readonly<{
  workflowId: string
  runId: string
  nodeId: string
  artifactId: string
  mediaKind: 'image' | 'video' | 'audio'
  contentIdentity: string
}>

export type GenerationArtifactTransportTarget = 'provider_asset' | 'public_url'

export type GenerationArtifactTransportPort = Readonly<{
  resolveLegacyVideoSource(
    request: Readonly<{
      workflowId: string
      runId: string
      nodeId: string
    }>,
  ): Promise<GenerationArtifactTransportSource>
  promote(
    request: Readonly<{
      source: GenerationArtifactTransportSource
      target: GenerationArtifactTransportTarget
      name: string
    }>,
  ): Promise<string>
}>

export const getWorkflowGeneratedReferenceKey = (reference: WorkflowRunInputReferenceSnapshot): string => {
  if (reference.mediaType === 'Audio') {
    const artifactId = reference.source.artifactId
    if (!artifactId?.trim()) throw new Error('Workflow generated audio reference is missing its artifact identity.')
    return `${reference.source.workflowId}\u0000${reference.source.runId}\u0000${artifactId}`
  }
  return `${reference.source.workflowId}\u0000${reference.source.runId}`
}

export const resolveGeneratedAudioTransportEntry = async (
  queries: GenerationAudioQueries | undefined,
  reference: WorkflowRunInputReferenceSnapshot,
  transport: GenerationArtifactTransportPort | undefined,
  target: GenerationArtifactTransportTarget,
): Promise<readonly [string, string]> => {
  if (reference.mediaType !== 'Audio') {
    throw new Error('Workflow generated audio resolver received a non-audio reference.')
  }
  if (!queries) throw new Error('Workflow generated audio queries are unavailable.')
  const ownerNodeId = reference.source.ownerNodeId
  const artifactId = reference.source.artifactId
  if (!ownerNodeId?.trim() || !artifactId?.trim())
    throw new Error(`Workflow generated audio run ${reference.source.runId} is missing its exact identity.`)
  const run = await queries.getRun(reference.source.runId)
  if (
    !run ||
    run.id !== reference.source.runId ||
    run.workflowId !== reference.source.workflowId ||
    run.nodeId !== ownerNodeId ||
    run.mediaKind !== 'audio' ||
    run.status !== 'succeeded' ||
    !run.artifactIds.includes(artifactId)
  ) {
    throw new Error(`Workflow generated audio run ${reference.source.runId} could not be resolved by exact identity.`)
  }
  const artifact = (await queries.getArtifacts(run.id)).find(
    (candidate) =>
      candidate.id === artifactId &&
      candidate.runId === run.id &&
      candidate.workflowId === run.workflowId &&
      candidate.nodeId === run.nodeId &&
      candidate.mediaKind === 'audio',
  )
  if (
    !artifact ||
    artifact.availability !== 'available' ||
    artifact.locator.kind !== 'controlled_local' ||
    artifact.contentIdentity !== reference.contentIdentity ||
    !artifact.locator.url.trim()
  ) {
    throw new Error(`Workflow generated audio artifact ${artifactId} could not be resolved by exact identity.`)
  }
  if (!transport) throw new Error('Workflow generated artifact transport is unavailable.')
  const resolvedUrl = await transport.promote({
    source: {
      workflowId: artifact.workflowId,
      runId: artifact.runId,
      nodeId: artifact.nodeId,
      artifactId: artifact.id,
      mediaKind: 'audio',
      contentIdentity: artifact.contentIdentity,
    },
    target,
    name: `Generated audio ${artifact.id}`.slice(0, 255),
  })
  return [getWorkflowGeneratedReferenceKey(reference), resolvedUrl] as const
}

export const resolveGeneratedVideoTransportEntry = async (
  run: WorkflowNodeRun,
  reference: WorkflowRunInputReferenceSnapshot,
  transport: GenerationArtifactTransportPort | undefined,
  target: GenerationArtifactTransportTarget,
  markMissing: () => Promise<unknown>,
): Promise<readonly [string, string]> => {
  if (
    reference.mediaType !== 'Video' ||
    run.mediaKind === 'image' ||
    run.id !== reference.source.runId ||
    run.workflowId !== reference.source.workflowId ||
    run.nodeId !== reference.nodeId
  )
    throw new Error(`Workflow generated run ${reference.source.runId} could not be resolved by exact identity.`)
  if (reference.contentIdentity !== `workflow-run:${reference.source.workflowId}:${reference.source.runId}`)
    throw new Error(`Workflow generated run ${reference.source.runId} has an invalid content identity.`)
  if (run.status !== 'succeeded') throw new Error(`Workflow generated run ${reference.source.runId} is not succeeded.`)
  if (run.output?.availability !== 'available') {
    await markMissing()
    throw new Error(`Workflow generated run ${reference.source.runId} output is unavailable.`)
  }
  if (!transport) {
    const legacyUrl = run.output.videoUrl?.trim()
    try {
      if (legacyUrl && new URL(legacyUrl).protocol === 'https:')
        return [getWorkflowGeneratedReferenceKey(reference), legacyUrl] as const
    } catch {
      // The stable legacy URL compatibility path is validated below.
    }
    await markMissing()
    throw new Error('Workflow generated artifact transport is unavailable.')
  }
  const source = await transport.resolveLegacyVideoSource({
    workflowId: reference.source.workflowId,
    runId: reference.source.runId,
    nodeId: reference.nodeId,
  })
  if (
    source.workflowId !== reference.source.workflowId ||
    source.runId !== reference.source.runId ||
    source.nodeId !== reference.nodeId ||
    source.mediaKind !== 'video'
  )
    throw new Error(`Workflow generated run ${reference.source.runId} could not be resolved by exact identity.`)
  const resolvedUrl = await transport.promote({
    source,
    target,
    name: `Generated video ${source.artifactId}`.slice(0, 255),
  })
  return [getWorkflowGeneratedReferenceKey(reference), resolvedUrl] as const
}

export const resolveV2WorkflowAudioReference = async (
  queries: GenerationAudioQueries,
  workflowId: string,
  sourceNode: WorkflowAudioGenerationNode | WorkflowAudioResultNode,
  edgeBinding?: WorkflowEdgeBinding,
): Promise<ResolvedWorkflowGeneratedAudioReference | undefined> => {
  const sourceBinding =
    sourceNode.type === 'audio_result'
      ? sourceNode.data.binding
      : edgeBinding?.mode === 'pinned'
        ? edgeBinding
        : await queries.getSelection(workflowId, sourceNode.id)
  if (!sourceBinding && sourceNode.type === 'audio_generation') return undefined
  const runId = sourceBinding?.runId
  const artifactId = sourceBinding?.artifactId
  if (
    !sourceBinding ||
    typeof runId !== 'string' ||
    runId.trim().length === 0 ||
    typeof artifactId !== 'string' ||
    artifactId.trim().length === 0 ||
    ('sourceNodeId' in sourceBinding &&
      sourceBinding.sourceNodeId !==
        (sourceNode.type === 'audio_result' ? sourceNode.data.binding.sourceNodeId : sourceNode.id))
  ) {
    throw new WorkflowGeneratedReferenceError('upstream_run_required')
  }
  if (
    sourceNode.type === 'audio_result' &&
    edgeBinding?.mode === 'pinned' &&
    (edgeBinding.runId !== sourceNode.data.binding.runId ||
      edgeBinding.artifactId !== sourceNode.data.binding.artifactId)
  ) {
    throw new WorkflowGeneratedReferenceError('upstream_run_required')
  }
  const run = await queries.getRun(runId)
  const generatorNodeId = sourceNode.type === 'audio_result' ? sourceNode.data.binding.sourceNodeId : sourceNode.id
  if (
    !run ||
    run.status !== 'succeeded' ||
    run.mediaKind !== 'audio' ||
    run.workflowId !== workflowId ||
    run.nodeId !== generatorNodeId ||
    !run.artifactIds.includes(artifactId)
  ) {
    throw new WorkflowGeneratedReferenceError(
      run && run.status !== 'succeeded' ? 'upstream_run_not_succeeded' : 'upstream_run_required',
    )
  }
  const artifact = (await queries.getArtifacts(run.id)).find(
    (candidate) =>
      candidate.id === artifactId &&
      candidate.runId === run.id &&
      candidate.workflowId === workflowId &&
      candidate.nodeId === generatorNodeId &&
      candidate.mediaKind === 'audio',
  )
  if (
    !artifact ||
    artifact.availability !== 'available' ||
    artifact.locator.kind !== 'controlled_local' ||
    !artifact.contentIdentity.trim()
  ) {
    throw new WorkflowGeneratedReferenceError('upstream_output_unavailable')
  }
  return Object.freeze({
    sourceNodeId: sourceNode.id,
    workflowId,
    runId: run.id,
    artifactId: artifact.id,
    contentIdentity: artifact.contentIdentity,
    resolvedUrl: artifact.locator.url,
  })
}

export class BoundUnavailableWorkflowReferenceError extends WorkflowGeneratedReferenceError {
  constructor(
    code: WorkflowGeneratedReferenceError['code'],
    readonly sourceNodeId: string,
    readonly artifactId: string,
  ) {
    super(code)
    this.name = 'WorkflowGeneratedReferenceError'
  }
}

import { executableWorkflowEdgeBinding } from './executableWorkflowEdgeBinding'

export const resolveV2WorkflowAudioReferences = async (
  queries: GenerationAudioQueries | undefined,
  workflow: WorkflowDocument,
  targetNodeId: string,
): Promise<ReadonlyMap<string, ResolvedWorkflowGeneratedAudioReference>> =>
  new Map(
    (
      await Promise.all(
        workflow.edges
          .filter(
            (edge) =>
              edge.targetNodeId === targetNodeId &&
              edge.targetHandle === 'referenceAudios' &&
              edge.sourceHandle === 'audio',
          )
          .map(async (edge) => {
            const sourceNode = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
            if (sourceNode?.type !== 'audio_generation' && sourceNode?.type !== 'audio_result') return undefined
            if (!queries) {
              if (sourceNode.type === 'audio_result') {
                throw new WorkflowGeneratedReferenceError('upstream_run_required')
              }
              return undefined
            }
            try {
              const resolved = await resolveV2WorkflowAudioReference(queries, workflow.id, sourceNode, executableWorkflowEdgeBinding(edge))
              return resolved ? ([edge.id, resolved] as const) : undefined
            } catch (error) {
              const artifactId =
                edge.binding?.mode === 'pinned'
                  ? edge.binding.artifactId
                  : sourceNode.type === 'audio_result'
                    ? sourceNode.data.binding.artifactId
                    : (await queries.getSelection(workflow.id, sourceNode.id))?.artifactId
              if (error instanceof WorkflowGeneratedReferenceError && artifactId) {
                throw new BoundUnavailableWorkflowReferenceError(error.code, edge.sourceNodeId, artifactId)
              }
              throw error
            }
          }),
      )
    ).filter((entry) => entry !== undefined),
  )

const terminalRunStatuses = new Set<WorkflowNodeRunStatus>([
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'interrupted',
])

export const isTerminalRun = (run: WorkflowNodeRun): boolean => terminalRunStatuses.has(run.status)

export const nextSubmissionSequence = (runs: readonly WorkflowNodeRun[]): number =>
  Math.max(runs.length, ...runs.map((run) => (run.submissionSequence ?? -1) + 1))

export const getProviderProfileFingerprintFromConfig = (profile: VideoProviderConfig): string => {
  const digest = createHash('sha256').update(JSON.stringify(profile)).digest('hex')
  return `workflow-provider-v1-${digest}`
}

export const getCatalogProviderProfileFingerprint = (
  modelConfigId: string,
  resolved: Pick<ResolvedVideoGenerationConfig, 'providerProfileId' | 'providerBaseUrl' | 'protocol' | 'upstreamModel'>,
): string => {
  const digest = createHash('sha256')
    .update(
      JSON.stringify({
        providerProfileId: resolved.providerProfileId,
        providerBaseUrl: resolved.providerBaseUrl,
        protocol: resolved.protocol,
        upstreamModel: resolved.upstreamModel,
        modelConfigId,
      }),
    )
    .digest('hex')
  return `workflow-catalog-provider-v1-${digest}`
}

type RunNodeCommandSignatureInput = Readonly<{
  workflowId: string
  nodeId: string
  expectedRevision: number
}>

export const runNodeCommandSignature = (request: RunNodeCommandSignatureInput): string =>
  JSON.stringify({
    kind: 'run_node',
    workflowId: request.workflowId,
    nodeId: request.nodeId,
    expectedRevision: request.expectedRevision,
  })

type RetryRunCommandSignatureInput = Readonly<{
  workflowId: string
  runId: string
  expectedRevision: number
}>

export const retryRunCommandSignature = (request: RetryRunCommandSignatureInput): string =>
  JSON.stringify({
    kind: 'retry_run',
    workflowId: request.workflowId,
    runId: request.runId,
    expectedRevision: request.expectedRevision,
  })

export const toTaskError = (error: unknown): VideoTaskError => {
  if (error instanceof Error) {
    return { message: error.message, type: error.name }
  }
  return { message: typeof error === 'string' ? error : 'Workflow task submission failed.' }
}

export const getTaskOutput = (task: VideoTask): WorkflowRunOutput | undefined => {
  if (task.status !== 'succeeded' && !task.videoUrl && !task.localFilePath && !task.localFileUrl) {
    return undefined
  }

  const hasAvailableMedia = Boolean(task.videoUrl || task.localFilePath || task.localFileUrl)
  return {
    availability:
      task.status === 'expired' && !task.localFilePath && !task.localFileUrl
        ? 'remote_expired'
        : hasAvailableMedia
          ? 'available'
          : 'missing',
    ...(task.videoUrl ? { videoUrl: task.videoUrl } : {}),
    ...(task.localFilePath ? { localFilePath: task.localFilePath } : {}),
    ...(task.localFileUrl ? { localFileUrl: task.localFileUrl } : {}),
    ...(task.lastFrameUrl ? { lastFrameUrl: task.lastFrameUrl } : {}),
    ...(task.usage ? { usage: structuredClone(task.usage) } : {}),
    createdAt: task.completedAt ?? task.updatedAt,
  }
}
