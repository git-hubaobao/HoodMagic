import type {
  WorkflowImageInputReferenceSnapshot,
  WorkflowImageInputSnapshot,
  WorkflowImageNodeRun,
  WorkflowImageRunWarning,
  WorkflowNodeRunStatus,
} from './shared/types/workflow'
import { MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES } from './workflowDocument'
import { canonicalizeWorkflowImageDiagnostic } from './workflowImageDiagnostic'
import { workflowLimits } from './workflowPolicy'
import { workflowNodeRunStatuses } from './workflowRunStatus'
import {
  hasExactKeys,
  hasOwn,
  isNonBlankString,
  isRecord,
  isSafeImageStableValue,
  isSafeIntegerAtLeast,
  sanitizeImageArtifactSnapshot,
  sanitizeLegacyImageArtifactSnapshot,
  sanitizeImageArtifactSource,
} from './workflowSanitizerPrimitives'

const sanitizeImageInputReference = (value: unknown): WorkflowImageInputReferenceSnapshot | undefined => {
  if (!isRecord(value) || !isRecord(value.source)) {
    return undefined
  }
  if (value.source.kind === 'asset') {
    if (
      !hasExactKeys(value, ['nodeId', 'source', 'contentIdentity', 'order']) ||
      !hasExactKeys(value.source, ['kind', 'assetId']) ||
      !isSafeImageStableValue(value.nodeId, 256) ||
      !isSafeImageStableValue(value.source.assetId, 256) ||
      !isSafeImageStableValue(value.contentIdentity) ||
      !isSafeIntegerAtLeast(value.order, 0)
    ) {
      return undefined
    }
    return {
      nodeId: value.nodeId,
      source: { kind: 'asset', assetId: value.source.assetId },
      contentIdentity: value.contentIdentity,
      order: value.order,
    }
  }
  if (
    !hasExactKeys(value, ['nodeId', 'source', 'contentHash', 'order']) ||
    !isSafeImageStableValue(value.nodeId, 256) ||
    !isSafeImageStableValue(value.contentHash) ||
    !isSafeIntegerAtLeast(value.order, 0)
  ) {
    return undefined
  }
  const source = sanitizeImageArtifactSource(value.source)
  return source ? { nodeId: value.nodeId, source, contentHash: value.contentHash, order: value.order } : undefined
}

const sanitizeImageInputSnapshot = (value: unknown): WorkflowImageInputSnapshot | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      'promptNodeId',
      'prompt',
      'references',
      'providerProfileId',
      'modelConfigId',
      'size',
      'quality',
      'outputFormat',
      'count',
    ]) ||
    !isSafeImageStableValue(value.promptNodeId, 256) ||
    typeof value.prompt !== 'string' ||
    value.prompt.length > workflowLimits.maxPromptLength ||
    !Array.isArray(value.references) ||
    !isSafeImageStableValue(value.providerProfileId, 256) ||
    !isSafeImageStableValue(value.modelConfigId, 256) ||
    !isNonBlankString(value.size, 256) ||
    !['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value.quality as string) ||
    !['png', 'jpeg', 'webp'].includes(value.outputFormat as string) ||
    !isSafeIntegerAtLeast(value.count, 1) ||
    value.count > MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES
  ) {
    return undefined
  }
  const references: WorkflowImageInputReferenceSnapshot[] = []
  for (const candidate of value.references) {
    const reference = sanitizeImageInputReference(candidate)
    if (!reference) {
      return undefined
    }
    references.push(reference)
  }
  if (references.some((reference, index) => reference.order !== index)) {
    return undefined
  }
  return {
    promptNodeId: value.promptNodeId,
    prompt: value.prompt,
    references,
    providerProfileId: value.providerProfileId,
    modelConfigId: value.modelConfigId,
    size: value.size,
    quality: value.quality as WorkflowImageInputSnapshot['quality'],
    outputFormat: value.outputFormat as WorkflowImageInputSnapshot['outputFormat'],
    count: value.count,
  }
}

const sanitizeImageNodeRun = (value: Record<string, unknown>): WorkflowImageNodeRun | undefined => {
  if (
    !hasExactKeys(
      value,
      [
        'mediaKind',
        'id',
        'commandId',
        'workflowId',
        'nodeId',
        'status',
        'inputSnapshot',
        'inputFingerprint',
        'createdAt',
        'updatedAt',
      ],
      ['taskId', 'output', 'error', 'completedAt', 'submissionSequence'],
    ) ||
    value.mediaKind !== 'image' ||
    !isSafeImageStableValue(value.id, 256) ||
    !isSafeImageStableValue(value.commandId, 256) ||
    !isSafeImageStableValue(value.workflowId, 256) ||
    !isSafeImageStableValue(value.nodeId, 256) ||
    !workflowNodeRunStatuses.has(value.status as WorkflowNodeRunStatus) ||
    (hasOwn(value, 'submissionSequence') && !isSafeIntegerAtLeast(value.submissionSequence, 0)) ||
    !isSafeImageStableValue(value.inputFingerprint) ||
    !isNonBlankString(value.createdAt, 128) ||
    !isNonBlankString(value.updatedAt, 128) ||
    (hasOwn(value, 'completedAt') && !isNonBlankString(value.completedAt, 128)) ||
    (hasOwn(value, 'taskId') && !isSafeImageStableValue(value.taskId, 256))
  ) {
    return undefined
  }
  const inputSnapshot = sanitizeImageInputSnapshot(value.inputSnapshot)
  if (!inputSnapshot) {
    return undefined
  }

  let error: WorkflowImageNodeRun['error']
  if (hasOwn(value, 'error')) {
    const sanitizedError = canonicalizeWorkflowImageDiagnostic(value.error, 'error')
    if (!sanitizedError) {
      return undefined
    }
    error = sanitizedError
  }

  const base = {
    mediaKind: 'image' as const,
    id: value.id,
    commandId: value.commandId,
    workflowId: value.workflowId,
    nodeId: value.nodeId,
    status: value.status as WorkflowNodeRunStatus,
    ...(hasOwn(value, 'submissionSequence') ? { submissionSequence: value.submissionSequence as number } : {}),
    inputSnapshot,
    inputFingerprint: value.inputFingerprint,
    ...(error !== undefined ? { error } : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(hasOwn(value, 'completedAt') ? { completedAt: value.completedAt as string } : {}),
  }

  if (!hasOwn(value, 'output')) {
    return {
      ...base,
      ...(hasOwn(value, 'taskId') ? { taskId: value.taskId as string } : {}),
    }
  }
  if (!isSafeImageStableValue(value.taskId, 256) || !isRecord(value.output)) {
    return undefined
  }
  const output = value.output
  if (
    !hasExactKeys(output, ['artifacts', 'createdAt'], ['outputCount', 'failedOutputCount', 'warnings']) ||
    !Array.isArray(output.artifacts) ||
    !isNonBlankString(output.createdAt, 128) ||
    (hasOwn(output, 'outputCount') && !isSafeIntegerAtLeast(output.outputCount, 0)) ||
    (hasOwn(output, 'failedOutputCount') && !isSafeIntegerAtLeast(output.failedOutputCount, 0)) ||
    (hasOwn(output, 'warnings') && !Array.isArray(output.warnings))
  ) {
    return undefined
  }
  const artifacts: Array<NonNullable<WorkflowImageNodeRun['output']>['artifacts'][number]> = []
  const outputIds = new Set<string>()
  const artifactIds = new Set<string>()
  for (const candidate of output.artifacts) {
    if (
      !isRecord(candidate) ||
      !hasExactKeys(candidate, ['source', 'outputIndex', 'snapshot'], ['contentHash']) ||
      !isSafeIntegerAtLeast(candidate.outputIndex, 0) ||
      (hasOwn(candidate, 'contentHash') && !isSafeImageStableValue(candidate.contentHash))
    ) {
      return undefined
    }
    const source = sanitizeImageArtifactSource(candidate.source)
    const snapshot =
      sanitizeImageArtifactSnapshot(candidate.snapshot) ?? sanitizeLegacyImageArtifactSnapshot(candidate.snapshot)
    const snapshotWithLegacyFields = snapshot as { contentHash?: string }
    const hasSnapshotHash = snapshot ? hasOwn(snapshotWithLegacyFields, 'contentHash') : false
    const hasOutputHash = hasOwn(candidate, 'contentHash')
    if (
      source?.kind !== 'image_node_run' ||
      !snapshot ||
      source.workflowId !== value.workflowId ||
      source.runId !== value.id ||
      source.outputId !== snapshot.outputId ||
      source.artifactId !== snapshot.id ||
      candidate.outputIndex !== snapshot.outputIndex ||
      hasOutputHash !== hasSnapshotHash ||
      (hasOutputHash && candidate.contentHash !== snapshotWithLegacyFields.contentHash) ||
      snapshot.taskId !== value.taskId ||
      outputIds.has(source.outputId) ||
      artifactIds.has(source.artifactId)
    ) {
      return undefined
    }
    outputIds.add(source.outputId)
    artifactIds.add(source.artifactId)
    artifacts.push({
      source,
      outputIndex: candidate.outputIndex,
      ...(hasOutputHash ? { contentHash: candidate.contentHash as string } : {}),
      snapshot,
    })
  }
  for (let index = 1; index < artifacts.length; index += 1) {
    const previous = artifacts[index - 1]
    const current = artifacts[index]
    if (!previous || !current || current.outputIndex <= previous.outputIndex) return undefined
  }
  if (hasOwn(output, 'outputCount') && output.outputCount !== artifacts.length) {
    return undefined
  }
  let warnings: WorkflowImageRunWarning[] | undefined
  if (hasOwn(output, 'warnings')) {
    warnings = []
    for (const candidate of output.warnings as unknown[]) {
      const warning = canonicalizeWorkflowImageDiagnostic(candidate, 'warning')
      if (!warning) {
        return undefined
      }
      warnings.push(warning)
    }
  }
  return {
    ...base,
    taskId: value.taskId,
    output: {
      artifacts,
      ...(hasOwn(output, 'outputCount') ? { outputCount: output.outputCount as number } : {}),
      ...(hasOwn(output, 'failedOutputCount') ? { failedOutputCount: output.failedOutputCount as number } : {}),
      ...(warnings !== undefined ? { warnings } : {}),
      createdAt: output.createdAt,
    },
  }
}

export type WorkflowImageRunSanitization =
  | { run: WorkflowImageNodeRun }
  | {
      code: 'invalid_image_run'
      message: 'Workflow image run is invalid.'
    }

export const classifyWorkflowImageNodeRun = (value: Record<string, unknown>): WorkflowImageRunSanitization => {
  const run = sanitizeImageNodeRun(value)
  return run ? { run } : { code: 'invalid_image_run', message: 'Workflow image run is invalid.' }
}
