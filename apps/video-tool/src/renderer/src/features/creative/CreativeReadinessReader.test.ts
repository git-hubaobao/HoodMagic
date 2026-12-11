import { describe, expect, it, vi } from 'vitest'
import type { CreativeReadiness } from '../../../../shared/creative/contracts'
import { CreativeReadinessReader, readCreativeReadinessResult } from './CreativeReadinessReader'

function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const status = { model: { state: 'ready' } } as CreativeReadiness

describe('IPC readiness result', () => {
  const ready = { runtime: { state: 'ready', version: '1' }, model: { state: 'missing' }, run: { state: 'idle' }, models: [], canSubmit: false, blockers: [], queue: [] }
  it('accepts a complete status, including a known missing model', () => {
    expect(readCreativeReadinessResult({ result: ready })).toBe(ready)
  })
  it('does not turn partial, unrelated or failed envelopes into setup instructions', () => {
    for (const input of [undefined, {}, { result: {} }, { result: { ...ready, runtime: undefined } }, { result: { ...ready, model: undefined } }, { result: { ...ready, run: undefined } }, { result: { ...ready, queue: {} } }, { error: { code: 'not_ready' }, result: ready }]) {
      expect(readCreativeReadinessResult(input)).toBeUndefined()
    }
  })
})

describe('read-only readiness in-flight coordination', () => {
  it('shares one slow request among repeated polling/focus reads and reads again after completion', async () => {
    const first = deferred<CreativeReadiness>(), request = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(status)
    const reader = new CreativeReadinessReader(request), input = { type: 'readiness' as const, sessionId: 'a', modelId: 'm' }
    const reads = Array.from({ length: 25 }, () => reader.read(input))
    await Promise.resolve(); expect(request).toHaveBeenCalledTimes(1)
    expect(reads.every(read => read === reads[0])).toBe(true)
    first.resolve(status); await Promise.all(reads); await reader.read(input)
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('keeps different project, session and model targets independent', async () => {
    const request = vi.fn().mockResolvedValue(status), reader = new CreativeReadinessReader(request)
    await Promise.all([{ projectId: 'p' }, { projectId: 'q' }, { sessionId: 'a' }, { sessionId: 'b' }, { sessionId: 'a', modelId: 'one' }, { sessionId: 'a', modelId: 'two' }].map(scope => reader.read({ type: 'readiness', ...scope })))
    expect(request).toHaveBeenCalledTimes(6)
  })
  it('starts a fresh read after mutation without inheriting or clearing the older in-flight result', async () => {
    const older = deferred<CreativeReadiness>(), newer = deferred<CreativeReadiness>(), request = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const reader = new CreativeReadinessReader(request), scope = { type: 'readiness' as const, modelId: 'a' }, epoch = reader.revision
    const oldRead = reader.read(scope); reader.invalidate(); const newRead = reader.read(scope)
    await Promise.resolve(); expect(request).toHaveBeenCalledTimes(2); expect(reader.revision).not.toBe(epoch)
    older.resolve(status); await oldRead
    expect(reader.read(scope)).toBe(newRead)
    newer.resolve(status); await newRead
  })
  it('does not cache a failed read or turn a read into a capability probe', async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(status), reader = new CreativeReadinessReader(request)
    await expect(reader.read({ type: 'readiness', modelId: 'a' })).rejects.toThrow('unavailable')
    await reader.read({ type: 'readiness', modelId: 'a' })
    expect(request.mock.calls.map(([input]) => input.type)).toEqual(['readiness', 'readiness'])
  })
})
