import type { ImageTask, ImageTaskEvent } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'
import { submitMaskedImageEditAndWait } from './maskedImageEditCompletion'

const task = (status: ImageTask['status'], id = 'edited-task'): ImageTask => ({
  id,
  type: 'image_generation',
  status,
  request: {
    providerProfileId: 'source-profile',
    modelConfigId: 'source-model',
    upstreamModelSnapshot: 'gpt-image-2',
    configurationFingerprint: '',
    prompt: 'Edit the selected area',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'source-chat' },
  },
  createdAt: '2026-09-11T00:00:00Z',
  updatedAt: '2026-09-11T00:00:00Z',
})
const fixture = () => {
  let receive: (event: ImageTaskEvent) => void = () => undefined
  const unsubscribe = vi.fn()
  const api = {
    onImageTaskEvent: (callback: typeof receive) => {
      receive = callback
      return unsubscribe
    },
    listImageTasks: vi.fn(async () => [task('queued')]),
  }
  const onCreated = vi.fn()
  return { api, unsubscribe, onCreated, receive: (value: ImageTask) => receive({ type: 'updated', task: value }) }
}

describe('Chat masked edit completion', () => {
  it('keeps the editor pending after queued and rejects asynchronous failure without losing the draft owner', async () => {
    const state = fixture()
    let settled = false
    const completion = submitMaskedImageEditAndWait({
      ...state,
      create: async () => task('queued'),
      failureMessage: () => 'Please adjust the edit',
    })
    completion.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      },
    )
    await Promise.resolve()
    await Promise.resolve()
    expect(state.onCreated).toHaveBeenCalledWith(expect.objectContaining({ status: 'queued' }))
    expect(settled).toBe(false)
    state.receive(task('succeeded', 'unrelated-task'))
    await Promise.resolve()
    expect(settled).toBe(false)
    state.receive(task('failed'))
    await expect(completion).rejects.toThrow('Please adjust the edit')
    expect(state.unsubscribe).toHaveBeenCalledOnce()
  })
  it('handles a terminal event before create resolves and closes only on success', async () => {
    const state = fixture()
    const completion = submitMaskedImageEditAndWait({
      ...state,
      create: async () => {
        state.receive(task('succeeded'))
        return task('queued')
      },
      failureMessage: () => 'Failed',
    })
    await expect(completion).resolves.toBeUndefined()
    expect(state.unsubscribe).toHaveBeenCalledOnce()
  })
  it('recovers a missed completion from the authoritative task snapshot', async () => {
    const state = fixture()
    state.api.listImageTasks.mockResolvedValue([task('succeeded')])
    await expect(
      submitMaskedImageEditAndWait({ ...state, create: async () => task('queued'), failureMessage: () => 'Failed' }),
    ).resolves.toBeUndefined()
    expect(state.unsubscribe).toHaveBeenCalledOnce()
  })
})
