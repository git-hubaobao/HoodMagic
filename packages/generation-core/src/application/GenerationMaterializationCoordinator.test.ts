import { describe, expect, it, vi } from 'vitest'

import type { GenerationArtifact, GenerationRun } from '../domain'
import type {
  GenerationMaterializationJournal,
  GenerationMaterializationJournalEntry,
  StartGenerationMaterializationInput,
  TransitionGenerationMaterializationInput,
} from '../repositories'
import { createAcceptedGenerationRun } from '../run'
import {
  prepareGenerationMaterialization,
  reconcileCommittedGenerationMaterializations,
} from './GenerationMaterializationCoordinator'

const clock = { now: () => '2026-07-31T00:00:00.000Z' }

const finalizingRun = (id = 'run-1'): GenerationRun => ({
  ...createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-${id}`,
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      mediaKind: 'image',
      inputSnapshot: {},
      configurationSnapshot: {},
      submittedBy: 'user',
      expectedNodeRevision: 1,
    },
    1,
    { clock, ids: { nextId: () => id } },
  ),
  status: 'finalizing',
})

const artifactFor = (run: GenerationRun, id = 'artifact-1'): GenerationArtifact => ({
  id,
  runId: run.id,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  mediaKind: run.mediaKind,
  role: 'image',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/${id}` },
  contentIdentity: `sha256:${id}`,
  metadata: {},
  createdAt: '2026-07-31T00:00:01.000Z',
})

class MemoryMaterializationJournal implements GenerationMaterializationJournal {
  readonly entries = new Map<string, GenerationMaterializationJournalEntry>()
  failNextCompletion = false
  failNextFailure = false

  async recordMaterializationStart(
    input: StartGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry> {
    const existing = this.entries.get(input.operationId)
    if (existing) {
      if (
        existing.workflowId !== input.workflowId ||
        existing.runId !== input.runId ||
        existing.nodeId !== input.nodeId ||
        existing.operation !== input.operation
      ) {
        throw new Error('Generation materialization operation id already belongs to another operation.')
      }
      return existing
    }
    const created = Object.freeze({
      operationId: input.operationId,
      workflowId: input.workflowId,
      runId: input.runId,
      nodeId: input.nodeId,
      operation: input.operation,
      state: 'pending' as const,
      artifacts: Object.freeze([]),
      attempts: 1,
      createdAt: input.occurredAt,
      updatedAt: input.occurredAt,
    })
    this.entries.set(input.operationId, created)
    return created
  }

  async transitionMaterialization(
    input: TransitionGenerationMaterializationInput,
  ): Promise<GenerationMaterializationJournalEntry> {
    const existing = this.entries.get(input.operationId)
    if (!existing || existing.state !== input.expectedState) {
      throw new Error('Generation materialization state compare-and-swap failed.')
    }
    if (input.state === 'completed' && this.failNextCompletion) {
      this.failNextCompletion = false
      throw new Error('simulated journal completion crash')
    }
    if (input.state === 'failed' && this.failNextFailure) {
      this.failNextFailure = false
      throw new Error('simulated journal failure recording crash')
    }
    const { lastErrorCode: _lastErrorCode, ...base } = existing
    const updated: GenerationMaterializationJournalEntry = Object.freeze({
      ...base,
      state: input.state,
      artifacts: Object.freeze([...(input.artifacts ?? existing.artifacts)]),
      attempts: existing.attempts + (input.state === 'pending' ? 1 : 0),
      ...(input.lastErrorCode ? { lastErrorCode: input.lastErrorCode } : {}),
      updatedAt: input.occurredAt,
    })
    this.entries.set(input.operationId, updated)
    return updated
  }

  async listIncompleteMaterializations(): Promise<readonly GenerationMaterializationJournalEntry[]> {
    return [...this.entries.values()].filter((entry) => entry.state !== 'completed')
  }
}

describe('GenerationMaterializationCoordinator', () => {
  it('records a failed materialization before rethrowing its error', async () => {
    const run = finalizingRun()
    const journal = new MemoryMaterializationJournal()
    const failure = Object.assign(new Error('asset download failed'), { code: 'asset_download_failed' })
    const materialize = vi.fn(async () => {
      throw failure
    })

    await expect(
      prepareGenerationMaterialization({ clock, materializationJournal: journal }, run, materialize),
    ).rejects.toBe(failure)
    expect(materialize).toHaveBeenCalledTimes(1)
    expect(journal.entries.get(`generation-output:${run.id}`)).toMatchObject({
      state: 'failed',
      artifacts: [],
      attempts: 1,
      lastErrorCode: 'asset_download_failed',
    })
  })

  it('records invalid materialized artifacts as failed before rethrowing their invariant error', async () => {
    const run = finalizingRun()
    const journal = new MemoryMaterializationJournal()
    const invalidArtifact = { ...artifactFor(run), id: ' ' }
    const materialize = vi.fn(async () => [invalidArtifact])

    await expect(
      prepareGenerationMaterialization({ clock, materializationJournal: journal }, run, materialize),
    ).rejects.toMatchObject({ code: 'artifact_invariant' })
    expect(materialize).toHaveBeenCalledTimes(1)
    expect(journal.entries.get(`generation-output:${run.id}`)).toMatchObject({
      state: 'failed',
      artifacts: [],
      attempts: 1,
      lastErrorCode: 'artifact_invariant',
    })
  })

  it('preserves a materializer error when the failed journal transition also fails', async () => {
    const run = finalizingRun()
    const journal = new MemoryMaterializationJournal()
    journal.failNextFailure = true
    const failure = Object.assign(new Error('asset download failed'), { code: 'asset_download_failed' })

    await expect(
      prepareGenerationMaterialization({ clock, materializationJournal: journal }, run, async () => {
        throw failure
      }),
    ).rejects.toBe(failure)
    expect(failure).toMatchObject({
      cause: expect.objectContaining({ message: 'simulated journal failure recording crash' }),
    })
    expect(journal.entries.get(`generation-output:${run.id}`)).toMatchObject({ state: 'pending' })
  })

  it('reuses write-ahead artifacts after a crash without invoking the materializer twice', async () => {
    const run = finalizingRun()
    const artifact = artifactFor(run)
    const journal = new MemoryMaterializationJournal()
    const materialize = vi.fn(async () => [artifact])

    const beforeCrash = await prepareGenerationMaterialization(
      { clock, materializationJournal: journal },
      run,
      materialize,
    )
    expect(beforeCrash.artifacts).toEqual([artifact])
    expect(journal.entries.get(`generation-output:${run.id}`)).toMatchObject({ state: 'files_committed' })

    const materializeAfterRestart = vi.fn(async () => {
      throw new Error('materializer must not run twice')
    })
    const recovered = await prepareGenerationMaterialization(
      { clock, materializationJournal: journal },
      run,
      materializeAfterRestart,
    )
    expect(recovered.artifacts).toEqual([artifact])
    expect(materialize).toHaveBeenCalledTimes(1)
    expect(materializeAfterRestart).not.toHaveBeenCalled()
    await recovered.complete()
    expect(journal.entries.get(`generation-output:${run.id}`)).toMatchObject({ state: 'completed' })
  })

  it('retains artifacts after a repository failure and resumes at files_committed on retry', async () => {
    const run = finalizingRun()
    const artifact = artifactFor(run)
    const journal = new MemoryMaterializationJournal()
    const first = await prepareGenerationMaterialization({ clock, materializationJournal: journal }, run, async () => [
      artifact,
    ])
    await first.fail(Object.assign(new Error('database commit failed'), { code: 'db_commit_failed' }))
    expect(journal.entries.get(`generation-output:${run.id}`)).toMatchObject({
      state: 'failed',
      artifacts: [artifact],
      lastErrorCode: 'db_commit_failed',
    })

    const materializeAfterRestart = vi.fn(async () => [artifactFor(run, 'duplicate-artifact')])
    const recovered = await prepareGenerationMaterialization(
      { clock, materializationJournal: journal },
      run,
      materializeAfterRestart,
    )
    expect(recovered.artifacts).toEqual([artifact])
    expect(materializeAfterRestart).not.toHaveBeenCalled()
    expect(journal.entries.get(`generation-output:${run.id}`)).toMatchObject({ state: 'files_committed' })
  })

  it('repairs journal completion after the run and artifacts committed durably', async () => {
    const run = finalizingRun()
    const artifact = artifactFor(run)
    const journal = new MemoryMaterializationJournal()
    const session = await prepareGenerationMaterialization(
      { clock, materializationJournal: journal },
      run,
      async () => [artifact],
    )
    journal.failNextCompletion = true
    await expect(session.complete()).rejects.toThrow('simulated journal completion crash')

    await reconcileCommittedGenerationMaterializations(
      { clock, materializationJournal: journal },
      async () => ({ ...run, status: 'succeeded', artifactIds: [artifact.id] }) as GenerationRun,
      async () => [artifact],
    )
    expect(journal.entries.get(`generation-output:${run.id}`)).toMatchObject({ state: 'completed' })
  })

  it('rejects a conflicting supplied projection and operation id ownership collision', async () => {
    const run = finalizingRun()
    const artifact = artifactFor(run)
    const journal = new MemoryMaterializationJournal()
    await prepareGenerationMaterialization({ clock, materializationJournal: journal }, run, async () => [artifact])

    await expect(
      prepareGenerationMaterialization({ clock, materializationJournal: journal }, run, async () => undefined, [
        artifactFor(run, 'artifact-conflict'),
      ]),
    ).rejects.toThrow(/do not match supplied artifacts/u)
    await expect(
      journal.recordMaterializationStart({
        operationId: `generation-output:${run.id}`,
        workflowId: run.workflowId,
        runId: 'run-other',
        nodeId: run.nodeId,
        operation: 'generation_output',
        occurredAt: clock.now(),
      }),
    ).rejects.toThrow(/belongs to another operation/u)
  })
})
