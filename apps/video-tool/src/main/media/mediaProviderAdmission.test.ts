import { describe, expect, it } from 'vitest'
import { MediaProviderAdmissionCoordinator } from './mediaProviderAdmission'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('provider configuration admission boundary', () => {
  it('finishes accepted registration before deletion and revalidates later admissions after deletion', async () => {
    const admission = new MediaProviderAdmissionCoordinator()
    const registered = deferred()
    const release = deferred()
    const events: string[] = []
    let exists = true
    const first = admission.run('provider-a', async () => {
      registered.resolve()
      await release.promise
      events.push('accepted')
    })
    await registered.promise
    const deletion = admission.runExclusive(async () => {
      events.push('deleted')
      exists = false
    })
    const later = admission.run('provider-a', async () => {
      events.push(exists ? 'unsafe' : 'rejected')
    })
    release.resolve()
    await Promise.all([first, deletion, later])
    expect(events).toEqual(['accepted', 'deleted', 'rejected'])
  })

  it('allows independent providers to register concurrently and releases failed mutations', async () => {
    const admission = new MediaProviderAdmissionCoordinator()
    const release = deferred()
    const started = deferred()
    const first = admission.run('a', async () => {
      started.resolve()
      await release.promise
    })
    await started.promise
    await admission.run('b', async () => undefined)
    release.resolve()
    await first
    await expect(
      admission.runExclusive(async () => {
        throw new Error('transaction failed')
      }),
    ).rejects.toThrow('transaction failed')
    await expect(admission.run('a', async () => 'retry')).resolves.toBe('retry')
  })
})
