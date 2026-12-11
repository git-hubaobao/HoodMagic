import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WindowLifecycleApi } from '../../../shared/ipc/windowLifecycle'
import { useWindowCloseBarrier } from './useWindowCloseBarrier'
import { workspaceLeaveBarrier } from './WorkspaceLeaveBarrier'

const effects = vi.hoisted(() => ({ setup: [] as (() => void | (() => void))[] }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (setup: () => void | (() => void)) => effects.setup.push(setup),
}))
vi.mock('../hooks/modalBackground', () => ({
  lockWindowCloseBackground: (document: { body: { inert: boolean } }) => {
    const original = document.body.inert
    document.body.inert = true
    return () => {
      document.body.inert = original
    }
  },
}))
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  effects.setup = []
  vi.unstubAllGlobals()
})

describe('window close request ownership (T03 / AC05-06)', () => {
  it('pauses only the current close while a real media decision is visible, then resumes the save deadline', async () => {
    const body = { inert: false }
    let visible = true
    let observe!: () => void
    vi.stubGlobal('MutationObserver', class {
      constructor(callback: () => void) { observe = callback }
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('document', {
      body,
      querySelectorAll: () => visible ? [{ getClientRects: () => [1], closest: () => null }] : [],
    })
    let request!: Parameters<WindowLifecycleApi['onWindowCloseRequested']>[0]
    let abort!: Parameters<WindowLifecycleApi['onWindowCloseAborted']>[0]
    let complete!: () => void
    const setWindowCloseDecisionPending = vi.fn(), completeWindowClose = vi.fn()
    const api: WindowLifecycleApi = {
      onWindowCloseRequested: callback => { request = callback; return () => {} },
      onWindowCloseAborted: callback => { abort = callback; return () => {} },
      completeWindowClose, setWindowCloseDecisionPending,
    }
    cleanups.push(workspaceLeaveBarrier.register({
      id: 'visible-media-decision',
      prepare: () => new Promise<void>(resolve => { complete = resolve }),
    }))
    function Harness() { useWindowCloseBarrier(api, vi.fn(), 'en'); return null }
    renderToStaticMarkup(createElement(Harness))
    for (const setup of effects.setup) { const cleanup = setup(); if (cleanup) cleanups.push(cleanup) }
    request({ requestId: 'request-A' })
    expect(setWindowCloseDecisionPending).toHaveBeenLastCalledWith({ requestId: 'request-A', pending: true })
    await vi.waitFor(() => expect(complete).toBeDefined())
    visible = false
    observe()
    expect(setWindowCloseDecisionPending).toHaveBeenLastCalledWith({ requestId: 'request-A', pending: false })
    abort({ requestId: 'stale-request' })
    expect(body.inert).toBe(true)
    complete()
    await vi.waitFor(() => expect(completeWindowClose).toHaveBeenCalledWith({ requestId: 'request-A', allowed: true }))
  })
  it('does not let an old aborted reply release a newer close request', async () => {
    const body = { inert: false }
    vi.stubGlobal('document', { body })
    let request!: Parameters<WindowLifecycleApi['onWindowCloseRequested']>[0]
    let abort!: (request?: { requestId: string }) => void
    const completeWindowClose = vi.fn()
    const api: WindowLifecycleApi = {
      onWindowCloseRequested: (callback) => {
        request = callback
        return () => {}
      },
      onWindowCloseAborted: (callback) => {
        abort = callback
        return () => {}
      },
      completeWindowClose,
    }
    cleanups.push(workspaceLeaveBarrier.register({ id: 'owned-abort', prepare: async () => {} }))
    function Harness() {
      useWindowCloseBarrier(api, vi.fn(), 'en')
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    for (const setup of effects.setup) {
      const cleanup = setup()
      if (cleanup) cleanups.push(cleanup)
    }
    request({ requestId: 'old' })
    abort({ requestId: 'old' })
    request({ requestId: 'new' })
    abort({ requestId: 'old' })
    expect(body.inert).toBe(true)
    abort({ requestId: 'new' })
    expect(body.inert).toBe(false)
  })

  it('ignores a timed-out request failure and lets a new close own the window', async () => {
    const body = { inert: false }
    vi.stubGlobal('document', { body })
    let request!: Parameters<WindowLifecycleApi['onWindowCloseRequested']>[0]
    let abort!: () => void
    const completeWindowClose = vi.fn()
    const errors = vi.fn()
    const api: WindowLifecycleApi = {
      onWindowCloseRequested: (callback) => {
        request = callback
        return () => {}
      },
      onWindowCloseAborted: (callback) => {
        abort = callback
        return () => {}
      },
      completeWindowClose,
    }
    let fail!: (error: Error) => void
    const prepare = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject
        }),
    )
    cleanups.push(workspaceLeaveBarrier.register({ id: 'close-fixture', prepare }))
    function Harness() {
      useWindowCloseBarrier(api, errors, 'en')
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    for (const setup of effects.setup) {
      const cleanup = setup()
      if (cleanup) cleanups.push(cleanup)
    }
    request({ requestId: 'old' })
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce())
    abort()
    expect(body.inert).toBe(false)
    fail(new Error('late failure'))
    await vi.waitFor(() => expect(body.inert).toBe(false))
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(completeWindowClose).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
    request({ requestId: 'new' })
    expect(body.inert).toBe(true)
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2))
    fail(new Error('current failure'))
    await vi.waitFor(() => expect(completeWindowClose).toHaveBeenCalledWith({ requestId: 'new', allowed: false }))
    expect(body.inert).toBe(false)
    expect(errors).toHaveBeenCalledOnce()
  })
})
