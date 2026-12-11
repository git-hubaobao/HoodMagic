import { describe, expect, it } from 'vitest'
import {
  applySuccessfulWorkflowOutputs,
  choosePrimaryWorkflowOutput,
  createAutoWorkflowSelection,
  markWorkflowSelectionMissing,
  migrateWorkflowEdgeBinding,
  pinWorkflowOutput,
  resolveWorkflowEdgeBinding,
  type WorkflowOutputCandidate,
} from './workflowSelection'

const candidate = (overrides: Partial<WorkflowOutputCandidate> = {}): WorkflowOutputCandidate => ({
  runId: 'run-1',
  artifactId: 'artifact-1',
  status: 'succeeded',
  acceptedAt: '2026-07-28T00:00:00.000Z',
  submissionSequence: 1,
  outputIndex: 0,
  resolvable: true,
  ...overrides,
})

describe('workflow output selection', () => {
  it('auto-selects the latest submitted successful run', () => {
    const first = applySuccessfulWorkflowOutputs(createAutoWorkflowSelection(), [candidate()])
    const second = applySuccessfulWorkflowOutputs(first, [
      candidate({
        runId: 'run-2',
        artifactId: 'artifact-2',
        acceptedAt: '2026-07-28T00:00:01.000Z',
        submissionSequence: 2,
      }),
    ])
    expect(second).toMatchObject({ runId: 'run-2', artifactId: 'artifact-2', availability: 'available' })
  })

  it('does not let a late completion replace a newer submitted run', () => {
    const newer = applySuccessfulWorkflowOutputs(createAutoWorkflowSelection(), [
      candidate({
        runId: 'run-2',
        artifactId: 'artifact-2',
        acceptedAt: '2026-07-28T00:00:01.000Z',
        submissionSequence: 2,
      }),
    ])
    expect(applySuccessfulWorkflowOutputs(newer, [candidate()])).toEqual(newer)
  })

  it('keeps a pinned selection and reports a newer version', () => {
    const pinned = pinWorkflowOutput(candidate())
    expect(pinned).toBeDefined()
    if (!pinned) throw new Error('expected a pinned selection')
    expect(
      applySuccessfulWorkflowOutputs(pinned, [
        candidate({ runId: 'run-2', artifactId: 'artifact-2', submissionSequence: 2 }),
      ]),
    ).toMatchObject({ runId: 'run-1', artifactId: 'artifact-1', hasNewerVersion: true })
  })

  it.each(['failed', 'cancelled', 'queued', 'running'] as const)('does not select a %s run', (status) => {
    expect(pinWorkflowOutput(candidate({ status }))).toBeUndefined()
    expect(applySuccessfulWorkflowOutputs(createAutoWorkflowSelection(), [candidate({ status })])).toEqual(
      createAutoWorkflowSelection(),
    )
  })

  it('enters missing state without silently choosing another artifact', () => {
    const selected = applySuccessfulWorkflowOutputs(createAutoWorkflowSelection(), [candidate()])
    expect(markWorkflowSelectionMissing(selected, 'artifact-1')).toMatchObject({
      artifactId: 'artifact-1',
      availability: 'missing',
    })
  })

  it('chooses explicit primary before stable output index', () => {
    expect(
      choosePrimaryWorkflowOutput([
        candidate({ artifactId: 'artifact-0', outputIndex: 0 }),
        candidate({ artifactId: 'artifact-1', outputIndex: 1, isPrimary: true }),
      ])?.artifactId,
    ).toBe('artifact-1')
  })

  it('chooses the latest run before applying primary output preference', () => {
    expect(
      choosePrimaryWorkflowOutput([
        candidate({ artifactId: 'old-primary', isPrimary: true }),
        candidate({
          runId: 'run-2',
          artifactId: 'new-index-zero',
          acceptedAt: '2026-07-28T00:00:01.000Z',
          submissionSequence: 2,
        }),
      ])?.artifactId,
    ).toBe('new-index-zero')
  })

  it('compares legacy selections without sequence by accepted time', () => {
    const { submissionSequence: _submissionSequence, ...legacyCandidate } = candidate({
      acceptedAt: '2026-07-28T00:00:00.000Z',
    })
    const legacy = applySuccessfulWorkflowOutputs(createAutoWorkflowSelection(), [legacyCandidate])
    const next = applySuccessfulWorkflowOutputs(legacy, [
      candidate({
        runId: 'run-2',
        artifactId: 'artifact-2',
        acceptedAt: '2026-07-28T00:00:01.000Z',
        submissionSequence: 2,
      }),
    ])
    expect(next.runId).toBe('run-2')
  })

  it('uses accepted time for pinned legacy ordering when either submission sequence is absent', () => {
    const { submissionSequence: _submissionSequence, ...legacyCandidate } = candidate({
      acceptedAt: '2026-07-28T00:00:02.000Z',
    })
    const pinned = pinWorkflowOutput(legacyCandidate)
    expect(pinned).toBeDefined()
    if (!pinned) throw new Error('expected legacy candidate to be pinnable')

    expect(
      applySuccessfulWorkflowOutputs(pinned, [
        candidate({
          runId: 'run-older',
          artifactId: 'artifact-older',
          acceptedAt: '2026-07-28T00:00:01.000Z',
          submissionSequence: 9,
        }),
      ]).hasNewerVersion,
    ).toBe(false)
    expect(
      applySuccessfulWorkflowOutputs(pinned, [
        candidate({
          runId: 'run-newer',
          artifactId: 'artifact-newer',
          acceptedAt: '2026-07-28T00:00:03.000Z',
          submissionSequence: 1,
        }),
      ]).hasNewerVersion,
    ).toBe(true)
  })
})

describe('workflow edge binding', () => {
  it('migrates an existing edge to follow active selection', () => {
    expect(migrateWorkflowEdgeBinding('source-1')).toEqual({
      mode: 'follow_active',
      sourceNodeId: 'source-1',
    })
  })

  it('resolves follow_active through the current immutable candidate', () => {
    const output = candidate()
    const selection = applySuccessfulWorkflowOutputs(createAutoWorkflowSelection(), [output])
    expect(
      resolveWorkflowEdgeBinding({ mode: 'follow_active', sourceNodeId: 'source-1' }, selection, [output]),
    ).toEqual(output)
  })

  it('resolves pinned binding independently of later active selection', () => {
    const pinned = candidate()
    const latest = candidate({ runId: 'run-2', artifactId: 'artifact-2', submissionSequence: 2 })
    const latestSelection = applySuccessfulWorkflowOutputs(createAutoWorkflowSelection(), [latest])
    expect(
      resolveWorkflowEdgeBinding(
        {
          mode: 'pinned',
          sourceNodeId: 'source-1',
          runId: pinned.runId,
          artifactId: pinned.artifactId,
        },
        latestSelection,
        [pinned, latest],
      ),
    ).toEqual(pinned)
  })

  it('requires the pinned content identity when one is persisted', () => {
    const pinned = candidate({ contentIdentity: 'sha256:pinned-content' })
    const replacement = candidate({ artifactId: 'artifact-replacement', contentIdentity: 'sha256:replacement-content' })
    expect(
      resolveWorkflowEdgeBinding(
        {
          mode: 'pinned',
          sourceNodeId: 'source-1',
          runId: pinned.runId,
          artifactId: pinned.artifactId,
          contentIdentity: 'sha256:pinned-content',
        },
        undefined,
        [replacement],
      ),
    ).toBeUndefined()
    expect(
      resolveWorkflowEdgeBinding(
        {
          mode: 'pinned',
          sourceNodeId: 'source-1',
          runId: pinned.runId,
          artifactId: pinned.artifactId,
          contentIdentity: 'sha256:pinned-content',
        },
        undefined,
        [pinned],
      ),
    ).toEqual(pinned)
  })
})
