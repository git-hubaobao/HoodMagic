import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { JsonObject, PersistedGenerationRunEvent } from '@hoodmagic/generation-core'

import { serializeJsonPathOperation } from '../../persistence/atomicJson'
import type {
  AtomicGenerationRuntimeEventSlice,
  AtomicGenerationRuntimeProjection,
  GenerationRuntimeReadModel,
} from './GenerationRuntimeReadModel'
import { emptyGenerationState, parseGenerationState } from './JsonGenerationState'

export type {
  AtomicGenerationRuntimeEventSlice,
  AtomicGenerationRuntimeProjection,
  GenerationRuntimeReadModel,
} from './GenerationRuntimeReadModel'

const validateEventQuery = (afterSequence: number, limit: number): void => {
  if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
    throw new RangeError('afterSequence must be a non-negative safe integer.')
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
    throw new RangeError('limit must be a safe integer between 1 and 1000.')
  }
}

const projectionEnrichedEvent = (
  event: PersistedGenerationRunEvent,
  state: ReturnType<typeof parseGenerationState>,
): PersistedGenerationRunEvent => {
  const run = state.runs.find(
    (candidate) =>
      candidate.id === event.runId && candidate.workflowId === event.workflowId && candidate.nodeId === event.nodeId,
  )
  const artifactId =
    typeof event.payload.artifactId === 'string' && event.payload.artifactId.trim()
      ? event.payload.artifactId
      : undefined
  const artifact = artifactId
    ? state.artifacts.find(
        (candidate) =>
          candidate.id === artifactId &&
          candidate.runId === event.runId &&
          candidate.workflowId === event.workflowId &&
          candidate.nodeId === event.nodeId,
      )
    : undefined
  const selection = state.selections.find(
    (candidate) => candidate.workflowId === event.workflowId && candidate.nodeId === event.nodeId,
  )
  return Object.freeze({
    ...structuredClone(event),
    payload: Object.freeze({
      ...structuredClone(event.payload),
      ...(run ? { run: structuredClone(run) as unknown as JsonObject } : {}),
      ...(artifact ? { artifact: structuredClone(artifact) as unknown as JsonObject } : {}),
      ...(selection ? { selection: structuredClone(selection) as unknown as JsonObject } : {}),
    }),
  })
}

export class JsonGenerationRuntimeReadModel implements GenerationRuntimeReadModel {
  readonly directory: string

  constructor(dataDirectory: string) {
    this.directory = resolve(dataDirectory, 'generation-v2')
  }

  readAtomicProjection(workflowId: string): Promise<AtomicGenerationRuntimeProjection> {
    return this.readState(workflowId, (state) =>
      Object.freeze({
        runs: Object.freeze(structuredClone(state.runs)),
        artifacts: Object.freeze(structuredClone(state.artifacts)),
        selections: Object.freeze(structuredClone(state.selections)),
        watermark: state.events.at(-1)?.workflowSequence ?? 0,
      }),
    )
  }

  readAtomicEventSlice(
    workflowId: string,
    afterSequence: number,
    limit: number,
  ): Promise<AtomicGenerationRuntimeEventSlice> {
    validateEventQuery(afterSequence, limit)
    return this.readState(workflowId, (state) =>
      Object.freeze({
        events: Object.freeze(
          state.events
            .filter((event) => event.workflowSequence > afterSequence)
            .slice(0, limit)
            .map((event) => projectionEnrichedEvent(event, state)),
        ),
        watermark: state.events.at(-1)?.workflowSequence ?? 0,
      }),
    )
  }

  private readState<T>(workflowId: string, project: (state: ReturnType<typeof parseGenerationState>) => T): Promise<T> {
    if (!workflowId.trim()) return Promise.reject(new Error('workflowId is required.'))
    const path = join(this.directory, `${encodeURIComponent(workflowId)}.json`)
    return serializeJsonPathOperation(path, async () => {
      const state = existsSync(path)
        ? parseGenerationState(JSON.parse(await readFile(path, 'utf8')) as unknown)
        : emptyGenerationState()
      return project(state)
    })
  }
}
