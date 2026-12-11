import { describe, expect, it } from 'vitest'

import type { ImageArtifactPublicDto, ImageTask, ImageTaskOrigin } from '@hoodmagic/image-core'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { VideoTask } from '@hoodmagic/video-core'

import {
  filterImageTasksForChat,
  mergeGenerationTimeline,
  replaceImageArtifactsForTask,
  upsertImageTask,
} from './generationTimeline'

const imageTask = (
  id: string,
  createdAt: string,
  origin: ImageTaskOrigin = { kind: 'chat', workspaceItemId: 'chat-a' },
  status: ImageTask['status'] = 'queued',
): ImageTask => ({
  id,
  type: 'image_generation',
  status,
  request: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'upstream-v1',
    configurationFingerprint: 'fingerprint-1',
    prompt: `prompt-${id}`,
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin,
  },
  createdAt,
  updatedAt: createdAt,
})

const videoTask = (id: string, createdAt: string): VideoTask => ({
  id,
  providerTaskId: `provider-${id}`,
  provider: 'hoodmagic',
  status: 'queued',
  model: 'seedance-test',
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
  sizeBytes: 128,
  source: 'provider_url',
  contentHash: `hash-${id}`,
  contentIdentity: `identity-${id}`,
  promotions: [],
  createdAt: '2026-07-16T00:00:00.000Z',
})

describe('generationTimeline', () => {
  it('filters only exact non-blank Chat origin workspace IDs', () => {
    const matching = imageTask('matching', '2026-07-16T04:00:00.000Z')
    const mismatched = imageTask('mismatched', '2026-07-16T03:00:00.000Z', { kind: 'chat', workspaceItemId: 'chat-b' })
    const blank = imageTask('blank', '2026-07-16T02:00:00.000Z', { kind: 'chat', workspaceItemId: '' })
    const workflow = imageTask('workflow', '2026-07-16T01:00:00.000Z', {
      kind: 'workflow',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      runId: 'run-1',
    })
    const tasks = Object.freeze([matching, mismatched, blank, workflow])

    expect(filterImageTasksForChat(tasks, 'chat-a')).toEqual([matching])
    expect(filterImageTasksForChat(tasks, '')).toEqual([])
    expect(filterImageTasksForChat(tasks, '   ')).toEqual([])
    expect(tasks).toEqual([matching, mismatched, blank, workflow])
  })

  it('immutably replaces the exact task ID in place or appends a new stable ID', () => {
    const first = imageTask('first', '2026-07-16T01:00:00.000Z')
    const second = imageTask('second', '2026-07-16T02:00:00.000Z')
    const replacement = imageTask('first', '2026-07-16T03:00:00.000Z', undefined, 'running')
    const current = Object.freeze([first, second])

    expect(upsertImageTask(current, replacement)).toEqual([replacement, second])
    expect(upsertImageTask(current, imageTask('third', '2026-07-16T04:00:00.000Z'))).toEqual([
      first,
      second,
      imageTask('third', '2026-07-16T04:00:00.000Z'),
    ])
    expect(current).toEqual([first, second])
  })

  it('canonicalizes duplicate stable task IDs at the first matching position', () => {
    const staleFirst = imageTask('duplicate', '2026-07-16T01:00:00.000Z')
    const middle = imageTask('middle', '2026-07-16T02:00:00.000Z')
    const staleSecond = imageTask('duplicate', '2026-07-16T03:00:00.000Z', undefined, 'running')
    const replacement = imageTask('duplicate', '2026-07-16T04:00:00.000Z', undefined, 'succeeded')
    const current = Object.freeze([staleFirst, middle, staleSecond])

    expect(upsertImageTask(current, replacement)).toEqual([replacement, middle])
    expect(current).toEqual([staleFirst, middle, staleSecond])
  })

  it('replaces only one task artifact slice, deduplicates IDs, and orders replacements', () => {
    const forA = artifact('old-a', 'task-a', 0)
    const forB = artifact('keep-b', 'task-b', 0)
    const duplicateLate = artifact('duplicate', 'task-a', 2)
    const duplicateEarly = artifact('duplicate', 'task-a', 0)
    const middle = artifact('middle', 'task-a', 1)
    const wrongTask = artifact('wrong-task', 'task-b', 0)
    const current = Object.freeze([forA, forB])
    const replacements = Object.freeze([wrongTask, duplicateLate, middle, duplicateEarly])

    expect(replaceImageArtifactsForTask(current, 'task-a', replacements)).toEqual([forB, duplicateEarly, middle])
    expect(current).toEqual([forA, forB])
    expect(replacements).toEqual([wrongTask, duplicateLate, middle, duplicateEarly])
  })

  it('sorts a mixed immutable timeline by valid time, ID, and final kind tie-break', () => {
    const imageNewest = imageTask('image-new', '2026-07-16T05:00:00.000Z')
    const videoEqual = videoTask('same-id', '2026-07-16T04:00:00.000Z')
    const imageEqual = imageTask('same-id', '2026-07-16T04:00:00.000Z')
    const videoInvalidB = videoTask('z-invalid', 'invalid')
    const imageInvalidA = imageTask('a-invalid', 'invalid')
    const videoTasks = Object.freeze([videoInvalidB, videoEqual])
    const imageTasks = Object.freeze([imageInvalidA, imageEqual, imageNewest])
    const originalOrigin = imageEqual.request.origin

    expect(mergeGenerationTimeline(videoTasks, imageTasks).map(({ kind, id }) => `${kind}:${id}`)).toEqual([
      'image:image-new',
      'image:same-id',
      'video:same-id',
      'image:a-invalid',
      'video:z-invalid',
    ])
    expect(videoTasks).toEqual([videoInvalidB, videoEqual])
    expect(imageTasks).toEqual([imageInvalidA, imageEqual, imageNewest])
    expect(imageEqual.request.origin).toBe(originalOrigin)
    const timeline = mergeGenerationTimeline(videoTasks, imageTasks)
    expect(timeline.find(({ id, kind }) => id === imageNewest.id && kind === 'image')?.task).toBe(imageNewest)
    expect(timeline.find(({ id, kind }) => id === videoEqual.id && kind === 'video')?.task).toBe(videoEqual)
  })

  it('uses locale-independent code-point ascending ID tie-breaks', () => {
    const upperArtifact = artifact('B', 'task-a', 0)
    const lowerArtifact = artifact('a', 'task-a', 0)
    const upperTask = imageTask('B', 'invalid')
    const lowerTask = imageTask('a', 'invalid')

    expect(replaceImageArtifactsForTask([], 'task-a', [lowerArtifact, upperArtifact])).toEqual([
      upperArtifact,
      lowerArtifact,
    ])
    expect(mergeGenerationTimeline([], [lowerTask, upperTask]).map(({ id }) => id)).toEqual(['B', 'a'])
  })

  it('sorts calendar-invalid and permissively parsed timestamps in the invalid bucket', () => {
    const calendarInvalid = imageTask('a-invalid-calendar', '2026-02-30T00:00:00.000Z')
    const looseInvalid = imageTask('b-invalid-loose', '2026-02-27')
    const valid = imageTask('z-valid', '2026-02-28T00:00:00.000Z')

    expect(mergeGenerationTimeline([], [calendarInvalid, looseInvalid, valid]).map(({ id }) => id)).toEqual([
      'z-valid',
      'a-invalid-calendar',
      'b-invalid-loose',
    ])
  })

  it('merges V2 video runs and removes their legacy task projection', () => {
    const legacy = videoTask('legacy-task', '2026-07-16T01:00:00.000Z')
    const run = {
      id: 'v2-run',
      mediaKind: 'video',
      acceptedAt: '2026-07-16T02:00:00.000Z',
      providerBinding: { providerTaskId: legacy.providerTaskId },
    } as GenerationRun

    expect(mergeGenerationTimeline([legacy], [], [run]).map(({ kind, id }) => `${kind}:${id}`)).toEqual([
      'video_v2:v2-run',
    ])
  })

  it('includes V2 image runs in the global generation timeline', () => {
    const run = {
      id: 'image-v2-run',
      mediaKind: 'image',
      acceptedAt: '2026-07-16T03:00:00.000Z',
    } as GenerationRun

    expect(mergeGenerationTimeline([], [], [run]).map(({ kind, id }) => `${kind}:${id}`)).toEqual([
      'image_v2:image-v2-run',
    ])
  })

  it('merges an exact V2 image owner and removes only its matching legacy task projection', () => {
    const run = {
      id: 'image-v2-run',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      mediaKind: 'image',
      acceptedAt: '2026-07-16T03:00:00.000Z',
      providerBinding: { providerTaskId: 'owned-image-task' },
    } as GenerationRun
    const owned = imageTask(
      'owned-image-task',
      '2026-07-16T03:00:01.000Z',
      { kind: 'workflow', workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id },
      'succeeded',
    )
    const unrelated = imageTask(
      'unrelated-image-task',
      '2026-07-16T02:00:00.000Z',
      { kind: 'workflow', workflowId: run.workflowId, nodeId: run.nodeId, runId: 'other-run' },
      'succeeded',
    )

    expect(mergeGenerationTimeline([], [owned, unrelated], [run]).map(({ kind, id }) => `${kind}:${id}`)).toEqual([
      'image_v2:image-v2-run',
      'image:unrelated-image-task',
    ])
  })
})
