import { expect, it } from 'vitest'
import { TextDocumentWorkerSlots } from './TextDocumentWorkerSlots'

it('reserves a released worker slot for its waiter before a new call can race the wake-up', async () => {
  const slots = new TextDocumentWorkerSlots(2)
  const releaseFirst = await slots.acquire(), releaseSecond = await slots.acquire()
  let releaseThird: (() => void) | undefined, releaseFourth: (() => void) | undefined
  const third = slots.acquire().then(release => { releaseThird = release })
  releaseFirst()
  const fourth = slots.acquire().then(release => { releaseFourth = release })
  await third
  expect(releaseThird).toBeTypeOf('function'); expect(releaseFourth).toBeUndefined()
  releaseThird!(); await fourth
  releaseSecond(); releaseFourth!()
  // Duplicate cleanup cannot create an extra vacant slot.
  releaseFourth!()
  const again = await slots.acquire(); again()
})

it('removes cancelled waiters and returns a slot cancelled during hand-off to the next waiter', async () => {
  const slots = new TextDocumentWorkerSlots(1), releaseFirst = await slots.acquire()
  const cancelled = new AbortController(), handedOff = new AbortController()
  const queued = slots.acquire(cancelled.signal)
  cancelled.abort(new Error('queued-cancel'))
  await expect(queued).rejects.toThrow('queued-cancel')
  const second = slots.acquire(handedOff.signal), third = slots.acquire()
  releaseFirst(); handedOff.abort(new Error('handoff-cancel'))
  await expect(second).rejects.toThrow('handoff-cancel')
  const releaseThird = await third; releaseThird()
})
