import { assertArtifactInvariant, type GenerationArtifact, type GenerationRun } from '../domain'
import type { CancellationSignal, GenerationMaterializationJournalEntry } from '../repositories'
import type { GenerationApplicationServiceDependencies } from './GenerationApplicationContracts'

const operationIdFor = (run: GenerationRun): string => `generation-output:${run.id}`

const errorCodeFor = (error: unknown): string => {
  const code = (error as { code?: unknown })?.code
  if (typeof code === 'string' && /^[a-z0-9_.-]{1,128}$/iu.test(code)) return code.toLowerCase()
  return 'materialization_failed'
}

const sameArtifacts = (left: readonly GenerationArtifact[], right: readonly GenerationArtifact[]): boolean =>
  left.length === right.length &&
  left.every(
    (artifact, index) => artifact.id === right[index]?.id && artifact.contentIdentity === right[index]?.contentIdentity,
  )

export type GenerationMaterializationSession = Readonly<{
  artifacts: readonly GenerationArtifact[]
  complete(): Promise<void>
  fail(error: unknown): Promise<void>
}>

export const prepareGenerationMaterialization = async (
  dependencies: Pick<GenerationApplicationServiceDependencies, 'clock' | 'materializationJournal'>,
  run: GenerationRun,
  materialize: () => Promise<readonly GenerationArtifact[] | undefined>,
  supplied?: readonly GenerationArtifact[],
  cancellation?: CancellationSignal,
): Promise<GenerationMaterializationSession> => {
  cancellation?.throwIfAborted()
  const journal = dependencies.materializationJournal
  if (!journal) {
    const artifacts = supplied ?? (await materialize()) ?? Object.freeze([])
    cancellation?.throwIfAborted()
    return Object.freeze({ artifacts, complete: () => Promise.resolve(), fail: () => Promise.resolve() })
  }

  let entry = await journal.recordMaterializationStart({
    operationId: operationIdFor(run),
    workflowId: run.workflowId,
    runId: run.id,
    nodeId: run.nodeId,
    operation: 'generation_output',
    occurredAt: dependencies.clock.now(),
  })

  cancellation?.throwIfAborted()
  if (entry.state === 'failed' && entry.artifacts.length === 0) {
    entry = await journal.transitionMaterialization({
      operationId: entry.operationId,
      expectedState: 'failed',
      state: 'pending',
      occurredAt: dependencies.clock.now(),
    })
  } else if (entry.state === 'failed' && entry.artifacts.length > 0) {
    entry = await journal.transitionMaterialization({
      operationId: entry.operationId,
      expectedState: 'failed',
      state: 'files_committed',
      artifacts: entry.artifacts,
      occurredAt: dependencies.clock.now(),
    })
  }

  cancellation?.throwIfAborted()
  let artifacts = entry.artifacts
  if (entry.state === 'pending') {
    try {
      artifacts = supplied ?? (await materialize()) ?? Object.freeze([])
      cancellation?.throwIfAborted()
      for (const artifact of artifacts) assertArtifactInvariant(artifact)
    } catch (error) {
      cancellation?.throwIfAborted()
      try {
        await journal.transitionMaterialization({
          operationId: entry.operationId,
          expectedState: 'pending',
          state: 'failed',
          artifacts: entry.artifacts,
          lastErrorCode: errorCodeFor(error),
          occurredAt: dependencies.clock.now(),
        })
      } catch (journalError) {
        if (error instanceof Error) {
          const enriched = error as Error & { cause?: unknown }
          if (enriched.cause === undefined) enriched.cause = journalError
        } else {
          throw new AggregateError(
            [error, journalError],
            'Generation materialization failed and its journal could not record the failure.',
          )
        }
      }
      throw error
    }
    cancellation?.throwIfAborted()
    entry = await journal.transitionMaterialization({
      operationId: entry.operationId,
      expectedState: 'pending',
      state: 'files_committed',
      artifacts,
      occurredAt: dependencies.clock.now(),
    })
  } else if (supplied && supplied.length > 0 && !sameArtifacts(artifacts, supplied)) {
    throw new Error('Persisted materialization journal artifacts do not match supplied artifacts.')
  }

  let current: GenerationMaterializationJournalEntry = entry
  const complete = async (): Promise<void> => {
    cancellation?.throwIfAborted()
    if (current.state === 'completed') return
    current = await journal.transitionMaterialization({
      operationId: current.operationId,
      expectedState: current.state,
      state: 'completed',
      occurredAt: dependencies.clock.now(),
    })
  }
  const fail = async (error: unknown): Promise<void> => {
    cancellation?.throwIfAborted()
    if (current.state === 'completed' || current.state === 'failed') return
    current = await journal.transitionMaterialization({
      operationId: current.operationId,
      expectedState: current.state,
      state: 'failed',
      artifacts: current.artifacts,
      lastErrorCode: errorCodeFor(error),
      occurredAt: dependencies.clock.now(),
    })
  }
  return Object.freeze({ artifacts: Object.freeze([...artifacts]), complete, fail })
}

export const reconcileCommittedGenerationMaterializations = async (
  dependencies: Pick<GenerationApplicationServiceDependencies, 'clock' | 'materializationJournal'>,
  getRun: (runId: string) => Promise<GenerationRun | undefined>,
  getArtifacts: (runId: string) => Promise<readonly GenerationArtifact[]>,
): Promise<void> => {
  const journal = dependencies.materializationJournal
  if (!journal) return
  const entries = await journal.listIncompleteMaterializations(1_000)
  for (const entry of entries) {
    if (entry.artifacts.length === 0) continue
    const run = await getRun(entry.runId)
    if (run?.status !== 'succeeded') continue
    const persisted = await getArtifacts(entry.runId)
    if (!sameArtifacts(entry.artifacts, persisted)) continue
    const filesCommitted =
      entry.state === 'failed'
        ? await journal.transitionMaterialization({
            operationId: entry.operationId,
            expectedState: 'failed',
            state: 'files_committed',
            artifacts: entry.artifacts,
            occurredAt: dependencies.clock.now(),
          })
        : entry
    if (filesCommitted.state !== 'files_committed') continue
    await journal.transitionMaterialization({
      operationId: filesCommitted.operationId,
      expectedState: 'files_committed',
      state: 'completed',
      occurredAt: dependencies.clock.now(),
    })
  }
}
