import { describe, expect, it } from 'vitest'

import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { VideoTask } from '@hoodmagic/video-core'

import { buildGenerationHistoryRows } from './historyViewModel'

const imageTask = (id: string, createdAt: string, count = 2): ImageTask => ({
  id,
  type: 'image_generation',
  status: 'succeeded',
  request: {
    providerProfileId: 'profile-stable',
    modelConfigId: 'model-stable',
    upstreamModelSnapshot: 'immutable-upstream-v1',
    configurationFingerprint: 'fingerprint-stable',
    prompt: `prompt-${id}`,
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count,
    origin: { kind: 'chat', workspaceItemId: 'chat-a' },
  },
  createdAt,
  updatedAt: createdAt,
  result: { artifactIds: [] },
})

const videoTask = (id: string, createdAt: string): VideoTask => ({
  id,
  providerTaskId: `provider-${id}`,
  provider: 'hoodmagic',
  status: 'succeeded',
  model: 'seedance-test',
  videoUrl: 'https://video.example.test/result.mp4',
  createdAt,
  updatedAt: createdAt,
})

const artifact = (id: string, taskId: string, outputIndex: number): ImageArtifactPublicDto => ({
  id,
  taskId,
  outputId: `output-${id}`,
  outputIndex,
  fileUrl: `hoodmagic-image://artifact/${id}`,
  mimeType: 'image/png',
  sizeBytes: 256,
  source: 'provider_base64',
  contentHash: `hash-${id}`,
  contentIdentity: `identity-${id}`,
  promotions: [],
  createdAt: '2026-07-16T00:00:00.000Z',
})

describe('buildGenerationHistoryRows', () => {
  it('builds mixed rows, keeps zero-output image tasks, and joins exact ordered outputs', () => {
    const newestImage = imageTask('image-new', '2026-07-16T03:00:00.000Z')
    const video = videoTask('video-middle', '2026-07-16T02:00:00.000Z')
    const zeroOutput = imageTask('image-empty', '2026-07-16T01:00:00.000Z', 1)
    const second = artifact('artifact-b', 'image-new', 1)
    const first = artifact('artifact-a', 'image-new', 0)
    const duplicate = { ...first, outputIndex: 9 }
    const orphan = artifact('orphan', 'missing-task', 0)

    const rows = buildGenerationHistoryRows([video], [zeroOutput, newestImage], [second, orphan, duplicate, first])

    expect(rows.map(({ kind, id }) => `${kind}:${id}`)).toEqual([
      'image:image-new',
      'video:video-middle',
      'image:image-empty',
    ])
    expect(rows[0]).toMatchObject({
      kind: 'image',
      artifacts: [{ id: 'artifact-a' }, { id: 'artifact-b' }],
    })
    expect(rows[2]).toMatchObject({ kind: 'image', artifacts: [] })
    expect(rows.some((row) => row.id === orphan.taskId)).toBe(false)
  })

  it('uses immutable task snapshots and accepts no current profile metadata', () => {
    const task = imageTask('historical', '2026-07-16T00:00:00.000Z')
    const joinedArtifact = artifact('historical-output', task.id, 0)
    const requestBefore = structuredClone(task.request)
    const videoTasks = Object.freeze([] as VideoTask[])
    const imageTasks = Object.freeze([task])
    const imageArtifacts = Object.freeze([joinedArtifact])
    const rows = buildGenerationHistoryRows(videoTasks, imageTasks, imageArtifacts)

    expect(buildGenerationHistoryRows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      kind: 'image',
      task: {
        request: {
          providerProfileId: 'profile-stable',
          modelConfigId: 'model-stable',
          upstreamModelSnapshot: 'immutable-upstream-v1',
        },
      },
    })
    expect(rows[0]?.kind).toBe('image')
    if (rows[0]?.kind !== 'image') throw new Error('expected image history row')
    expect(rows[0].task).toBe(task)
    expect(rows[0].artifacts[0]).toBe(joinedArtifact)
    expect(task.request).toEqual(requestBefore)
    expect(videoTasks).toEqual([])
    expect(imageTasks).toEqual([task])
    expect(imageArtifacts).toEqual([joinedArtifact])
  })

  it('joins V2 video artifacts without projecting the run as a legacy VideoTask', () => {
    const run = {
      id: 'v2-video-run',
      mediaKind: 'video',
      acceptedAt: '2026-07-16T05:00:00.000Z',
    } as GenerationRun
    const videoArtifact = {
      id: 'v2-video-artifact',
      runId: run.id,
      mediaKind: 'video',
      outputIndex: 0,
    } as GenerationArtifact

    const rows = buildGenerationHistoryRows([], [], [], [run], [videoArtifact])

    expect(rows).toEqual([expect.objectContaining({ kind: 'video_v2', id: run.id, run, artifacts: [videoArtifact] })])
  })

  it('deduplicates an owned V2 image task while retaining its exact downloadable task artifacts', () => {
    const run = {
      id: 'v2-image-run',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      mediaKind: 'image',
      acceptedAt: '2026-07-16T05:00:00.000Z',
      providerBinding: { providerTaskId: 'image-task' },
    } as GenerationRun
    const baseTask = imageTask('image-task', '2026-07-16T05:00:01.000Z', 1)
    const task: ImageTask = {
      ...baseTask,
      request: {
        ...baseTask.request,
        origin: { kind: 'workflow', workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id },
      },
    }
    const taskArtifact = artifact('task-artifact', task.id, 0)
    const generationArtifact = {
      id: 'v2-image-artifact',
      runId: run.id,
      mediaKind: 'image',
      outputIndex: 0,
    } as GenerationArtifact

    const rows = buildGenerationHistoryRows([], [task], [taskArtifact], [run], [generationArtifact])

    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'image_v2',
        id: run.id,
        run,
        artifacts: [generationArtifact],
        imageTask: task,
        imageTaskArtifacts: [taskArtifact],
      }),
    ])
  })
})
