import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextPaint, runRendererAudit, waitForAudit } from '../../test-support/rendererAuditClient'

describe('isolated renderer audit readiness and failure reporting', () => {
  const frames = new Map<number, FrameRequestCallback>()
  let sequence = 0
  beforeEach(() => {
    vi.useFakeTimers()
    sequence = 0
    frames.clear()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = ++sequence
      frames.set(id, callback)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
    vi.stubGlobal('document', { visibilityState: 'hidden', hasFocus: () => false, body: { innerText: 'fixture content' } })
    vi.stubGlobal('window', {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  it('rejects paused frame clocks rather than hanging or treating a timer as paint', async () => {
    const pending = nextPaint()
    const rejection = expect(pending).rejects.toThrow(/frame readiness.*hidden/i)
    await vi.advanceTimersByTimeAsync(8000)
    await rejection
    expect(frames.size).toBe(0)
  })
  it('enforces the original condition deadline even when no animation frame arrives', async () => {
    const pending = waitForAudit(() => false, 'actual rendered target', 30)
    const rejection = expect(pending).rejects.toThrow(/actual rendered target/)
    await vi.advanceTimersByTimeAsync(30)
    await rejection
    expect(frames.size).toBe(0)
  })
  it('only resolves paint after the two actual frame callbacks', async () => {
    let completed = false
    const pending = nextPaint().then(() => { completed = true })
    const first = frames.get(1)!
    frames.delete(1)
    first(0)
    await Promise.resolve()
    expect(completed).toBe(false)
    const second = frames.get(2)!
    frames.delete(2)
    second(16)
    await pending
    expect(completed).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('reports the original failed assertion even if failure capture never completes', async () => {
    const report = vi.fn(async () => {})
    const capture = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('window', { __hoodmagicAudit: { report, capture } })
    runRendererAudit(async () => { throw new Error('real original assertion') })
    await vi.advanceTimersByTimeAsync(1999)
    expect(report).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      ok: false,
      error: expect.stringContaining('real original assertion'),
    }))
    expect(capture).toHaveBeenCalledOnce()
  })
  it('preserves the failure screenshot when capture succeeds before its deadline', async () => {
    const report = vi.fn(async () => {})
    const capture = vi.fn(async () => ({ name: 'failure.png', width: 100, height: 100 }))
    vi.stubGlobal('window', { __hoodmagicAudit: { report, capture } })
    runRendererAudit(async () => { throw new Error('real screenshot assertion') })
    await vi.advanceTimersByTimeAsync(0)
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      ok: false,
      error: expect.stringContaining('real screenshot assertion'),
    }))
    expect(vi.getTimerCount()).toBe(0)
  })
})
