import { describe, expect, it } from 'vitest'
import {
  compileBoundInputSnapshot,
  followActiveBinding,
  resolveWorkflowEdgeBinding,
  selectionChangeEffect,
  type WorkflowEdgeBinding,
} from '../binding'
import { createGenerationSelection, type GenerationSelectionCandidate } from '../selection'
import { chooseLatestSuccessfulOutput, reduceGenerationSelection } from './selectionReducer'

const selection = () =>
  createGenerationSelection('workflow-1', 'node-1', {
    clock: { now: () => '2026-07-28T00:00:00.000Z' },
    ids: { nextId: () => 'selection-1' },
  })

const candidate = (overrides: Partial<GenerationSelectionCandidate> = {}): GenerationSelectionCandidate => ({
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  runId: 'run-1',
  artifactId: 'artifact-1',
  runStatus: 'succeeded',
  submissionSequence: 1,
  acceptedAt: '2026-07-28T00:00:01.000Z',
  outputIndex: 0,
  role: 'primary',
  isPrimary: true,
  resolvable: true,
  ...overrides,
})

const observe = (current = selection(), candidates = [candidate()]) =>
  reduceGenerationSelection(current, current.revision, {
    type: 'successful_outputs_observed',
    candidates,
    at: '2026-07-28T00:00:10.000Z',
  })

describe('generation selection reducer', () => {
  it('auto-selects the latest submitted successful run, not the latest completion callback', () => {
    const newer = candidate({
      runId: 'run-2',
      artifactId: 'artifact-2',
      submissionSequence: 2,
      acceptedAt: '2026-07-28T00:00:02.000Z',
    })
    const selected = observe(selection(), [newer])
    expect(observe(selected, [candidate()])).toBe(selected)
    expect(selected).toMatchObject({ runId: 'run-2', artifactId: 'artifact-2', availability: 'available' })
  })

  it('chooses primary output only within the latest submitted run', () => {
    const olderPrimary = candidate({ runId: 'run-1', artifactId: 'older-primary', isPrimary: true })
    const latestIndexZero = candidate({
      runId: 'run-2',
      artifactId: 'latest-zero',
      submissionSequence: 2,
      isPrimary: false,
    })
    const latestPrimary = candidate({
      runId: 'run-2',
      artifactId: 'latest-primary',
      submissionSequence: 2,
      outputIndex: 1,
      isPrimary: true,
    })
    expect(chooseLatestSuccessfulOutput(selection(), [olderPrimary, latestIndexZero, latestPrimary])?.artifactId).toBe(
      'latest-primary',
    )
  })

  it.each(['accepted', 'preparing', 'submitting', 'queued', 'running', 'failed', 'cancelled', 'interrupted'] as const)(
    'does not select %s output',
    (runStatus) => {
      expect(observe(selection(), [candidate({ runStatus })])).toEqual(selection())
      expect(() =>
        reduceGenerationSelection(selection(), 0, {
          type: 'pin_output',
          candidate: candidate({ runStatus }),
          at: '2026-07-28T00:00:10.000Z',
        }),
      ).toThrowError(/succeeded/u)
    },
  )

  it('keeps a pinned selection stable and reports a newer submitted version', () => {
    const pinned = reduceGenerationSelection(selection(), 0, {
      type: 'pin_output',
      candidate: candidate(),
      at: '2026-07-28T00:00:03.000Z',
    })
    const updated = observe(pinned, [candidate({ runId: 'run-2', artifactId: 'artifact-2', submissionSequence: 2 })])
    expect(updated).toMatchObject({
      policy: 'pinned',
      runId: 'run-1',
      artifactId: 'artifact-1',
      hasNewerVersion: true,
    })
  })

  it('retains the previous available image when a newer submission fails', () => {
    const previous = observe()
    const failed = candidate({
      runId: 'run-failed',
      artifactId: 'artifact-failed',
      submissionSequence: 2,
      runStatus: 'failed',
    })
    expect(observe(previous, [candidate(), failed])).toBe(previous)
    expect(observe(previous, [failed])).toBe(previous)
    expect(previous).toMatchObject({ runId: 'run-1', artifactId: 'artifact-1', availability: 'available' })
  })

  it('marks a missing artifact without silently selecting another version', () => {
    const selected = observe()
    const missing = reduceGenerationSelection(selected, 1, {
      type: 'artifact_missing',
      artifactId: 'artifact-1',
      at: '2026-07-28T00:00:11.000Z',
    })
    expect(missing).toMatchObject({ artifactId: 'artifact-1', availability: 'missing' })
    expect(observe(missing, [candidate({ runId: 'run-0', artifactId: 'artifact-0', submissionSequence: 0 })])).toBe(
      missing,
    )
    const resumed = reduceGenerationSelection(missing, missing.revision, {
      type: 'resume_auto',
      at: '2026-07-28T00:00:12.000Z',
    })
    expect(resumed).toMatchObject({ policy: 'auto_latest_success', availability: 'none' })
    expect(resumed).not.toHaveProperty('runId')
    expect(resumed).not.toHaveProperty('artifactId')
  })

  it('explicitly clears a selected uploaded output without invoking resume_auto semantics', () => {
    const selected = observe()
    const cleared = reduceGenerationSelection(selected, selected.revision, {
      type: 'clear_output',
      at: '2026-07-28T00:00:12.000Z',
    })
    expect(cleared).toMatchObject({
      policy: 'auto_latest_success',
      availability: 'none',
      hasNewerVersion: false,
      revision: selected.revision + 1,
    })
    expect(cleared).not.toHaveProperty('runId')
    expect(cleared).not.toHaveProperty('artifactId')
  })

  it('rejects cross-node pinning and stale selection revisions', () => {
    expect(() =>
      reduceGenerationSelection(selection(), 0, {
        type: 'pin_output',
        candidate: candidate({ nodeId: 'node-2' }),
        at: '2026-07-28T00:00:03.000Z',
      }),
    ).toThrowError(/another workflow or node/u)
    expect(() =>
      reduceGenerationSelection(selection(), 4, {
        type: 'successful_outputs_observed',
        candidates: [candidate()],
        at: '2026-07-28T00:00:03.000Z',
      }),
    ).toThrowError(/revision/u)
  })
})

describe('workflow generation bindings', () => {
  it('resolves follow-active and pinned bindings from succeeded artifacts only', () => {
    const active = observe()
    expect(resolveWorkflowEdgeBinding('workflow-1', followActiveBinding('node-1'), active, [candidate()])).toEqual(
      candidate(),
    )
    const pinned: WorkflowEdgeBinding = {
      mode: 'pinned',
      sourceNodeId: 'node-1',
      runId: 'run-1',
      artifactId: 'artifact-1',
    }
    expect(resolveWorkflowEdgeBinding('workflow-1', pinned, undefined, [candidate()])).toEqual(candidate())
    expect(resolveWorkflowEdgeBinding('workflow-2', pinned, undefined, [candidate()])).toBeUndefined()
  })

  it('compiles an immutable input snapshot that later selection changes cannot mutate', () => {
    const first = observe()
    const snapshot = compileBoundInputSnapshot('workflow-1', followActiveBinding('node-1'), first, [candidate()], {
      'artifact-1': 'sha256:first',
    })
    const secondCandidate = candidate({
      runId: 'run-2',
      artifactId: 'artifact-2',
      submissionSequence: 2,
    })
    const second = observe(first, [secondCandidate])
    expect(second.artifactId).toBe('artifact-2')
    expect(snapshot).toEqual({
      sourceNodeId: 'node-1',
      sourceRunId: 'run-1',
      artifactId: 'artifact-1',
      contentIdentity: 'sha256:first',
      role: 'primary',
    })
    expect(Object.isFrozen(snapshot)).toBe(true)
  })

  it('marks downstream stale without scheduling paid work', () => {
    expect(selectionChangeEffect()).toEqual({ downstreamState: 'stale', shouldAutoRun: false })
  })
})
