import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowAudioResultNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { createWorkflowVideoReconciliationDiagnostic, resolveV2WorkflowAudioReference } from './workflowRunnerSupport'

const run: GenerationRun = {
  id: 'audio-run-1',
  commandId: 'audio-command-1',
  commandFingerprint: 'audio-fingerprint-1',
  workflowId: 'workflow-1',
  nodeId: 'deleted-audio-generator',
  mediaKind: 'audio',
  status: 'succeeded',
  revision: 4,
  submissionSequence: 1,
  inputSnapshot: { text: 'Narrate this.' },
  configurationSnapshot: { model: 'tts-1' },
  submittedBy: 'user',
  expectedNodeRevision: 2,
  artifactIds: ['audio-artifact-1'],
  acceptedAt: '2026-07-28T00:00:00.000Z',
  updatedAt: '2026-07-28T00:00:01.000Z',
  completedAt: '2026-07-28T00:00:01.000Z',
}

const artifact: GenerationArtifact = {
  id: 'audio-artifact-1',
  runId: run.id,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  mediaKind: 'audio',
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-artifact-1' },
  contentIdentity: `sha256:${'a'.repeat(64)}`,
  metadata: { mimeType: 'audio/mpeg' },
  createdAt: '2026-07-28T00:00:01.000Z',
}

const resultNode: WorkflowAudioResultNode = {
  id: 'audio-result-1',
  type: 'audio_result',
  position: { x: 0, y: 0 },
  data: {
    name: 'Pinned narration',
    binding: {
      mode: 'pinned',
      sourceNodeId: run.nodeId,
      runId: run.id,
      artifactId: artifact.id,
    },
  },
}

describe('resolveV2WorkflowAudioReference', () => {
  it('resolves a pinned result from durable run and artifact state after its generator node is deleted', async () => {
    const queries = {
      getRun: vi.fn(async () => run),
      getArtifacts: vi.fn(async () => [artifact]),
      getSelection: vi.fn(async () => undefined),
    }

    await expect(resolveV2WorkflowAudioReference(queries, run.workflowId, resultNode)).resolves.toEqual({
      sourceNodeId: resultNode.id,
      workflowId: run.workflowId,
      runId: run.id,
      artifactId: artifact.id,
      contentIdentity: artifact.contentIdentity,
      resolvedUrl: artifact.locator.kind === 'controlled_local' ? artifact.locator.url : '',
    })
    expect(queries.getSelection).not.toHaveBeenCalled()
  })

  it('rejects a result binding that drifts from the durable artifact identity', async () => {
    const queries = {
      getRun: vi.fn(async () => run),
      getArtifacts: vi.fn(async () => [{ ...artifact, id: 'different-artifact' }]),
      getSelection: vi.fn(async () => undefined),
    }

    await expect(resolveV2WorkflowAudioReference(queries, run.workflowId, resultNode)).rejects.toMatchObject({
      code: 'upstream_output_unavailable',
    })
  })

  it('rejects an artifact that is not committed in the authoritative run artifact list', async () => {
    const queries = {
      getRun: vi.fn(async () => ({ ...run, artifactIds: [] })),
      getArtifacts: vi.fn(async () => [artifact]),
      getSelection: vi.fn(async () => undefined),
    }

    await expect(resolveV2WorkflowAudioReference(queries, run.workflowId, resultNode)).rejects.toMatchObject({
      code: 'upstream_run_required',
    })
    expect(queries.getArtifacts).not.toHaveBeenCalled()
  })
})

describe('createWorkflowVideoReconciliationDiagnostic', () => {
  it('redacts sensitive reconciliation details before they reach the console fallback', () => {
    expect(
      createWorkflowVideoReconciliationDiagnostic({
        apiKey: 'workflow-secret',
        outputUrl: 'https://media.example/video.mp4?signature=workflow-secret',
      }),
    ).toEqual({ apiKey: '[REDACTED]', outputUrl: '[REDACTED_URL]' })
  })
})
