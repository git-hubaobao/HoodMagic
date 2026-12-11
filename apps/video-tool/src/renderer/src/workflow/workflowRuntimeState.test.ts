import type { GenerationArtifact, GenerationRun, GenerationSelection, JsonObject } from '@hoodmagic/generation-core'
import { describe, expect, it } from 'vitest'

import type {
  WorkflowEventBatchDto,
  WorkflowRuntimeEventEnvelope,
  WorkflowRuntimeSnapshotDto,
} from '../../../shared/ipc/workflowRuntime'
import {
  applyWorkflowRuntimeBatch,
  applyWorkflowRuntimeSnapshot,
  createWorkflowRuntimeState,
  selectWorkflowRuntimeArtifact,
  selectWorkflowRuntimeNodeRuns,
  selectWorkflowRuntimeRun,
  selectWorkflowRuntimeSelection,
} from './workflowRuntimeState'

const timestamp = '2026-07-28T00:00:00.000Z'

const run = (workflowId: string, id = `${workflowId}-run`, overrides: Partial<GenerationRun> = {}): GenerationRun => ({
  id,
  commandId: `${id}-command`,
  commandFingerprint: `${id}-fingerprint`,
  workflowId,
  nodeId: `${workflowId}-node`,
  mediaKind: 'image',
  status: 'accepted',
  revision: 0,
  submissionSequence: 0,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 0,
  artifactIds: [],
  acceptedAt: timestamp,
  updatedAt: timestamp,
  ...overrides,
})

const artifact = (owner: GenerationRun, id = `${owner.id}-artifact`): GenerationArtifact => ({
  id,
  runId: owner.id,
  workflowId: owner.workflowId,
  nodeId: owner.nodeId,
  mediaKind: owner.mediaKind,
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/${id}` },
  contentIdentity: `${id}-content`,
  metadata: {},
  createdAt: timestamp,
  remoteAssetLinks: [],
})

const selection = (owner: GenerationRun, output: GenerationArtifact): GenerationSelection => ({
  id: `${owner.nodeId}-selection`,
  workflowId: owner.workflowId,
  nodeId: owner.nodeId,
  policy: 'auto_latest_success',
  availability: 'available',
  revision: 1,
  hasNewerVersion: false,
  runId: owner.id,
  artifactId: output.id,
  submissionSequence: owner.submissionSequence,
  acceptedAt: owner.acceptedAt,
  updatedAt: timestamp,
})

const snapshot = (
  workflowId: string,
  values: Readonly<{
    runs?: readonly GenerationRun[]
    artifacts?: readonly GenerationArtifact[]
    selections?: readonly GenerationSelection[]
    lastSequence?: number
    documentProjection?: JsonObject
  }> = {},
): WorkflowRuntimeSnapshotDto => ({
  workflowId,
  documentProjection: values.documentProjection ?? { id: workflowId, revision: 0 },
  runs: values.runs ?? [],
  artifacts: values.artifacts ?? [],
  selections: values.selections ?? [],
  lastSequence: values.lastSequence ?? 0,
})

const event = (
  workflowId: string,
  workflowSequence: number,
  type: WorkflowRuntimeEventEnvelope['type'],
  payload: JsonObject,
  overrides: Partial<WorkflowRuntimeEventEnvelope> = {},
): WorkflowRuntimeEventEnvelope => ({
  eventId: `${workflowId}-event-${workflowSequence}`,
  workflowId,
  nodeId: `${workflowId}-node`,
  runId: `${workflowId}-run`,
  type,
  revision: workflowSequence,
  occurredAt: timestamp,
  correlationId: `${workflowId}-correlation`,
  payload,
  workflowSequence,
  runSequence: workflowSequence,
  persistedAt: timestamp,
  ...overrides,
})

const batch = (
  workflowId: string,
  fromSequence: number,
  events: readonly WorkflowRuntimeEventEnvelope[],
  overrides: Partial<WorkflowEventBatchDto> = {},
): WorkflowEventBatchDto => ({
  subscriptionToken: `${workflowId}-token`,
  workflowId,
  fromSequence,
  toSequence: events.at(-1)?.workflowSequence ?? fromSequence,
  events,
  resyncRequired: false,
  ...overrides,
})

describe('workflowRuntimeState', () => {
  it('normalizes an atomic snapshot and exposes stable canonical selectors', () => {
    const workflowId = 'workflow-normalized'
    const currentRun = run(workflowId)
    const currentArtifact = artifact(currentRun)
    const currentSelection = selection(currentRun, currentArtifact)
    const state = applyWorkflowRuntimeSnapshot(
      createWorkflowRuntimeState(workflowId),
      snapshot(workflowId, {
        runs: [currentRun],
        artifacts: [currentArtifact],
        selections: [currentSelection],
        lastSequence: 7,
      }),
    )

    expect(state.status).toBe('ready')
    expect(state.lastSequence).toBe(7)
    expect(selectWorkflowRuntimeRun(state, currentRun.id)).toEqual(currentRun)
    expect(selectWorkflowRuntimeArtifact(state, currentArtifact.id)).toEqual(currentArtifact)
    expect(selectWorkflowRuntimeSelection(state, currentRun.nodeId)).toEqual(currentSelection)
    expect(selectWorkflowRuntimeNodeRuns(state, currentRun.nodeId)).toEqual([currentRun])
  })

  it('rejects duplicate canonical identities instead of silently overwriting them', () => {
    const workflowId = 'workflow-duplicate'
    const currentRun = run(workflowId)
    expect(() =>
      applyWorkflowRuntimeSnapshot(
        createWorkflowRuntimeState(workflowId),
        snapshot(workflowId, { runs: [currentRun, { ...currentRun, status: 'running' }] }),
      ),
    ).toThrow('duplicate run identity')
  })

  it('applies complete run, artifact, and selection projections in strict sequence', () => {
    const workflowId = 'workflow-projection'
    const accepted = run(workflowId)
    const output = artifact(accepted)
    const succeeded = run(workflowId, accepted.id, {
      status: 'succeeded',
      revision: 3,
      artifactIds: [output.id],
      completedAt: timestamp,
    })
    const selected = selection(succeeded, output)
    const events = [
      event(workflowId, 1, 'run.accepted', { run: accepted }),
      event(workflowId, 2, 'artifact.created', { artifact: output, run: succeeded }),
      event(workflowId, 3, 'selection.updated', { selection: selected, run: succeeded }),
    ]

    const result = applyWorkflowRuntimeBatch(
      applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(workflowId), snapshot(workflowId)),
      batch(workflowId, 0, events),
    )

    expect(result).toMatchObject({ appliedEvents: 3, resyncRequired: false })
    expect(result.state.lastSequence).toBe(3)
    expect(selectWorkflowRuntimeRun(result.state, succeeded.id)?.status).toBe('succeeded')
    expect(selectWorkflowRuntimeArtifact(result.state, output.id)).toEqual(output)
    expect(selectWorkflowRuntimeSelection(result.state, accepted.nodeId)).toEqual(selected)
  })

  it('is idempotent for duplicate and overlapping replay batches', () => {
    const workflowId = 'workflow-replay'
    const accepted = run(workflowId)
    const first = event(workflowId, 1, 'run.accepted', { run: accepted })
    const running = run(workflowId, accepted.id, { status: 'running', revision: 2 })
    const second = event(workflowId, 2, 'run.status_changed', { run: running, status: 'running' })
    const initial = applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(workflowId), snapshot(workflowId))
    const once = applyWorkflowRuntimeBatch(initial, batch(workflowId, 0, [first]))
    const duplicate = applyWorkflowRuntimeBatch(once.state, batch(workflowId, 0, [first]))
    const overlap = applyWorkflowRuntimeBatch(duplicate.state, batch(workflowId, 0, [first, second]))

    expect(duplicate).toMatchObject({ state: once.state, appliedEvents: 0, resyncRequired: false })
    expect(overlap).toMatchObject({ appliedEvents: 1, resyncRequired: false })
    expect(overlap.state.lastSequence).toBe(2)
    expect(selectWorkflowRuntimeRun(overlap.state, accepted.id)?.status).toBe('running')
  })

  it('advances the workflow cursor without regressing a newer run revision', () => {
    const workflowId = 'workflow-stale-run'
    const running = run(workflowId, `${workflowId}-run`, { status: 'running', revision: 4 })
    const stale = run(workflowId, running.id, { status: 'accepted', revision: 1 })
    const state = applyWorkflowRuntimeSnapshot(
      createWorkflowRuntimeState(workflowId),
      snapshot(workflowId, { runs: [running], lastSequence: 8 }),
    )

    const result = applyWorkflowRuntimeBatch(
      state,
      batch(workflowId, 8, [event(workflowId, 9, 'run.accepted', { run: stale }, { revision: stale.revision })]),
    )

    expect(result).toMatchObject({ appliedEvents: 1, resyncRequired: false })
    expect(result.state.lastSequence).toBe(9)
    expect(selectWorkflowRuntimeRun(result.state, running.id)).toEqual(running)
  })

  it('retains the safe partial-output count from an unprojected terminal event', () => {
    const workflowId = 'workflow-partial-output'
    const accepted = run(workflowId)
    const initial = applyWorkflowRuntimeSnapshot(
      createWorkflowRuntimeState(workflowId),
      snapshot(workflowId, { runs: [accepted] }),
    )

    const result = applyWorkflowRuntimeBatch(
      initial,
      batch(workflowId, 0, [
        event(workflowId, 1, 'run.status_changed', { status: 'finalizing', failedOutputCount: 2 }),
        event(workflowId, 2, 'run.succeeded', { artifactCount: 1, failedOutputCount: 2 }),
      ]),
    )

    expect(result).toMatchObject({ appliedEvents: 2, resyncRequired: false })
    expect(selectWorkflowRuntimeRun(result.state, accepted.id)).toMatchObject({
      status: 'succeeded',
      outputSummary: { failedOutputCount: 2 },
    })
  })

  it('projects an enriched image-output mismatch failure without replacing the existing selection', () => {
    const workflowId = 'workflow-image-output-mismatch'
    const accepted = run(workflowId)
    const output = artifact(accepted)
    const selected = selection(accepted, output)
    const failed = run(workflowId, accepted.id, {
      status: 'failed',
      revision: 2,
      updatedAt: '2026-07-28T00:00:02.000Z',
      completedAt: '2026-07-28T00:00:02.000Z',
      error: {
        code: 'image_output_size_mismatch',
        message: 'Image output dimensions do not match the requested output size.',
        retryable: false,
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      },
    })
    const initial = applyWorkflowRuntimeSnapshot(
      createWorkflowRuntimeState(workflowId),
      snapshot(workflowId, {
        runs: [accepted],
        artifacts: [output],
        selections: [selected],
        lastSequence: 4,
      }),
    )

    const result = applyWorkflowRuntimeBatch(
      initial,
      batch(workflowId, 4, [
        event(
          workflowId,
          5,
          'run.failed',
          {
            code: 'image_output_size_mismatch',
            retryable: false,
            run: failed,
          },
          { revision: failed.revision, occurredAt: failed.updatedAt },
        ),
      ]),
    )

    expect(result).toMatchObject({ appliedEvents: 1, resyncRequired: false })
    expect(selectWorkflowRuntimeRun(result.state, accepted.id)).toMatchObject({
      status: 'failed',
      error: {
        code: 'image_output_size_mismatch',
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      },
    })
    expect(selectWorkflowRuntimeSelection(result.state, accepted.nodeId)).toEqual(selected)
  })

  it('detects cursor gaps, workflow mismatch, and explicit Main resync without mutating state', () => {
    const workflowId = 'workflow-gap'
    const state = applyWorkflowRuntimeSnapshot(
      createWorkflowRuntimeState(workflowId),
      snapshot(workflowId, { lastSequence: 3 }),
    )
    const gap = applyWorkflowRuntimeBatch(state, batch(workflowId, 4, [event(workflowId, 5, 'run.progressed', {})]))
    const mismatch = applyWorkflowRuntimeBatch(
      state,
      batch('workflow-other', 3, [event('workflow-other', 4, 'run.progressed', {})]),
    )
    const resync = applyWorkflowRuntimeBatch(state, {
      subscriptionToken: 'token',
      workflowId,
      fromSequence: 3,
      toSequence: 3,
      events: [],
      resyncRequired: true,
    })

    expect(gap).toMatchObject({ state, resyncRequired: true, reason: 'cursor_gap' })
    expect(mismatch).toMatchObject({ state, resyncRequired: true, reason: 'workflow_mismatch' })
    expect(resync).toMatchObject({ state, resyncRequired: true, reason: 'main_requested' })
  })

  it('advances a continuous cursor but requests one snapshot when an event omits its canonical artifact', () => {
    const workflowId = 'workflow-incomplete'
    const accepted = run(workflowId)
    const initial = applyWorkflowRuntimeSnapshot(
      createWorkflowRuntimeState(workflowId),
      snapshot(workflowId, { runs: [accepted] }),
    )
    const result = applyWorkflowRuntimeBatch(
      initial,
      batch(workflowId, 0, [event(workflowId, 1, 'artifact.materialized', { artifactId: 'artifact-missing' })]),
    )

    expect(result).toMatchObject({
      appliedEvents: 1,
      resyncRequired: true,
      reason: 'projection_incomplete',
    })
    expect(result.state.lastSequence).toBe(1)
    expect(selectWorkflowRuntimeRun(result.state, accepted.id)?.artifactIds).toEqual(['artifact-missing'])
    expect(selectWorkflowRuntimeArtifact(result.state, 'artifact-missing')).toBeUndefined()
  })
})
