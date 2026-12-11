import { describe, expect, it } from 'vitest'
import type { StartGenerationCommand } from '../commands'
import { GenerationDomainError } from '../errors'
import {
  createAcceptedGenerationRun,
  type GenerationRun,
  type GenerationRunError,
  type GenerationRunStatus,
  immutableGenerationRunOutputSummary,
  recoveryActionForRun,
} from '../run'
import { type GenerationRunTransition, reduceGenerationRun } from './runReducer'

const command = (mediaKind: StartGenerationCommand['mediaKind'] = 'video'): StartGenerationCommand => ({
  type: 'start_generation',
  commandId: `command-${mediaKind}`,
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind,
  inputSnapshot: { prompt: 'A deterministic prompt' },
  configurationSnapshot: { model: 'model-1' },
  submittedBy: 'user',
  expectedNodeRevision: 4,
})

const acceptedRun = (mediaKind: StartGenerationCommand['mediaKind'] = 'video'): GenerationRun =>
  createAcceptedGenerationRun(command(mediaKind), 7, {
    clock: { now: () => '2026-07-28T00:00:00.000Z' },
    ids: { nextId: () => `run-${mediaKind}` },
  })

const runAt = (status: GenerationRunStatus): GenerationRun => ({
  ...acceptedRun(),
  status,
  artifactIds: status === 'finalizing' || status === 'succeeded' ? ['artifact-1'] : [],
  ...(status === 'succeeded' || status === 'failed' || status === 'cancelled' || status === 'interrupted'
    ? { completedAt: '2026-07-28T00:00:09.000Z' }
    : {}),
})

const transitionFor = (target: GenerationRunStatus): GenerationRunTransition => {
  const at = '2026-07-28T00:00:10.000Z'
  if (target === 'succeeded') return { type: 'succeed', at }
  if (target === 'failed') {
    return { type: 'fail', at, error: { code: 'provider_failed', message: 'safe failure', retryable: true } }
  }
  if (target === 'cancelled') return { type: 'cancel', at, reason: 'user' }
  if (target === 'interrupted') return { type: 'interrupt', at, reason: 'process restarted' }
  return { type: 'advance', status: target, at }
}

const thrownDomainError = (operation: () => unknown): GenerationDomainError => {
  try {
    operation()
  } catch (error) {
    if (error instanceof GenerationDomainError) return error
    throw error
  }
  throw new Error('Expected a GenerationDomainError.')
}

const legalCases: readonly [GenerationRunStatus, GenerationRunStatus][] = [
  ['accepted', 'preparing'],
  ['accepted', 'failed'],
  ['preparing', 'prepared'],
  ['prepared', 'submitting'],
  ['submitting', 'submission_unknown'],
  ['submitting', 'queued'],
  ['submitting', 'running'],
  ['submission_unknown', 'queued'],
  ['submission_unknown', 'running'],
  ['queued', 'running'],
  ['queued', 'finalizing'],
  ['running', 'finalizing'],
  ['finalizing', 'succeeded'],
  ['finalizing', 'failed'],
  ['running', 'cancelled'],
  ['submitting', 'interrupted'],
]

describe('generation run state machine', () => {
  it('retains safe unknown-submission observations and clears active progress without inventing a terminal outcome', () => {
    const run = runAt('submitting')
    const unknown = reduceGenerationRun(run, run.revision, {
      type: 'advance', status: 'submission_unknown', at: '2026-10-20T00:00:00.000Z',
      error: { code: 'text_submission_unknown', message: 'Local waiting ended.', retryable: false, textDiagnostic: {
        stage: 'stream_idle', protocol: 'responses', sawResponse: true, sawText: true, receivedBytes: 128,
        elapsedMs: 1000, terminal: false, httpStatus: 200, providerRequestId: 'safe-request',
        prompt: 'private-prompt', headers: { authorization: 'private-credential' }, providerUrl: 'https://private.example',
      } as unknown as NonNullable<GenerationRunError['textDiagnostic']> },
    })
    expect(unknown).toMatchObject({ status: 'submission_unknown', error: { textDiagnostic: { stage: 'stream_idle', httpStatus: 200, terminal: false } } })
    expect(unknown.progress).toBeUndefined()
    expect(unknown.completedAt).toBeUndefined()
    expect(JSON.stringify(unknown.error)).not.toContain('private')
    const recovered = reduceGenerationRun(unknown, unknown.revision, { type: 'advance', status: 'finalizing', at: '2026-10-20T00:00:01.000Z' })
    expect(recovered.status).toBe('finalizing')
    expect(recovered.error).toBeUndefined()
  })
  it.each(legalCases)('allows %s -> %s', (source, target) => {
    const run = runAt(source)
    const updated = reduceGenerationRun(run, run.revision, transitionFor(target))
    expect(updated.status).toBe(target)
    expect(updated.revision).toBe(run.revision + 1)
    expect(updated.inputSnapshot).toBe(run.inputSnapshot)
    expect(updated.configurationSnapshot).toBe(run.configurationSnapshot)
  })

  it.each([
    ['accepted', 'running'],
    ['preparing', 'submitting'],
    ['prepared', 'queued'],
    ['queued', 'preparing'],
    ['running', 'queued'],
  ] as const)('rejects illegal %s -> %s', (source, target) => {
    expect(() => reduceGenerationRun(runAt(source), 0, transitionFor(target))).toThrowError(GenerationDomainError)
  })

  it.each(['text', 'image', 'video', 'audio'] as const)('represents %s with the same immutable run type', (kind) => {
    const run = acceptedRun(kind)
    expect(run).toMatchObject({ mediaKind: kind, status: 'accepted', expectedNodeRevision: 4 })
    expect(Object.isFrozen(run.inputSnapshot)).toBe(true)
    expect(Object.isFrozen(run.configurationSnapshot)).toBe(true)
  })

  it('rejects stale compare-and-swap revisions', () => {
    expect(() => reduceGenerationRun(acceptedRun(), 9, transitionFor('preparing'))).toThrowError(/revision/u)
  })

  it('does not permit success before artifact identity is persisted', () => {
    expect(() =>
      reduceGenerationRun({ ...runAt('finalizing'), artifactIds: [] }, 0, transitionFor('succeeded')),
    ).toThrowError(/artifact/u)
  })

  it('carries a frozen partial-output summary from finalizing through success', () => {
    const finalizing = reduceGenerationRun(runAt('running'), 0, {
      type: 'advance',
      status: 'finalizing',
      outputSummary: { failedOutputCount: 2 },
      at: '2026-07-28T00:00:10.000Z',
    })
    const succeeded = reduceGenerationRun({ ...finalizing, artifactIds: ['artifact-1'] }, finalizing.revision, {
      type: 'succeed',
      at: '2026-07-28T00:00:11.000Z',
    })

    expect(finalizing.outputSummary).toEqual({ failedOutputCount: 2 })
    expect(Object.isFrozen(finalizing.outputSummary)).toBe(true)
    expect(succeeded.outputSummary).toEqual({ failedOutputCount: 2 })
  })

  it('projects only monotonic persisted lifecycle progress and never invents timer progress', () => {
    const accepted = acceptedRun()
    const preparing = reduceGenerationRun(accepted, accepted.revision, {
      type: 'progress',
      progress: { percent: 15, source: 'lifecycle', phase: 'preparing', updatedAt: '2026-07-28T00:00:01.000Z' },
      at: '2026-07-28T00:00:01.000Z',
    })
    const provider = reduceGenerationRun(preparing, preparing.revision, {
      type: 'progress',
      progress: {
        percent: 65,
        source: 'provider',
        phase: 'running',
        providerPercent: 50,
        updatedAt: '2026-07-28T00:00:02.000Z',
      },
      at: '2026-07-28T00:00:02.000Z',
    })

    expect(provider.progress).toEqual({
      percent: 65,
      source: 'provider',
      phase: 'running',
      providerPercent: 50,
      updatedAt: '2026-07-28T00:00:02.000Z',
    })
    expect(() =>
      reduceGenerationRun(provider, provider.revision, {
        type: 'progress',
        progress: { percent: 64, source: 'provider', phase: 'running', updatedAt: '2026-07-28T00:00:03.000Z' },
        at: '2026-07-28T00:00:03.000Z',
      }),
    ).toThrowError(/monotonic/u)
  })

  it.each([
    { failedOutputCount: 0 },
    { failedOutputCount: -1 },
    { failedOutputCount: 1.5 },
    { failedOutputCount: 1_001 },
    { failedOutputCount: 1, taskId: 'must-not-persist' },
  ])('rejects malformed partial-output summaries', (outputSummary) => {
    expect(
      thrownDomainError(() =>
        reduceGenerationRun(runAt('running'), 0, {
          type: 'advance',
          status: 'finalizing',
          outputSummary: outputSummary as never,
          at: '2026-07-28T00:00:10.000Z',
        }),
      ),
    ).toMatchObject({ code: 'invalid_output_summary' })
  })

  it('rejects a partial-output summary before finalization and prevents later mutation', () => {
    expect(
      thrownDomainError(() =>
        reduceGenerationRun(runAt('running'), 0, {
          type: 'advance',
          status: 'queued',
          outputSummary: { failedOutputCount: 1 },
          at: '2026-07-28T00:00:10.000Z',
        }),
      ),
    ).toMatchObject({ code: 'illegal_transition' })

    const finalizing = reduceGenerationRun(runAt('running'), 0, {
      type: 'advance',
      status: 'finalizing',
      outputSummary: { failedOutputCount: 1 },
      at: '2026-07-28T00:00:10.000Z',
    })
    expect(
      thrownDomainError(() =>
        reduceGenerationRun(finalizing, finalizing.revision, {
          type: 'succeed',
          outputSummary: { failedOutputCount: 2 },
          at: '2026-07-28T00:00:11.000Z',
        }),
      ),
    ).toMatchObject({ code: 'invalid_output_summary' })
  })

  it('persists only a bounded Main-owned output-size mismatch error', () => {
    const source = {
      code: 'image_output_size_mismatch',
      message: 'https://provider.example/private?fixture=message-sentinel',
      retryable: true,
      providerCode: 'provider-sentinel',
      endpoint: 'https://provider.example/private?fixture=endpoint-sentinel',
      rawResponse: '{"body":"response-sentinel"}',
      filePath: 'C:\\private\\output.png',
      contentHash: 'f'.repeat(64),
      outputSize: {
        expectedWidth: 1536,
        expectedHeight: 2048,
        actualWidth: 1536,
        actualHeight: 1024,
      },
    }
    const failed = reduceGenerationRun({ ...acceptedRun('image'), status: 'running', artifactIds: [] }, 0, {
      type: 'fail',
      at: '2026-07-28T00:00:10.000Z',
      error: source as unknown as GenerationRunError,
    })

    expect(failed.error).toEqual({
      code: 'image_output_size_mismatch',
      message: 'Image output dimensions do not match the requested output size.',
      retryable: false,
      outputSize: {
        expectedWidth: 1536,
        expectedHeight: 2048,
        actualWidth: 1536,
        actualHeight: 1024,
      },
    })
    expect(JSON.stringify(failed.error)).not.toMatch(
      /message-sentinel|provider-sentinel|endpoint-sentinel|response-sentinel|C:\\private|f{64}/u,
    )

    const invalid = reduceGenerationRun({ ...acceptedRun('image'), status: 'running', artifactIds: [] }, 0, {
      type: 'fail',
      at: '2026-07-28T00:00:10.000Z',
      error: {
        ...source,
        outputSize: { ...source.outputSize, actualWidth: 0 },
      } as unknown as GenerationRunError,
    })
    expect(invalid.error).toEqual({
      code: 'image_output_size_mismatch',
      message: 'Image output dimensions do not match the requested output size.',
      retryable: false,
    })

    const ordinary = reduceGenerationRun({ ...acceptedRun('image'), status: 'running', artifactIds: [] }, 0, {
      type: 'fail',
      at: '2026-07-28T00:00:10.000Z',
      error: {
        code: 'provider_failed',
        message: 'Safe provider failure.',
        retryable: false,
        outputSize: source.outputSize,
      } as GenerationRunError,
    })
    expect(ordinary.error).not.toHaveProperty('outputSize')
  })

  it('keeps provider binding immutable and makes an identical replay idempotent', () => {
    const submitting = runAt('submitting')
    const binding = {
      provider: 'hoodmagic',
      accountScope: 'profile-1',
      providerTaskId: 'provider-task-1',
      boundAt: '2026-07-28T00:00:05.000Z',
    }
    const bound = reduceGenerationRun(submitting, 0, { type: 'bind_provider', binding, at: binding.boundAt })
    expect(reduceGenerationRun(bound, 1, { type: 'bind_provider', binding, at: binding.boundAt })).toBe(bound)
    expect(() =>
      reduceGenerationRun(bound, 1, {
        type: 'bind_provider',
        binding: { ...binding, providerTaskId: 'provider-task-2' },
        at: binding.boundAt,
      }),
    ).toThrowError(/immutable/u)
  })

  it('makes cancellation win a race and rejects a late success', () => {
    const cancelled = reduceGenerationRun(runAt('running'), 0, {
      type: 'cancel',
      reason: 'user',
      at: '2026-07-28T00:00:10.000Z',
    })
    expect(thrownDomainError(() => reduceGenerationRun(cancelled, 1, transitionFor('succeeded')))).toMatchObject({
      code: 'terminal_regression',
    })
  })

  it('rejects cancellation after success and allows explicit artifact enrichment', () => {
    const succeeded = reduceGenerationRun(runAt('finalizing'), 0, transitionFor('succeeded'))
    expect(
      thrownDomainError(() =>
        reduceGenerationRun(succeeded, 1, {
          type: 'cancel',
          reason: 'user',
          at: '2026-07-28T00:00:11.000Z',
        }),
      ),
    ).toMatchObject({ code: 'terminal_regression' })
    expect(
      reduceGenerationRun(succeeded, 1, {
        type: 'artifact_materialized',
        artifactId: 'artifact-2',
        at: '2026-07-28T00:00:11.000Z',
      }).artifactIds,
    ).toEqual(['artifact-1', 'artifact-2'])
  })

  it.each([
    ['accepted', 'resume_prepare'],
    ['preparing', 'resume_prepare'],
    ['prepared', 'resume_submit'],
    ['submitting', 'inspect_unknown_submission'],
    ['submission_unknown', 'inspect_unknown_submission'],
    ['queued', 'reconcile_provider'],
    ['running', 'reconcile_provider'],
    ['finalizing', 'materialize_artifacts'],
    ['succeeded', 'none'],
  ] as const)('derives restart action for %s without retrying paid submission', (status, action) => {
    expect(recoveryActionForRun(status)).toBe(action)
  })
})

it('round-trips successful image parameter evidence with zero failed outputs', () => {
  const evidence = {
    version: 1,
    stage: 'completed',
    intent: { size: '1536x2048' },
    frozen: { size: '1536x2048' },
    sent: { size: '1536x2048', outputFormat: 'png' },
    outputs: [{ outputIndex: 0, source: 'base64', status: 'accepted', width: 1536, height: 2048, format: 'png' }],
  }
  const summary = immutableGenerationRunOutputSummary({ failedOutputCount: 0, parameterEvidence: evidence })
  expect(immutableGenerationRunOutputSummary(JSON.parse(JSON.stringify(summary)))).toEqual(summary)
  expect(summary.parameterEvidence?.outputs[0]).toMatchObject({ width: 1536, height: 2048, status: 'accepted' })
})

it('retains safe image warnings across summary serialization without provider payloads', () => {
  const summary = immutableGenerationRunOutputSummary({
    failedOutputCount: 0,
    warnings: [
      {
        code: 'image_output_size_mismatch',
        message: 'https://private.invalid/key',
        outputIndex: 0,
        outputSize: { expectedWidth: 1536, expectedHeight: 2048, actualWidth: 1370, actualHeight: 1148 },
        endpoint: 'https://private.invalid',
      },
      {
        code: 'image_output_format_mismatch',
        message: 'raw',
        outputIndex: 0,
        outputFormat: { expected: 'png', actual: 'jpeg' },
      },
    ],
  })
  expect(summary.warnings).toHaveLength(2)
  expect(summary.warnings?.[0]).toMatchObject({
    code: 'image_output_size_mismatch',
    outputSize: { actualWidth: 1370, actualHeight: 1148 },
  })
  expect(JSON.stringify(summary)).not.toContain('private')
  expect(immutableGenerationRunOutputSummary(JSON.parse(JSON.stringify(summary)))).toEqual(summary)
})
