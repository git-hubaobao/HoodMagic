import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { deferInitialCanvasRuntimeLoad } from './canvasRuntimeHydration'
import { mergeCanvasRunsAfterRead, reportCanvasPersistenceDisposal } from './useCanvasWorkbenchRuntimeSynchronization'

const animationFrames = () => {
  let nextHandle = 0
  const callbacks = new Map<number, FrameRequestCallback>()
  const requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
    const handle = ++nextHandle
    callbacks.set(handle, callback)
    return handle
  })
  const cancelAnimationFrame = vi.fn((handle: number) => callbacks.delete(handle))
  const run = (handle: number): void => {
    const callback = callbacks.get(handle)
    if (!callback) throw new Error(`Missing animation frame ${handle}.`)
    callbacks.delete(handle)
    callback(handle * 16)
  }
  return { cancelAnimationFrame, requestAnimationFrame, run }
}

describe('initial Canvas runtime hydration', () => {
  it('loads a small workflow immediately without scheduling animation frames', () => {
    const load = vi.fn()
    const frames = animationFrames()

    const cancel = deferInitialCanvasRuntimeLoad(64, load, frames)

    expect(load).toHaveBeenCalledExactlyOnceWith()
    expect(frames.requestAnimationFrame).not.toHaveBeenCalled()
    cancel()
  })

  it('loads a large workflow only after two animation frames', () => {
    const load = vi.fn()
    const frames = animationFrames()

    deferInitialCanvasRuntimeLoad(65, load, frames)

    expect(load).not.toHaveBeenCalled()
    expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1)
    frames.run(1)
    expect(load).not.toHaveBeenCalled()
    expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(2)
    frames.run(2)
    expect(load).toHaveBeenCalledExactlyOnceWith()
  })

  it('cancels deferred large-workflow hydration before an unmounted Canvas can load', () => {
    const load = vi.fn()
    const frames = animationFrames()

    const cancel = deferInitialCanvasRuntimeLoad(65, load, frames)
    cancel()

    expect(frames.cancelAnimationFrame).toHaveBeenCalledExactlyOnceWith(1)
    expect(load).not.toHaveBeenCalled()
  })

  it('cancels the second frame when unmount follows the first painted frame', () => {
    const load = vi.fn()
    const frames = animationFrames()

    const cancel = deferInitialCanvasRuntimeLoad(65, load, frames)
    frames.run(1)
    cancel()

    expect(frames.cancelAnimationFrame).toHaveBeenLastCalledWith(2)
    expect(load).not.toHaveBeenCalled()
  })
})

describe('canvas runtime persistence disposal', () => {
  it('waits for disposal and reports the durable-save failure through the visible error channel', async () => {
    const onError = vi.fn()
    await reportCanvasPersistenceDisposal(
      async () => {
        throw new Error('disk is read-only')
      },
      { current: 'en' },
      onError,
    )

    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0]?.[0]).toContain('Canvas operation failed')
  })

  it('does not report a successful disposal', async () => {
    const onError = vi.fn()

    await reportCanvasPersistenceDisposal(async () => undefined, { current: 'en' }, onError)

    expect(onError).not.toHaveBeenCalled()
  })
})

describe('Canvas run events during reload', () => {
  const run = (id: string, status: string) => ({ id, status }) as WorkflowNodeRun
  it('keeps a live completion and new run that arrived while a stale snapshot was reading', () => {
    const running = run('run-a', 'running')
    const finished = run('run-a', 'succeeded')
    const newRun = run('run-b', 'running')
    expect(mergeCanvasRunsAfterRead([running], new Map([['run-a', running]]), [finished, newRun])).toEqual([
      finished,
      newRun,
    ])
  })
  it('adopts authoritative rows and removes stale cached rows when no newer event arrived', () => {
    const stale = run('run-a', 'running')
    const removed = run('removed', 'succeeded')
    const finished = run('run-a', 'succeeded')
    expect(
      mergeCanvasRunsAfterRead(
        [finished],
        new Map([
          ['run-a', stale],
          ['removed', removed],
        ]),
        [stale, removed],
      ),
    ).toEqual([finished])
  })
})
