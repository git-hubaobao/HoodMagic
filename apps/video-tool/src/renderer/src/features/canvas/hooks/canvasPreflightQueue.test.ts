import { describe, expect, it } from 'vitest'
import { createCanvasPreflightQueue } from './canvasPreflightQueue'

const deferred = () => {
  let resolve!: () => void
  let reject!: (reason: Error) => void
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}
const settle = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

describe('Canvas background preflight queue', () => {
  it('eventually checks all 100 targets with at most four active tasks', async () => {
    const queue = createCanvasPreflightQueue()
    const owner = Symbol('mounted')
    const gates = Array.from({ length: 100 }, deferred)
    const started: number[] = []
    const completed: number[] = []
    let active = 0
    let maximum = 0
    gates.forEach((gate, index) => {
      queue.enqueue(`workflow/1/${index}`, owner, async () => {
        started.push(index)
        maximum = Math.max(maximum, ++active)
        await gate.promise
        active -= 1
        completed.push(index)
      })
    })
    await settle()
    expect(started).toEqual([0, 1, 2, 3])
    for (const gate of gates) {
      gate.resolve()
      await settle()
    }
    expect(maximum).toBe(4)
    expect(active).toBe(0)
    expect(started).toEqual(Array.from({ length: 100 }, (_, index) => index))
    expect(completed).toEqual(started)
  })

  it('cancels stale pending revisions but retains their active slots through replacement and unmount', async () => {
    const queue = createCanvasPreflightQueue()
    const oldOwner = Symbol('revision-1')
    const newOwner = Symbol('revision-2')
    const oldGates = Array.from({ length: 100 }, deferred)
    const newGates = Array.from({ length: 100 }, deferred)
    const started: string[] = []
    for (const [owner, revision, gates] of [
      [oldOwner, 1, oldGates],
      [newOwner, 2, newGates],
    ] as const) {
      if (revision === 2) queue.cancel(oldOwner)
      gates.forEach((gate, index) => {
        queue.enqueue(`workflow/${revision}/${index}`, owner, async () => {
          started.push(`${revision}/${index}`)
          await gate.promise
        })
      })
      await settle()
      expect(started).toHaveLength(4)
    }
    oldGates[0]?.resolve()
    await settle()
    expect(started).toEqual(['1/0', '1/1', '1/2', '1/3', '2/0'])
    queue.cancel(newOwner)
    const remount = deferred()
    queue.enqueue('remounted/1/target', Symbol('remount'), () => remount.promise)
    await settle()
    // Neither cleanup freed an in-flight slot. The remount is still pending.
    let remountSettled = false
    queue.enqueue('remounted/1/next', Symbol('remount'), async () => {
      remountSettled = true
    })
    await settle()
    expect(remountSettled).toBe(false)
    oldGates[1]?.resolve()
    await settle()
    expect(remountSettled).toBe(false)
    newGates[0]?.reject(new Error('IPC rejected after unmount'))
    await settle()
    expect(remountSettled).toBe(true)
    for (const gate of oldGates) gate.resolve()
    remount.resolve()
    await settle()
    expect(started).toHaveLength(5)
  })

  it('coalesces pending events by identity without old owner cleanup deleting the replacement', async () => {
    const queue = createCanvasPreflightQueue(1)
    const initial = deferred()
    const background = Symbol('background')
    const events = Symbol('events')
    const calls: string[] = []
    queue.enqueue('active', background, () => initial.promise)
    queue.enqueue('same/1/target', background, async () => {
      calls.push('background')
    })
    queue.enqueue(
      'same/1/target',
      events,
      async () => {
        calls.push('event-1')
      },
      'event',
    )
    queue.enqueue(
      'same/1/target',
      events,
      async () => {
        calls.push('event-2')
      },
      'event',
    )
    queue.cancel(background)
    initial.resolve()
    await settle()
    expect(calls).toEqual(['event-2'])
  })

  it('serializes repeated invalidations of an active identity and runs only the latest pending version', async () => {
    const queue = createCanvasPreflightQueue()
    const gate = deferred()
    const owner = Symbol('events')
    const calls: string[] = []
    queue.enqueue('workflow/1/target', owner, async () => {
      calls.push('active')
      await gate.promise
    })
    queue.enqueue(
      'workflow/1/target',
      owner,
      async () => {
        calls.push('obsolete')
      },
      'event',
    )
    queue.enqueue(
      'workflow/1/target',
      owner,
      async () => {
        calls.push('latest')
      },
      'event',
    )
    await settle()
    expect(calls).toEqual(['active'])
    gate.resolve()
    await settle()
    expect(calls).toEqual(['active', 'latest'])
  })

  it('prioritizes changed rows while alternating with an untouched background backlog', async () => {
    const queue = createCanvasPreflightQueue(1)
    const gate = deferred()
    const owner = Symbol('mounted')
    const calls: string[] = []
    queue.enqueue('active', owner, () => gate.promise)
    for (const name of ['background-1', 'background-2']) {
      queue.enqueue(name, owner, async () => {
        calls.push(name)
      })
    }
    for (const name of ['event-1', 'event-2', 'event-3']) {
      queue.enqueue(
        name,
        owner,
        async () => {
          calls.push(name)
        },
        'event',
      )
    }
    gate.resolve()
    for (let index = 0; index < 5; index += 1) await settle()
    expect(calls).toEqual(['event-1', 'background-1', 'event-2', 'background-2', 'event-3'])
  })

  it('releases rejected and synchronously throwing tasks without caching their outcomes', async () => {
    const queue = createCanvasPreflightQueue(1)
    const owner = Symbol('mounted')
    const calls: string[] = []
    queue.enqueue('workflow/1/target', owner, () => Promise.reject(new Error('transient IPC failure')))
    queue.enqueue('throws', owner, () => {
      throw new Error('synchronous IPC failure')
    })
    queue.enqueue('workflow/1/target', owner, async () => {
      calls.push('fresh retry')
    })
    for (let index = 0; index < 3; index += 1) await settle()
    expect(calls).toEqual(['fresh retry'])
  })
})
