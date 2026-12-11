import { describe, expect, it, vi } from 'vitest'

import type { ImageArtifactPublicDto, ImageTask, ImageTaskEvent } from '@hoodmagic/image-core'

import { reconcileImageTaskEvent } from './imageTaskEventModel'

const task = (id: string): ImageTask => ({
  id,
  type: 'image_generation',
  status: 'queued',
  request: {
    providerProfileId: 'provider-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'opaque/model',
    configurationFingerprint: 'fingerprint',
    prompt: 'A lighthouse',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'chat-1' },
  },
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:00.000Z',
})

const artifact = (taskId: string): ImageArtifactPublicDto => ({
  id: `artifact-${taskId}`,
  taskId,
  outputId: 'output-1',
  outputIndex: 0,
  fileUrl: `hoodmagic-image://artifact/artifact-${taskId}`,
  mimeType: 'image/png',
  sizeBytes: 12,
  source: 'provider_base64',
  contentHash: 'a'.repeat(64),
  contentIdentity: 'identity',
  promotions: [],
  createdAt: '2026-07-17T00:00:01.000Z',
})

describe('reconcileImageTaskEvent', () => {
  it.each<ImageTaskEvent['type']>(['created', 'updated', 'succeeded', 'failed', 'cancelled', 'deleted'])(
    'upserts the task for a %s event',
    async (type) => {
      const upsertTask = vi.fn()
      const listImageArtifacts = vi.fn(async () => [artifact('task-1')])
      const replaceTaskArtifacts = vi.fn()
      const event: ImageTaskEvent = { type, task: task('task-1') }

      await reconcileImageTaskEvent(event, { upsertTask, listImageArtifacts, replaceTaskArtifacts })

      expect(upsertTask).toHaveBeenCalledOnce()
      expect(upsertTask).toHaveBeenCalledWith(event.task)
    },
  )

  it.each<ImageTaskEvent['type']>(['created', 'updated', 'deleted'])(
    'does not refresh artifacts for a non-terminal %s event',
    async (type) => {
      const listImageArtifacts = vi.fn(async () => [artifact('task-1')])
      const replaceTaskArtifacts = vi.fn()

      await reconcileImageTaskEvent(
        { type, task: task('task-1') },
        { upsertTask: vi.fn(), listImageArtifacts, replaceTaskArtifacts },
      )

      expect(listImageArtifacts).not.toHaveBeenCalled()
      expect(replaceTaskArtifacts).not.toHaveBeenCalled()
    },
  )

  it.each<ImageTaskEvent['type']>(['succeeded', 'failed', 'cancelled'])(
    'refreshes and replaces only the event task artifacts for terminal %s',
    async (type) => {
      const taskArtifacts = [artifact('task-1')]
      const listImageArtifacts = vi.fn(async () => taskArtifacts)
      const replaceTaskArtifacts = vi.fn()

      await reconcileImageTaskEvent(
        { type, task: task('task-1') },
        { upsertTask: vi.fn(), listImageArtifacts, replaceTaskArtifacts },
      )

      expect(listImageArtifacts).toHaveBeenCalledOnce()
      expect(listImageArtifacts).toHaveBeenCalledWith({ taskId: 'task-1' })
      expect(replaceTaskArtifacts).toHaveBeenCalledOnce()
      expect(replaceTaskArtifacts).toHaveBeenCalledWith('task-1', taskArtifacts)
      expect(replaceTaskArtifacts).not.toHaveBeenCalledWith('task-2', expect.anything())
    },
  )

  it.each(['list', 'merge'] as const)('keeps the task update when artifact %s fails', async (failure) => {
    const upsertTask = vi.fn()
    const listImageArtifacts =
      failure === 'list'
        ? vi.fn(async () => {
            throw new Error('private path C:\\secret')
          })
        : vi.fn(async () => [artifact('task-1')])
    const replaceTaskArtifacts =
      failure === 'merge'
        ? vi.fn(async () => {
            throw new Error('merge failed')
          })
        : vi.fn()

    await expect(
      reconcileImageTaskEvent(
        { type: 'succeeded', task: task('task-1') },
        { upsertTask, listImageArtifacts, replaceTaskArtifacts },
      ),
    ).resolves.toBeUndefined()

    expect(upsertTask).toHaveBeenCalledOnce()
  })

  it('accepts a task-only event without an artifacts property', async () => {
    const event: ImageTaskEvent = { type: 'created', task: task('task-1') }
    expect(Object.keys(event).sort()).toEqual(['task', 'type'])

    await reconcileImageTaskEvent(event, {
      upsertTask: vi.fn(),
      listImageArtifacts: vi.fn(),
      replaceTaskArtifacts: vi.fn(),
    })
  })
})
