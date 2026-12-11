import { describe, expect, it, vi } from 'vitest'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'

const deferred = <T = void>() => { let resolve!: (value: T | PromiseLike<T>) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
const fixture = () => createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] })

describe('Creative project deletion admission barrier', () => {
  it('closes new project admissions synchronously, drains an existing acceptance, and does not wait for another project', async () => {
    const barrier = fixture(), accepted = deferred(), entered = deferred(), other = deferred(), deleting = vi.fn()
    const first = barrier.runProject('A', async () => { entered.resolve(); await accepted.promise })
    await entered.promise
    const second = barrier.runProject('B', () => other.promise)
    const deletion = barrier.runDeletion('A', deleting)
    await expect(barrier.runProject('A', async () => 'must not execute')).rejects.toMatchObject({ code: 'project_deletion_in_progress' })
    expect(deleting).not.toHaveBeenCalled()
    accepted.resolve(); await first; await deletion
    expect(deleting).toHaveBeenCalledTimes(1)
    expect(await barrier.runProject('A', async () => 'preflight failure/success released lease')).toBe('preflight failure/success released lease')
    other.resolve(); await second
  })

  it('rejects an old asynchronous ownership answer even when deletion has already finished', async () => {
    const barrier = fixture(), answer = deferred<readonly string[]>(), lookupEntered = deferred(), effect = vi.fn()
    const pending = barrier.runResolved(async () => { lookupEntered.resolve(); return answer.promise }, effect)
    await lookupEntered.promise
    await barrier.runDeletion('A', async () => undefined)
    answer.resolve(['A'])
    await expect(pending).rejects.toMatchObject({ code: 'project_admission_stale' })
    expect(effect).not.toHaveBeenCalled()
    expect(await barrier.runResolved(async () => [], async () => 'now detached and independent')).toBe('now detached and independent')
  })

  it('lets unrelated ownership lookup and project activity survive another project deletion', async () => {
    const barrier = fixture(), answer = deferred<readonly string[]>(), lookupEntered = deferred(), deleting = deferred(), inDelete = deferred()
    const unrelated = barrier.runResolved(async () => { lookupEntered.resolve(); return answer.promise }, async () => 'B accepted')
    await lookupEntered.promise
    const deletion = barrier.runDeletion('A', async () => { inDelete.resolve(); await deleting.promise })
    await inDelete.promise
    answer.resolve(['B']); expect(await unrelated).toBe('B accepted')
    expect(await barrier.runProject('B', async () => 'B remains editable')).toBe('B remains editable')
    deleting.resolve(); await deletion
  })

  it('rejects current ownership within deletion and releases a failed deletion without replaying the waiting operation', async () => {
    const barrier = fixture(), deleting = deferred(), entered = deferred(), effect = vi.fn()
    const deletion = barrier.runDeletion('A', async () => { entered.resolve(); await deleting.promise; throw new Error('authoritative active task') })
    const rejection = expect(deletion).rejects.toThrow('authoritative active task')
    await entered.promise
    await expect(barrier.runResolved(async () => ['A'], effect)).rejects.toMatchObject({ code: 'project_deletion_in_progress' })
    deleting.resolve(); await rejection
    expect(effect).not.toHaveBeenCalled()
    await barrier.runProject('A', effect); expect(effect).toHaveBeenCalledTimes(1)
  })

  it('reserves all exact project identities for a multi-project admission and rejects concurrent deletion of the same project', async () => {
    const barrier = fixture(), release = deferred(), entered = deferred(), deleteA = vi.fn(), deleteB = vi.fn()
    const admission = barrier.runResolved(async () => ['A', 'B', 'A'], async () => { entered.resolve(); await release.promise })
    await entered.promise
    const first = barrier.runDeletion('A', deleteA), second = barrier.runDeletion('B', deleteB)
    await expect(barrier.runDeletion('A', async () => undefined)).rejects.toMatchObject({ code: 'project_deletion_in_progress' })
    expect(deleteA).not.toHaveBeenCalled(); expect(deleteB).not.toHaveBeenCalled()
    release.resolve(); await admission; await first; await second
    expect(deleteA).toHaveBeenCalledTimes(1); expect(deleteB).toHaveBeenCalledTimes(1)
  })

  it('releases admission when the admitted command fails and rejects invalid resolver identities before effects', async () => {
    const barrier = fixture(), effect = vi.fn()
    await expect(barrier.runProject('A', async () => { throw new Error('durable acceptance failed') })).rejects.toThrow('durable acceptance failed')
    await expect(barrier.runResolved(async () => [' A '], effect)).rejects.toThrow('valid creative project identity')
    await expect(barrier.runResolved(async () => { throw new Error('lookup failed') }, effect)).rejects.toThrow('lookup failed')
    await barrier.runDeletion('A', effect); expect(effect).toHaveBeenCalledTimes(1)
  })
})
