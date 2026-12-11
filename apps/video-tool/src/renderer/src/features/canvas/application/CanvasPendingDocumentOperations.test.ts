import { expect, it, vi } from 'vitest'
import { trackCanvasDocumentOperation } from './CanvasPendingDocumentOperations'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

it('registers the operation before it starts and lets reload wait for its exact completion', async () => {
  const pending = new Set<Promise<unknown>>()
  const completed = deferred<number>()
  const execute = vi.fn(() => completed.promise)
  const operation = trackCanvasDocumentOperation(pending, false, execute)
  expect(pending.has(operation)).toBe(true)
  expect(execute).not.toHaveBeenCalled()
  let reloadReady = false
  const reload = Promise.all([...pending]).then(() => {
    reloadReady = true
  })
  await Promise.resolve()
  expect(execute).toHaveBeenCalledOnce()
  expect(reloadReady).toBe(false)
  completed.resolve(4)
  await expect(operation).resolves.toBe(4)
  await reload
  expect(pending.size).toBe(0)
  expect(reloadReady).toBe(true)
})

it('keeps failed document writes visible to both the caller and the reload barrier', async () => {
  const pending = new Set<Promise<unknown>>()
  const completed = deferred<void>()
  const operation = trackCanvasDocumentOperation(pending, false, () => completed.promise)
  const caller = expect(operation).rejects.toThrow('Disk write failed')
  const reload = expect(Promise.all([...pending])).rejects.toThrow('Disk write failed')
  completed.reject(new Error('Disk write failed'))
  await Promise.all([caller, reload])
  expect(pending.size).toBe(0)
})

it('rejects new operations during reload before calling Main or changing the pending set', async () => {
  const pending = new Set<Promise<unknown>>()
  const execute = vi.fn(async () => undefined)
  await expect(trackCanvasDocumentOperation(pending, true, execute)).rejects.toThrow('Canvas is reloading')
  expect(execute).not.toHaveBeenCalled()
  expect(pending.size).toBe(0)
})
