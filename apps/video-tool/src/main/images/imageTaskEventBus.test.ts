import type { ImageTask, ImageTaskEvent } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'

import { ImageTaskEventBus } from './imageTaskEventBus'

const task = (): ImageTask => ({
  id: 'task-1',
  type: 'image_edit',
  status: 'running',
  request: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'opaque/model',
    configurationFingerprint: 'sha256:fingerprint',
    prompt: 'Create a scene',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'chat-1' },
    editMode: 'reference',
    referenceImageCount: 1,
    referenceImageNames: ['reference.png'],
    referenceImageTotalBytes: 12,
    referenceImages: [
      {
        source: 'staged_file',
        referenceId: 'reference-1',
        name: 'reference.png',
        mimeType: 'image/png',
        size: 12,
        width: 2,
        height: 2,
      },
    ],
  },
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:01.000Z',
  startedAt: '2026-07-17T00:00:01.000Z',
})

describe('ImageTaskEventBus', () => {
  it('delivers in insertion order, isolates subscriber failures, and unsubscribes idempotently', () => {
    const bus = new ImageTaskEventBus()
    const order: string[] = []
    const unsubscribeFirst = bus.subscribe(() => {
      order.push('first')
      throw new Error('subscriber sentinel')
    })
    bus.subscribe(() => order.push('second'))

    expect(() => bus.emit({ type: 'updated', task: task() })).not.toThrow()
    expect(order).toEqual(['first', 'second'])
    unsubscribeFirst()
    unsubscribeFirst()
    bus.emit({ type: 'updated', task: task() })
    expect(order).toEqual(['first', 'second', 'second'])
  })

  it('rejects every invalid event type before delivery', () => {
    const bus = new ImageTaskEventBus()
    const callback = vi.fn()
    bus.subscribe(callback)
    expect(() => bus.emit({ type: 'artifact-created', task: task() } as unknown as ImageTaskEvent)).toThrow()
    expect(() => bus.emit({ type: 'UPDATED', task: task() } as unknown as ImageTaskEvent)).toThrow()
    expect(callback).not.toHaveBeenCalled()
  })

  it('deep-clones the sanitized source independently for every recipient and later emission', () => {
    const bus = new ImageTaskEventBus()
    const source = { type: 'updated' as const, task: task() }
    const firstEvents: ImageTaskEvent[] = []
    const secondEvents: ImageTaskEvent[] = []
    bus.subscribe((event) => {
      firstEvents.push(event)
      event.task.request.prompt = 'mutated by first'
      event.task.request.referenceImages![0]!.name = 'mutated.png'
    })
    bus.subscribe((event) => secondEvents.push(event))

    bus.emit(source)
    source.task.request.prompt = 'mutated source after emit'
    bus.emit({ type: 'updated', task: task() })

    expect(secondEvents[0]?.task.request.prompt).toBe('Create a scene')
    expect(secondEvents[0]?.task.request.referenceImages?.[0]?.name).toBe('reference.png')
    expect(secondEvents[1]?.task.request.prompt).toBe('Create a scene')
    expect(firstEvents[0]).not.toBe(secondEvents[0])
    expect(firstEvents[0]?.task).not.toBe(secondEvents[0]?.task)
  })

  it('rebuilds exact task-only event keys through the persisted sanitizer', () => {
    const bus = new ImageTaskEventBus()
    const received: ImageTaskEvent[] = []
    bus.subscribe((event) => received.push(event))
    const unsafeTask = {
      ...task(),
      credentialId: 'credential-sentinel',
      apiKey: 'api-key-sentinel',
      artifacts: [{ id: 'artifact-1', filePath: 'C:\\private\\artifact.png' }],
      providerResponse: { images: [{ b64Json: 'bytes-sentinel' }] },
      request: {
        ...task().request,
        filePath: 'C:\\private\\reference.png',
        bytes: new Uint8Array([1, 2, 3]),
        referenceImages: [
          {
            ...task().request.referenceImages![0]!,
            filePath: 'C:\\private\\reference.png',
            dataUrl: 'data:image/png;base64,bytes-sentinel',
          },
        ],
      },
    } as unknown as ImageTask

    bus.emit({
      type: 'updated',
      task: unsafeTask,
      artifact: { id: 'artifact-1' },
      promotion: { fileUrl: 'file:///private/artifact.png' },
    } as unknown as ImageTaskEvent)

    expect(Object.keys(received[0]!).sort()).toEqual(['task', 'type'])
    expect(JSON.stringify(received[0])).not.toMatch(
      /artifact|filePath|fileUrl|dataUrl|bytes-sentinel|providerResponse|credentialId|api-key-sentinel/i,
    )
  })

  it('rejects a task that the persisted task sanitizer cannot represent', () => {
    const bus = new ImageTaskEventBus()
    const callback = vi.fn()
    bus.subscribe(callback)
    expect(() => bus.emit({ type: 'created', task: { id: 'only-an-id' } as ImageTask })).toThrow()
    expect(callback).not.toHaveBeenCalled()
  })
})
