import { describe, expect, it } from 'vitest'
import {
  decideCommandClaim,
  type GenerationCommand,
  generationCommandFingerprint,
  type StartGenerationCommand,
} from './commands'
import { compileRetryStartCommand } from './retry'
import { createAcceptedGenerationRun } from './run'

const start = (configurationSnapshot: StartGenerationCommand['configurationSnapshot']): StartGenerationCommand => ({
  type: 'start_generation',
  commandId: 'command-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind: 'image',
  inputSnapshot: { prompt: 'hello' },
  configurationSnapshot,
  submittedBy: 'user',
  expectedNodeRevision: 1,
})

describe('generation command idempotency', () => {
  it('uses canonical snapshot ordering for a stable fingerprint', () => {
    expect(generationCommandFingerprint(start({ model: 'm', count: 1 }))).toBe(
      generationCommandFingerprint(start({ count: 1, model: 'm' })),
    )
  })

  it('returns the original run for a duplicate command and conflicts on changed input', () => {
    const fingerprint = generationCommandFingerprint(start({ model: 'm', count: 1 }))
    const existing = {
      commandId: 'command-1',
      fingerprint,
      runId: 'run-1',
      claimedAt: '2026-07-28T00:00:00.000Z',
    }
    expect(decideCommandClaim(existing, 'command-1', fingerprint)).toEqual({ kind: 'replay', runId: 'run-1' })
    expect(decideCommandClaim(existing, 'command-1', `${fingerprint}-changed`)).toMatchObject({
      kind: 'conflict',
      error: { code: 'command_conflict' },
    })
  })

  it('fingerprints provider-result reconciliation by source run and rejects a blank source', () => {
    const command = {
      type: 'reconcile_generation_result' as const,
      commandId: 'reconcile-command',
      sourceRunId: 'run-source',
    }
    const fingerprint = generationCommandFingerprint(command)

    expect(fingerprint).toBe(generationCommandFingerprint(command))
    expect(generationCommandFingerprint({ ...command, sourceRunId: 'run-other' })).not.toBe(fingerprint)
    expect(() => generationCommandFingerprint({ ...command, sourceRunId: ' ' })).toThrowError(/sourceRunId/u)
  })

  it.each([
    {
      name: 'pin artifact',
      command: {
        type: 'pin_generation_artifact',
        commandId: 'selection-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: 'run-1',
        artifactId: 'artifact-1',
        expectedSelectionRevision: 3,
      },
      changed: {
        type: 'pin_generation_artifact',
        commandId: 'selection-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: 'run-1',
        artifactId: 'artifact-2',
        expectedSelectionRevision: 3,
      },
    },
    {
      name: 'resume automatic selection',
      command: {
        type: 'resume_auto_generation_selection',
        commandId: 'selection-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: 3,
      },
      changed: {
        type: 'resume_auto_generation_selection',
        commandId: 'selection-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: 4,
      },
    },
  ] satisfies readonly {
    name: string
    command: GenerationCommand
    changed: GenerationCommand
  }[])('fingerprints $name commands for replay and conflict detection', ({ command, changed }) => {
    const fingerprint = generationCommandFingerprint(command)
    expect(fingerprint).toBe(generationCommandFingerprint(command))
    expect(generationCommandFingerprint(changed)).not.toBe(fingerprint)
  })

  it.each([
    {
      type: 'pin_generation_artifact',
      commandId: 'selection-command',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      runId: 'run-1',
      artifactId: 'artifact-1',
      expectedSelectionRevision: -1,
    },
    {
      type: 'resume_auto_generation_selection',
      commandId: 'selection-command',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      expectedSelectionRevision: Number.MAX_SAFE_INTEGER + 1,
    },
  ] satisfies readonly GenerationCommand[])('rejects invalid selection command CAS revisions', (command) => {
    expect(() => generationCommandFingerprint(command)).toThrowError(/expectedSelectionRevision/u)
  })

  it('rejects secret-bearing and raw-response snapshots', () => {
    expect(() => generationCommandFingerprint(start({ model: 'm', apiKey: 'must-not-persist' }))).toThrowError(
      /forbidden/u,
    )
    expect(() => generationCommandFingerprint(start({ model: 'm', rawResponse: { ok: true } }))).toThrowError(
      /forbidden/u,
    )
    expect(() => generationCommandFingerprint(start({ model: 'm', clientSecret: 'must-not-persist' }))).toThrowError(
      /forbidden/u,
    )
  })

  it('rejects non-JSON object instances and cyclic snapshots', () => {
    expect(() => generationCommandFingerprint(start({ model: new Date('2030-01-01') } as never))).toThrowError(
      /plain object/u,
    )
    const cyclic: Record<string, unknown> = { model: 'm' }
    cyclic.self = cyclic
    expect(() => generationCommandFingerprint(start(cyclic as never))).toThrowError(/cycle/u)
  })

  it('obtains all new identities and timestamps from injected ports', () => {
    const run = createAcceptedGenerationRun(start({ model: 'm' }), 3, {
      clock: { now: () => '2030-01-01T00:00:00.000Z' },
      ids: { nextId: (scope) => `${scope}-from-port` },
    })
    expect(run).toMatchObject({ id: 'run-from-port', acceptedAt: '2030-01-01T00:00:00.000Z' })
  })

  it('keeps server-derived graph evidence out of the client command fingerprint', () => {
    const command = start({ model: 'm' })
    expect(
      generationCommandFingerprint({
        ...command,
        graphSnapshot: { workflowRevision: 7, references: [] },
      }),
    ).toBe(generationCommandFingerprint(command))
  })

  it('defaults retry to the immutable source snapshots', () => {
    const source = {
      ...createAcceptedGenerationRun(
        {
          ...start({ model: 'original' }),
          graphSnapshot: { workflowRevision: 1, references: [] },
        },
        3,
        {
          clock: { now: () => '2030-01-01T00:00:00.000Z' },
          ids: { nextId: () => 'run-source' },
        },
      ),
      status: 'failed' as const,
      completedAt: '2030-01-01T00:00:01.000Z',
    }
    const retry = compileRetryStartCommand(
      { type: 'retry_generation', commandId: 'command-retry', sourceRunId: source.id, mode: 'same_snapshot' },
      source,
    )
    expect(retry.inputSnapshot).toBe(source.inputSnapshot)
    expect(retry.configurationSnapshot).toBe(source.configurationSnapshot)
    expect(retry.graphSnapshot).toBe(source.graphSnapshot)
    expect(retry).toMatchObject({
      retryMode: 'same_snapshot',
      retrySourceRunId: source.id,
      submittedBy: 'retry',
      expectedNodeRevision: source.expectedNodeRevision,
    })
  })

  it('rejects a same-snapshot retry when a legacy terminal source has no graph snapshot', () => {
    const source = {
      ...createAcceptedGenerationRun(start({ model: 'legacy' }), 3, {
        clock: { now: () => '2030-01-01T00:00:00.000Z' },
        ids: { nextId: () => 'run-source' },
      }),
      status: 'failed' as const,
      completedAt: '2030-01-01T00:00:01.000Z',
    }

    expect(() =>
      compileRetryStartCommand(
        {
          type: 'retry_generation',
          commandId: 'command-retry',
          sourceRunId: source.id,
          mode: 'same_snapshot',
        },
        source,
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'invalid_snapshot',
        message: 'A same-snapshot retry requires the source run to contain an accepted graph snapshot.',
      }),
    )
  })

  it('uses current configuration only after an explicit retry mode', () => {
    const source = {
      ...createAcceptedGenerationRun(start({ model: 'original' }), 3, {
        clock: { now: () => '2030-01-01T00:00:00.000Z' },
        ids: { nextId: () => 'run-source' },
      }),
      status: 'succeeded' as const,
      artifactIds: ['artifact-1'],
      completedAt: '2030-01-01T00:00:01.000Z',
    }
    const retry = compileRetryStartCommand(
      {
        type: 'retry_generation',
        commandId: 'command-retry',
        sourceRunId: source.id,
        mode: 'current_node_configuration',
        inputSnapshot: { prompt: 'current prompt' },
        configurationSnapshot: { model: 'current' },
        expectedNodeRevision: 9,
      },
      source,
    )
    expect(retry).toMatchObject({
      inputSnapshot: { prompt: 'current prompt' },
      configurationSnapshot: { model: 'current' },
      retryMode: 'current_node_configuration',
      retrySourceRunId: source.id,
      expectedNodeRevision: 9,
    })
    expect(retry).not.toHaveProperty('graphSnapshot')
  })
})
