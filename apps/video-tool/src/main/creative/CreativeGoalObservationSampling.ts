import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import { libraryRecord } from '../../shared/workbench/libraryValidation'
import { creativeFingerprint } from './CreativeStore'

const record = (value: unknown): Record<string, unknown> => libraryRecord(value) ? value : {}
const same = (a: unknown, b: unknown) => a === undefined || b === undefined ? a === b : creativeFingerprint(a) === creativeFingerprint(b)

/** A requested sample is not an actual decoded frame timestamp. Recover their
 * ordered association only from the original Main native_observe receipt and
 * the very same admitted input. Old rows are never rewritten or resubmitted. */
export function goalObservationRequestedFrameTimes(input: {
  observation: CreativeRecord; admitted: CreativeRecord; rootTurnId: string
  saved: Readonly<{ operation: CreativeRecord; receipt: CreativeToolReceipt; scope: CreativeToolScope }>
  actualSeconds: readonly number[]; partHashes: readonly string[]
}): readonly number[] | undefined {
  const { observation: row, admitted, saved, actualSeconds, partHashes, rootTurnId } = input
  const v = row.value, result = record(saved.receipt.result), observed = record(result.observation)
  const fixed = record(admitted.value.frozenInput), goal = record(admitted.value.goalScope)
  const model = record(fixed.nativeModelBinding)
  // Read-only native_observe is deliberately absent from the write-delivery
  // toolOperationIds list. Main's preparation binds the observation itself to
  // the exact admitted input and invocation; a session match alone is not proof.
  const id = `observation-tool-${creativeFingerprint([row.projectId, v.sessionId, v.workItemId ?? null, saved.operation.id])}`
  const media = Array.isArray(result.media) ? result.media.map(record) : []
  if (saved.receipt.tool !== 'native_observe' || saved.receipt.phase !== 'completed'
    || saved.receipt.effect !== 'none' || saved.receipt.execution !== 'succeeded'
    || v.sourceOperationId !== saved.operation.id || saved.scope.sessionId !== v.sessionId || saved.scope.workItemId !== v.workItemId
    || admitted.projectId !== row.projectId || admitted.value.sessionId !== v.sessionId || admitted.value.workItemId !== v.workItemId
    || row.id !== id || v.inputOperationId !== admitted.id || admitted.value.inputId !== v.inputId
    || v.rootTurnId !== rootTurnId || (goal.rootTurnId ?? fixed.nativeGoalTurnId ?? admitted.id) !== rootTurnId
    || typeof v.runtimeSessionId !== 'string' || !v.runtimeSessionId || admitted.value.runtimeSessionId !== v.runtimeSessionId
    || typeof model.modelId !== 'string' || !model.modelId || model.modelId !== v.modelId
    || observed.method !== 'video_frames' || v.method !== 'video_frames'
    || !Number.isSafeInteger(observed.sourceSizeBytes) || Number(observed.sourceSizeBytes) < 1
    || !same(observed.sourceRef, v.sourceRef) || observed.sourceHash !== v.sourceHash || observed.sourceSizeBytes !== v.sourceSizeBytes
    || observed.sourceRevision !== v.sourceRevision || observed.observationId !== undefined && observed.observationId !== row.id
    || !media.length || media.length > 4 || media.length !== partHashes.length || media.length !== actualSeconds.length) return undefined
  const requested: number[] = []
  for (const [index, part] of media.entries()) {
    const time = part.requestedFrameTimeSeconds
    if (part.type !== 'image' || part.method !== 'sampled_video_frame' || !same(part.sourceRef, v.sourceRef)
      || part.sourceHash !== v.sourceHash || part.sourceRevision !== v.sourceRevision || part.contentHash !== partHashes[index]
      || part.frameTimeSeconds !== actualSeconds[index] || typeof time !== 'number' || !Number.isFinite(time) || time < 0 || time > 86400) return undefined
    requested.push(time * 1000)
  }
  return new Set(requested).size === requested.length ? requested : undefined
}
