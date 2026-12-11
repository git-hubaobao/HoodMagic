import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'

import type { VideoToolSessionState } from '../../../shared/video'
import { loadVideoGenerationHistory } from './videoGenerationHistoryLoader'

const run = (id: string, workflowId: string, acceptedAt: string): GenerationRun =>
  ({ id, workflowId, mediaKind: 'video', acceptedAt }) as GenerationRun

const artifact = (id: string, runId: string, createdAt: string): GenerationArtifact =>
  ({ id, runId, mediaKind: 'video', createdAt, outputIndex: 0 }) as GenerationArtifact

describe('loadVideoGenerationHistory', () => {
  it('includes persisted audio failures and artifacts without requiring model configuration', async () => {
    const audioRun = { ...run('audio-run', 'workflow-a', '2026-09-23T00:00:00.000Z'), mediaKind: 'audio',
      error: { code: 'audio_result_download_failed', recoveryAvailable: true } }
    const audioArtifact = { ...artifact('audio-artifact', 'audio-run', '2026-09-23T00:00:00.000Z'), mediaKind: 'audio' }
    const result = await loadVideoGenerationHistory({ getWorkflowForCanvasItem: async () => ({ id: 'workflow-a' }),
      getWorkflowRuntimeSnapshot: async () => ({ runs: [audioRun], artifacts: [audioArtifact] }) } as never,
      { workspaceItems: [{ id: 'canvas-a', kind: 'canvas' }] } as never)
    expect(result.runs).toEqual([audioRun]); expect(result.artifacts).toEqual([audioArtifact])
  })
  it('loads every Canvas workflow, deduplicates stable IDs, and keeps image and video V2 records', async () => {
    const sharedRun = run('run-shared', 'workflow-a', '2026-08-04T02:00:00.000Z')
    const olderRun = run('run-older', 'workflow-b', '2026-08-04T01:00:00.000Z')
    const sharedArtifact = artifact('artifact-shared', sharedRun.id, '2026-08-04T02:01:00.000Z')
    const getWorkflowForCanvasItem = vi.fn(async (itemId: string) => ({ id: `workflow-${itemId.slice(-1)}` }))
    const getWorkflowRuntimeSnapshot = vi.fn(async ({ workflowId }: { workflowId: string }) => ({
      runs:
        workflowId === 'workflow-a'
          ? [sharedRun, { ...sharedRun, id: 'image-run', mediaKind: 'image' }]
          : [olderRun, sharedRun],
      artifacts:
        workflowId === 'workflow-a'
          ? [sharedArtifact, { ...sharedArtifact, id: 'image-artifact', mediaKind: 'image' }]
          : [sharedArtifact],
    }))
    const session = {
      workspaceItems: [
        { id: 'canvas-a', kind: 'canvas' },
        { id: 'chat-a', kind: 'chat' },
        { id: 'canvas-b', kind: 'canvas' },
      ],
    } as VideoToolSessionState

    const result = await loadVideoGenerationHistory(
      { getWorkflowForCanvasItem, getWorkflowRuntimeSnapshot } as never,
      session,
    )

    expect(getWorkflowForCanvasItem).toHaveBeenCalledTimes(2)
    expect(getWorkflowRuntimeSnapshot).toHaveBeenCalledTimes(2)
    expect(result.runs.map((candidate) => candidate.id)).toEqual(['image-run', 'run-shared', 'run-older'])
    expect(result.artifacts.map((candidate) => candidate.id)).toEqual(['artifact-shared', 'image-artifact'])
  })
})
