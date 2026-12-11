import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import { describe, expect, it } from 'vitest'
import {
  projectAudioGenerationViews,
  projectImageGenerationView,
  projectTextGenerationView,
  projectVideoGenerationView,
} from './workflowRuntimeProjection'
import { applyWorkflowRuntimeSnapshot, createWorkflowRuntimeState } from './workflowRuntimeState'

const timestamp = '2026-07-28T00:00:00.000Z'

const run = (mediaKind: GenerationRun['mediaKind'], nodeId: string, submissionSequence: number): GenerationRun => ({
  id: `${nodeId}-run-${submissionSequence}`,
  commandId: `${nodeId}-command-${submissionSequence}`,
  commandFingerprint: `${nodeId}-fingerprint-${submissionSequence}`,
  workflowId: 'workflow-runtime-projection',
  nodeId,
  mediaKind,
  status: 'succeeded',
  revision: 2,
  submissionSequence,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 0,
  artifactIds: [`${nodeId}-artifact-${submissionSequence}`],
  acceptedAt: timestamp,
  updatedAt: timestamp,
  completedAt: timestamp,
})

const artifact = (owner: GenerationRun, locator: GenerationArtifact['locator']): GenerationArtifact => ({
  id: owner.artifactIds[0] as string,
  runId: owner.id,
  workflowId: owner.workflowId,
  nodeId: owner.nodeId,
  mediaKind: owner.mediaKind,
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator,
  contentIdentity: `${owner.id}-content`,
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

describe('workflowRuntimeProjection', () => {
  it('retains Main text actions only for the same durable run revision and identity', () => {
    const failed = { ...run('text', 'text-node', 1), status: 'failed' as const }
    const execution = { localActive: false, canCancel: false, canRecoverLocal: true, canQueryProvider: false }
    const previous = { runtimeV2Enabled: true, runs: [{ ...failed, execution }], artifacts: [] }
    const project = (candidate: GenerationRun) => projectTextGenerationView(
      applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(failed.workflowId), {
        workflowId: failed.workflowId, documentProjection: { id: failed.workflowId },
        runs: [candidate], artifacts: [], selections: [], lastSequence: 1,
      }), failed.nodeId, previous,
    )

    expect(project(failed).runs[0]?.execution).toEqual(execution)
    expect(project({ ...failed, revision: failed.revision + 1 }).runs[0]?.execution).toBeUndefined()
    expect(project({ ...failed, commandId: 'different-command' }).runs[0]?.execution).toBeUndefined()
    expect(project({ ...failed, status: 'succeeded' }).runs[0]?.execution).toBeUndefined()
    expect(project({ ...failed, updatedAt: '2026-07-28T00:00:01.000Z' }).runs[0]?.execution).toBeUndefined()
    expect(project({ ...failed, id: 'different-run' }).runs[0]?.execution).toBeUndefined()
    expect(project({ ...failed, execution: { ...execution, canRecoverLocal: false } }).runs[0]?.execution)
      .toEqual({ ...execution, canRecoverLocal: false })
    expect(projectTextGenerationView(
      applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(failed.workflowId), {
        workflowId: failed.workflowId, documentProjection: { id: failed.workflowId },
        runs: [failed], artifacts: [], selections: [], lastSequence: 1,
      }), failed.nodeId,
    ).runs[0]?.execution).toBeUndefined()
  })

  it('projects ordered image runs, artifacts, and the active selection without another query', () => {
    const older = run('image', 'image-node', 1)
    const newer = run('image', 'image-node', 2)
    const olderArtifact = artifact(older, { kind: 'controlled_local', url: 'hoodmagic-image://artifact/older' })
    const newerArtifact = artifact(newer, { kind: 'controlled_local', url: 'hoodmagic-image://artifact/newer' })
    const selected = selection(newer, newerArtifact)
    const state = applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(older.workflowId), {
      workflowId: older.workflowId,
      documentProjection: { id: older.workflowId },
      runs: [older, newer],
      artifacts: [olderArtifact, newerArtifact],
      selections: [selected],
      lastSequence: 8,
    })

    const view = projectImageGenerationView(state, older.nodeId)

    expect(view.runs.map((candidate) => candidate.id)).toEqual([newer.id, older.id])
    expect(view.artifacts).toEqual([olderArtifact, newerArtifact])
    expect(view.selection).toEqual(selected)
    expect(view.activeArtifact).toEqual(newerArtifact)
  })

  it('uses inline text immediately and preserves blob-backed text only for the same selection', () => {
    const textRun = run('text', 'text-node', 1)
    const inlineArtifact = artifact(textRun, { kind: 'inline_text', text: 'durable inline text' })
    const inlineSelection = selection(textRun, inlineArtifact)
    const inlineState = applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(textRun.workflowId), {
      workflowId: textRun.workflowId,
      documentProjection: { id: textRun.workflowId },
      runs: [textRun],
      artifacts: [inlineArtifact],
      selections: [inlineSelection],
      lastSequence: 1,
    })
    expect(projectTextGenerationView(inlineState, textRun.nodeId).activeText).toBe('durable inline text')

    const blobArtifact = {
      ...inlineArtifact,
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://text/blob' },
    } as const
    const blobState = applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(textRun.workflowId), {
      workflowId: textRun.workflowId,
      documentProjection: { id: textRun.workflowId },
      runs: [textRun],
      artifacts: [blobArtifact],
      selections: [inlineSelection],
      lastSequence: 2,
    })
    expect(
      projectTextGenerationView(blobState, textRun.nodeId, {
        runtimeV2Enabled: true,
        runs: [textRun],
        artifacts: [blobArtifact],
        selection: inlineSelection,
        activeText: 'loaded blob text',
      }).activeText,
    ).toBe('loaded blob text')
    expect(
      projectTextGenerationView(blobState, textRun.nodeId, {
        runtimeV2Enabled: true,
        runs: [textRun],
        artifacts: [blobArtifact],
        selection: { ...inlineSelection, artifactId: 'previous-artifact' },
        activeText: 'stale text',
      }).activeText,
    ).toBeUndefined()
  })

  it('projects audio nodes independently and retains an empty known node view', () => {
    const audioRun = run('audio', 'audio-node', 1)
    const audioArtifact = artifact(audioRun, { kind: 'controlled_local', url: 'hoodmagic-media://audio/result' })
    const selected = selection(audioRun, audioArtifact)
    const state = applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(audioRun.workflowId), {
      workflowId: audioRun.workflowId,
      documentProjection: { id: audioRun.workflowId },
      runs: [audioRun],
      artifacts: [audioArtifact],
      selections: [selected],
      lastSequence: 4,
    })

    const views = projectAudioGenerationViews(
      state,
      new Map([['empty-audio-node', { runtimeV2Enabled: true, runs: [], artifacts: [], stale: true }]]),
    )

    expect(views.get(audioRun.nodeId)?.activeArtifact).toEqual(audioArtifact)
    expect(views.get('empty-audio-node')).toMatchObject({ runs: [], artifacts: [], stale: true })
  })

  it('projects ordered video runs and the selected local artifact without another IPC query', () => {
    const older = run('video', 'video-node', 1)
    const newer = run('video', 'video-node', 2)
    const olderArtifact = artifact(older, { kind: 'remote_reference', url: 'https://media.example/older.mp4' })
    const newerArtifact = artifact(newer, { kind: 'controlled_local', url: 'hoodmagic-video://artifact/newer' })
    const selected = selection(newer, newerArtifact)
    const state = applyWorkflowRuntimeSnapshot(createWorkflowRuntimeState(older.workflowId), {
      workflowId: older.workflowId,
      documentProjection: { id: older.workflowId },
      runs: [older, newer],
      artifacts: [olderArtifact, newerArtifact],
      selections: [selected],
      lastSequence: 9,
    })

    const view = projectVideoGenerationView(state, older.nodeId)

    expect(view.runs.map((candidate) => candidate.id)).toEqual([newer.id, older.id])
    expect(view.artifacts).toEqual([olderArtifact, newerArtifact])
    expect(view.activeArtifact).toEqual(newerArtifact)
    expect(view.selection).toEqual(selected)
  })
})
