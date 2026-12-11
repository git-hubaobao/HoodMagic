import type { GenerationArtifact } from '../artifact'
import { canonicalJson, immutableJsonSnapshot } from '../json'
import type { GenerationRun } from '../run'
import {
  finiteNonNegativeInteger,
  isRecord,
  type LegacyProjectionDiagnostic,
  legacyLocator,
  legacySnapshot,
  mapLegacyRunStatus,
  nonBlankString,
  safeLegacyError,
} from './legacyShared'

export type LegacyImageRun = Readonly<{
  id: string
  commandId?: string
  workflowId: string
  nodeId: string
  status: string
  inputSnapshot?: unknown
  taskId?: string
  output?: unknown
  error?: unknown
  createdAt: string
  updatedAt: string
  completedAt?: string
}>

export type LegacyImageRunProjection = Readonly<{
  run: GenerationRun
  artifacts: readonly GenerationArtifact[]
  diagnostics: readonly LegacyProjectionDiagnostic[]
}>

const imageInputFields = [
  'promptNodeId',
  'prompt',
  'references',
  'providerProfileId',
  'modelConfigId',
  'size',
  'quality',
  'outputFormat',
  'count',
] as const

const projectArtifacts = (legacy: LegacyImageRun): readonly GenerationArtifact[] => {
  if (!isRecord(legacy.output) || !Array.isArray(legacy.output.artifacts)) return []
  const artifacts: GenerationArtifact[] = []
  for (const item of legacy.output.artifacts) {
    if (!isRecord(item) || !isRecord(item.snapshot)) continue
    const id = nonBlankString(item.snapshot.id)
    const locator = legacyLocator(item.snapshot.fileUrl)
    const outputIndex =
      finiteNonNegativeInteger(item.outputIndex) ?? finiteNonNegativeInteger(item.snapshot.outputIndex)
    const contentIdentity =
      nonBlankString(item.snapshot.contentIdentity) ??
      nonBlankString(item.contentHash) ??
      nonBlankString(item.snapshot.contentHash)
    const rawContentHash = nonBlankString(item.contentHash) ?? nonBlankString(item.snapshot.contentHash)
    const contentHash =
      rawContentHash && /^[a-f0-9]{64}$/i.test(rawContentHash) ? rawContentHash.toLowerCase() : undefined
    if (!id || !locator || outputIndex === undefined || !contentIdentity) continue
    artifacts.push(
      Object.freeze({
        id,
        runId: legacy.id,
        workflowId: legacy.workflowId,
        nodeId: legacy.nodeId,
        mediaKind: 'image',
        role: 'image',
        outputIndex,
        isPrimary: outputIndex === 0,
        availability: 'available',
        locator,
        contentIdentity,
        metadata: Object.freeze({
          ...legacySnapshot(item.snapshot, ['mimeType', 'width', 'height', 'sizeBytes', 'createdAt']),
          legacyArtifactId: id,
          ...(contentHash ? { contentHash } : {}),
        }),
        createdAt: nonBlankString(item.snapshot.createdAt) ?? legacy.updatedAt,
        legacyProjection: true,
      }),
    )
  }
  return Object.freeze(artifacts)
}

/** @remove-after B13 legacy image runs have been migrated and verified. */
export const projectLegacyImageRun = (legacy: LegacyImageRun, submissionSequence: number): LegacyImageRunProjection => {
  const artifacts = projectArtifacts(legacy)
  const mappedStatus = mapLegacyRunStatus(legacy.status)
  const diagnostics: LegacyProjectionDiagnostic[] = []
  const status = mappedStatus === 'succeeded' && artifacts.length === 0 ? 'finalizing' : mappedStatus
  if (mappedStatus === 'succeeded' && status === 'finalizing') {
    diagnostics.push({
      code: 'legacy_success_missing_artifact',
      message: 'Legacy image run reported success without a recognizable artifact.',
      legacyRunId: legacy.id,
    })
  }
  const inputSnapshot = legacySnapshot(legacy.inputSnapshot, imageInputFields)
  const configurationSnapshot = legacySnapshot(legacy.inputSnapshot, [
    'providerProfileId',
    'modelConfigId',
    'size',
    'quality',
    'outputFormat',
    'count',
  ])
  const error = safeLegacyError(legacy.error)
  const run: GenerationRun = Object.freeze({
    id: legacy.id,
    commandId: nonBlankString(legacy.commandId) ?? `legacy-image-command:${legacy.id}`,
    commandFingerprint: canonicalJson(
      immutableJsonSnapshot({ kind: 'legacy_image_projection', legacyRunId: legacy.id }),
    ),
    workflowId: legacy.workflowId,
    nodeId: legacy.nodeId,
    mediaKind: 'image',
    status,
    revision: 0,
    submissionSequence,
    inputSnapshot,
    configurationSnapshot,
    submittedBy: 'recovery',
    expectedNodeRevision: 0,
    artifactIds: Object.freeze(artifacts.map((artifact) => artifact.id)),
    ...(error ? { error } : {}),
    legacySource: { kind: 'image' as const, legacyRunId: legacy.id },
    acceptedAt: legacy.createdAt,
    updatedAt: legacy.updatedAt,
    ...(status === 'succeeded' || status === 'failed' || status === 'cancelled' || status === 'interrupted'
      ? { completedAt: legacy.completedAt ?? legacy.updatedAt }
      : {}),
  })
  return Object.freeze({ run, artifacts, diagnostics: Object.freeze(diagnostics) })
}
