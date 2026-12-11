import type { GenerationArtifact } from '../artifact'
import type { ProviderBinding } from '../domainTypes'
import { canonicalJson, immutableJsonSnapshot } from '../json'
import type { GenerationRun } from '../run'
import {
  isRecord,
  type LegacyProjectionDiagnostic,
  legacyLocator,
  legacySnapshot,
  mapLegacyRunStatus,
  nonBlankString,
  safeLegacyError,
} from './legacyShared'

export type LegacyVideoRun = Readonly<{
  id: string
  commandId?: string
  workflowId: string
  nodeId: string
  status: string
  inputSnapshot?: unknown
  request?: unknown
  taskId?: string
  output?: unknown
  error?: unknown
  createdAt: string
  updatedAt: string
  completedAt?: string
}>

export type LegacyVideoRunProjection = Readonly<{
  run: GenerationRun
  artifacts: readonly GenerationArtifact[]
  diagnostics: readonly LegacyProjectionDiagnostic[]
}>

const videoRequestFields = [
  'prompt',
  'provider',
  'providerProfileId',
  'model',
  'ratio',
  'resolution',
  'duration',
  'generateAudio',
  'enableWebSearch',
  'watermark',
  'returnLastFrame',
  'content',
] as const

const projectVideoArtifact = (legacy: LegacyVideoRun): GenerationArtifact | undefined => {
  if (!isRecord(legacy.output)) return undefined
  const locator = legacyLocator(legacy.output.localFileUrl) ?? legacyLocator(legacy.output.videoUrl)
  if (!locator) return undefined
  const contentIdentity =
    nonBlankString(legacy.output.contentIdentity) ??
    (locator.kind === 'provider_asset' ? locator.assetId : locator.kind === 'inline_text' ? locator.text : locator.url)
  return Object.freeze({
    id: `legacy-video-artifact:${legacy.id}:0`,
    runId: legacy.id,
    workflowId: legacy.workflowId,
    nodeId: legacy.nodeId,
    mediaKind: 'video',
    role: 'video',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator,
    contentIdentity,
    metadata: legacySnapshot(legacy.output, ['mimeType', 'durationMs', 'width', 'height', 'sizeBytes']),
    createdAt: legacy.completedAt ?? legacy.updatedAt,
    legacyProjection: true,
  })
}

const projectProviderBinding = (legacy: LegacyVideoRun): ProviderBinding | undefined => {
  if (!isRecord(legacy.request)) return undefined
  const provider = nonBlankString(legacy.request.provider)
  const routingSnapshot =
    isRecord(legacy.inputSnapshot) && isRecord(legacy.inputSnapshot.routingSnapshot)
      ? legacy.inputSnapshot.routingSnapshot
      : undefined
  const accountScope =
    nonBlankString(legacy.request.providerProfileId) ?? nonBlankString(routingSnapshot?.providerProfileId)
  const providerTaskId = nonBlankString(legacy.taskId)
  if (!provider || !accountScope || !providerTaskId) return undefined
  return Object.freeze({ provider, accountScope, providerTaskId, boundAt: legacy.updatedAt })
}

/** @remove-after B13 legacy video runs have been migrated and verified. */
export const projectLegacyVideoRun = (legacy: LegacyVideoRun, submissionSequence: number): LegacyVideoRunProjection => {
  const artifact = projectVideoArtifact(legacy)
  const artifacts = Object.freeze(artifact ? [artifact] : [])
  const mappedStatus = mapLegacyRunStatus(legacy.status)
  const diagnostics: LegacyProjectionDiagnostic[] = []
  const status = mappedStatus === 'succeeded' && artifacts.length === 0 ? 'finalizing' : mappedStatus
  if (mappedStatus === 'succeeded' && status === 'finalizing') {
    diagnostics.push({
      code: 'legacy_success_missing_artifact',
      message: 'Legacy video run reported success without a recognizable output locator.',
      legacyRunId: legacy.id,
    })
  }
  const inputSnapshot = legacySnapshot(legacy.inputSnapshot, ['prompt', 'references', 'bindings'])
  const configurationSnapshot = legacySnapshot(legacy.request, videoRequestFields)
  const providerBinding = projectProviderBinding(legacy)
  const error = safeLegacyError(legacy.error)
  const run: GenerationRun = Object.freeze({
    id: legacy.id,
    commandId: nonBlankString(legacy.commandId) ?? `legacy-video-command:${legacy.id}`,
    commandFingerprint: canonicalJson(
      immutableJsonSnapshot({ kind: 'legacy_video_projection', legacyRunId: legacy.id }),
    ),
    workflowId: legacy.workflowId,
    nodeId: legacy.nodeId,
    mediaKind: 'video',
    status,
    revision: 0,
    submissionSequence,
    inputSnapshot,
    configurationSnapshot,
    submittedBy: 'recovery',
    expectedNodeRevision: 0,
    artifactIds: Object.freeze(artifacts.map((candidate) => candidate.id)),
    ...(providerBinding ? { providerBinding } : {}),
    ...(error ? { error } : {}),
    legacySource: { kind: 'video' as const, legacyRunId: legacy.id },
    acceptedAt: legacy.createdAt,
    updatedAt: legacy.updatedAt,
    ...(status === 'succeeded' || status === 'failed' || status === 'cancelled' || status === 'interrupted'
      ? { completedAt: legacy.completedAt ?? legacy.updatedAt }
      : {}),
  })
  return Object.freeze({ run, artifacts, diagnostics: Object.freeze(diagnostics) })
}
