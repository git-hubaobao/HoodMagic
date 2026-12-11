import { sanitizeGenerationTextDiagnostic, type GenerationArtifact, type GenerationRun } from '@hoodmagic/generation-core'
import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import type { VideoTask } from '@hoodmagic/video-core'
import {
  CANONICAL_TASK_PARAMETER_KEYS,
  type CanonicalTaskDetails,
  type CanonicalTaskOutput,
  type CanonicalTaskParameter,
} from '../../shared/usage/canonicalTaskDetails'
import type { CanonicalUsageRecord } from '../../shared/usage/canonicalUsageTypes'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
    ? value
    : undefined
const scalar = (value: unknown): string | number | boolean | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'boolean') return value
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 500 ||
    /(?:https?:|file:|data:|sha256:|bearer\s|api[_-]?key|authorization|[a-z]:[\\/]|\\\\)/iu.test(value) ||
    /^\s*[{[]/u.test(value)
  )
    return undefined
  return value
}
const authoredText = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value.slice(0, 20_000) : undefined
const code = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}$/u.test(value) ? value : undefined

export const projectTaskParameters = (input: unknown, configuration: unknown): CanonicalTaskParameter[] => {
  const i = object(input),
    c = object(configuration),
    mode = object(i.mode),
    creation = object(i.creation)
  const values: Record<string, unknown> = {
    ...c,
    ...object(c.executionScope),
    ...object(c.request),
    ...object(i.request),
    ...object(mode.input),
    ...i,
    ...creation,
    ...object(object(c.parameterState).values),
    ...object(object(i.parameterState).values),
    ...(typeof i.mode === 'object' && mode.type ? { mode: mode.type } : {}),
    ...(c.generationMode ? { mode: c.generationMode } : {}),
  }
  if (Array.isArray(i.references)) values.referenceCount = i.references.length
  values.mode ??= creation.intent
  values.voiceId ??= values.voice ?? values.voice_id ?? values.speakerId
  values.sampleRate ??= values.sample_rate
  const range = object(c.editRange ?? object(i.request).editRange ?? i.editRange)
  if (range.startSeconds !== undefined) values.editStartSeconds = range.startSeconds
  if (range.endSeconds !== undefined) values.editEndSeconds = range.endSeconds
  return CANONICAL_TASK_PARAMETER_KEYS.flatMap((key) => {
    const value = scalar(values[key])
    return value === undefined ? [] : [{ key, value }]
  })
}

export const projectTaskOutputFacts = (metadata: unknown): Omit<CanonicalTaskOutput, 'outputIndex' | 'state'> => {
  const m = object(metadata),
    video = object(m.videoInputMediaFacts)
  const width = finite(m.displayWidth ?? m.width ?? video.displayWidth ?? video.width)
  const height = finite(m.displayHeight ?? m.height ?? video.displayHeight ?? video.height)
  const durationMs = finite(m.durationMs)
  const duration =
    finite(m.durationSeconds ?? video.durationSeconds) ?? (durationMs === undefined ? undefined : durationMs / 1000)
  const format = scalar(m.format ?? m.mimeType)
  const sampleRate = finite(m.sampleRate),
    channels = finite(m.channels),
    sizeBytes = finite(m.sizeBytes)
  return {
    ...(width && height ? { width, height } : {}),
    ...(duration === undefined ? {} : { durationSeconds: duration }),
    ...(typeof format === 'string' ? { format } : {}),
    ...(sampleRate === undefined ? {} : { sampleRate }),
    ...(channels === undefined ? {} : { channels }),
    ...(sizeBytes === undefined ? {} : { sizeBytes }),
  }
}

export function projectCanonicalTaskDetails({
  record,
  run,
  artifacts = [],
  videoTask,
  imageTask,
  imageArtifacts = [],
  attempts,
  attemptsTruncated = false,
}: Readonly<{
  record: CanonicalUsageRecord
  run?: GenerationRun | undefined
  artifacts?: readonly GenerationArtifact[]
  videoTask?: VideoTask | undefined
  imageTask?: ImageTask | undefined
  imageArtifacts?: readonly ImageArtifact[]
  attempts: readonly CanonicalUsageRecord[]
  attemptsTruncated?: boolean
}>): CanonicalTaskDetails {
  const input = object(run?.inputSnapshot),
    creation = object(input.creation)
  const prompt = authoredText(
    (typeof input.prompt === 'object' ? object(input.prompt).text : input.prompt) ??
      videoTask?.prompt ??
      imageTask?.request.prompt,
  )
  const lyrics = authoredText(creation.lyrics)
  const parameters = run
    ? projectTaskParameters(run.inputSnapshot, { ...run.configurationSnapshot, ...object(artifacts.find(artifact => artifact.runId === run.id && artifact.nodeId === run.nodeId && run.artifactIds.includes(artifact.id))?.metadata.effectiveConfiguration) })
    : videoTask
      ? projectTaskParameters(videoTask.request, { mode: videoTask.mode })
      : imageTask
        ? projectTaskParameters({ ...imageTask.request, ...object(imageTask.request.parameterSelection) }, {})
        : []
  const outputs: CanonicalTaskOutput[] = run
    ? artifacts
        .filter(
          (artifact) =>
            artifact.runId === run.id &&
            artifact.workflowId === run.workflowId &&
            artifact.nodeId === run.nodeId &&
            artifact.mediaKind === run.mediaKind &&
            run.artifactIds.includes(artifact.id),
        )
        .sort((a, b) => a.outputIndex - b.outputIndex)
        .slice(0, 100)
        .map((artifact) => ({
          outputIndex: artifact.outputIndex,
          state:
            artifact.availability === 'missing'
              ? 'missing'
              : artifact.availability !== 'available'
                ? 'unavailable'
                : artifact.locator.kind === 'controlled_local'
                  ? 'saved'
                  : 'pending',
          ...projectTaskOutputFacts(artifact.metadata),
        }))
    : imageArtifacts
        .filter((artifact) => artifact.taskId === imageTask?.id)
        .slice(0, 100)
        .map((artifact) => ({
          outputIndex: artifact.outputIndex,
          state: 'saved',
          ...projectTaskOutputFacts(artifact),
        }))
  const legacyDuration = finite(videoTask?.outputDurationSeconds)
  if (videoTask && !outputs.length)
    outputs.push({
      outputIndex: 0,
      state:
        videoTask.localSaveStatus === 'failed'
          ? 'save_failed'
          : videoTask.localSaveStatus === 'saved' || videoTask.localFilePath || videoTask.localFileUrl
            ? 'saved'
            : 'pending',
      ...(legacyDuration === undefined ? {} : { durationSeconds: legacyDuration }),
    })
  const rawError = run?.error ?? videoTask?.error ?? imageTask?.error
  const errorCode = code(rawError?.code)
  const candidateCategory = run?.error?.providerDiagnosticCategory ?? run?.error?.providerFailureCategory
  const category =
    candidateCategory &&
    [
      'authorization',
      'quota',
      'network',
      'request_rejected',
      'provider_input_rejected',
      'provider_protocol',
      'model_unavailable',
    ].includes(candidateCategory)
      ? candidateCategory
      : undefined
  const candidateStage = run?.error?.audioDiagnostic?.stage
  const stage =
    candidateStage &&
    ['binding', 'request', 'response', 'stream', 'result_locator', 'download', 'validate_audio', 'persist'].includes(
      candidateStage,
    )
      ? candidateStage
      : undefined
  const textArtifact = run?.mediaKind === 'text' ? artifacts.find(artifact => artifact.runId === run.id && artifact.nodeId === run.nodeId && run.artifactIds.includes(artifact.id)) : undefined
  const timingSource = object(object(textArtifact?.metadata.effectiveConfiguration).timings)
  const timings = sanitizeGenerationTextDiagnostic({ protocol: 'responses', stage: 'total', timings: { ...timingSource, preparationMs: textArtifact?.metadata.preparationMs, persistMs: textArtifact?.metadata.persistMs } })?.timings
  const textDiagnostic = sanitizeGenerationTextDiagnostic(run?.error?.textDiagnostic)
  const failedCount = finite(run?.outputSummary?.failedOutputCount ?? imageTask?.result?.failedOutputCount)
  return {
    record,
    ...(textDiagnostic ? { textDiagnostic } : {}),
    ...(timings ? { timings } : {}),
    ...(code(run?.error?.providerCode) ? { providerCode: code(run?.error?.providerCode)! } : {}),
    ...(prompt ? { prompt } : {}),
    ...(lyrics ? { lyrics } : {}),
    parameters,
    outputs,
    ...(errorCode
      ? {
          error: {
            code: errorCode,
            recoveryAvailable: run?.error?.recoveryAvailable === true,
            ...(category ? { category } : {}),
            ...(stage ? { stage } : {}),
          },
        }
      : {}),
    ...(failedCount === undefined ? {} : { failedOutputCount: failedCount }),
    attempts: attempts.slice(0, 100),
    attemptsTruncated,
  }
}
