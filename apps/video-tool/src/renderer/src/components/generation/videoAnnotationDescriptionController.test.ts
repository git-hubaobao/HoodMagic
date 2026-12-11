import type { VideoAnnotationMaterialProjection } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createVideoAnnotationDescriptionController } from './videoAnnotationDescriptionController'

const material = (entryId: string, description = ''): VideoAnnotationMaterialProjection => ({
  entryId,
  description,
  frameId: `frame-${entryId}`,
  imageAssetId: `image-${entryId}`,
  previewUrl: '',
  timestamp: 0,
})
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((yes) => {
    resolve = yes
  })
  return { resolve, promise }
}

describe('ordered annotation description submission', () => {
  it('serializes different entries and includes a final edit made during the first write', async () => {
    const gate = deferred(),
      writes: [string, string][] = []
    const write = vi.fn(async (id: string, value: string) => {
      writes.push([id, value])
      if (writes.length === 1) await gate.promise
    })
    const state = createVideoAnnotationDescriptionController(write, () => {})
    state.sync([material('a'), material('b')])
    state.edit('a', '第一帧')
    state.edit('b', '第二帧')
    const flush = state.flush()
    expect(state.flush()).toBe(flush)
    await Promise.resolve()
    state.edit('a', '第一帧最后字')
    state.sync([material('a', '第一帧'), material('b')])
    expect(state.value('a')).toBe('第一帧最后字')
    expect(writes).toEqual([['a', '第一帧']])
    gate.resolve()
    await flush
    expect(writes).toEqual([
      ['a', '第一帧'],
      ['a', '第一帧最后字'],
      ['b', '第二帧'],
    ])
    expect(state.pending).toBe(false)
  })

  it('retains all buffers after a failure and retries the failed entry before the next one', async () => {
    const calls: [string, string][] = []
    let fail = true
    const state = createVideoAnnotationDescriptionController(
      async (id, value) => {
        calls.push([id, value])
        if (fail) throw Error('conflict')
      },
      () => {},
    )
    state.sync([material('a'), material('b')])
    state.edit('a', '本地输入')
    state.edit('b', '其他帧')
    await expect(state.flush()).rejects.toThrow('conflict')
    state.sync([material('a', '外部旧值'), material('b')])
    expect(state.value('a')).toBe('本地输入')
    expect(state.value('b')).toBe('其他帧')
    expect(state.pending).toBe(true)
    fail = false
    await state.flush()
    expect(calls).toEqual([
      ['a', '本地输入'],
      ['a', '本地输入'],
      ['b', '其他帧'],
    ])
  })

  it('waits for composition to finish and writes newlines and the final character exactly once', async () => {
    const write = vi.fn(async () => {})
    const state = createVideoAnnotationDescriptionController(write, () => {})
    state.sync([material('a')])
    state.compose('a', true)
    state.edit('a', '候选')
    const saving = state.flush()
    await Promise.resolve()
    expect(write).not.toHaveBeenCalled()
    state.edit('a', '中文\n最后字')
    state.compose('a', false)
    await saving
    expect(write).toHaveBeenCalledExactlyOnceWith('a', '中文\n最后字')
  })

  it('persists an explicit empty description but never manufactures a placeholder', async () => {
    const write = vi.fn(async () => {})
    const state = createVideoAnnotationDescriptionController(write, () => {})
    state.sync([material('a', '用户要求'), material('new')])
    await state.flush()
    expect(write).not.toHaveBeenCalled()
    state.edit('a', '')
    await state.flush()
    expect(write).toHaveBeenCalledExactlyOnceWith('a', '')
  })

  it('rejects invalid descriptions before persisting and leaves text available for correction', async () => {
    const write = vi.fn(async () => {})
    const state = createVideoAnnotationDescriptionController(write, () => {})
    state.sync([material('a')])
    state.edit('a', 'x\u0000y')
    await expect(state.flush()).rejects.toThrow('invalid_description')
    expect(write).not.toHaveBeenCalled()
    expect(state.value('a')).toBe('x\u0000y')
  })
})
