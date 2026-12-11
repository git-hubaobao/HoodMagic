import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { VideoTaskLocalResults } from './videoTaskLocalResults'
import { VideoToolDataStore } from './videoToolDataStore'
import { VideoResultStore } from './videos/videoResultStore'

describe('old native local-save retry observes a later guarded rejection', () => {
  test('ends the old scheduled callback naturally without changing the original guard rejection or retrying', async () => {
    const root = resolve('tmp', 'video-recovery-retry-observer', randomUUID())
    await mkdir(root, { recursive: true })
    const store = new VideoToolDataStore(join(root, 'video-tool-data.json'))
    const taskId = 'retry_observer_original'
    await store.transact(data => ({ ...data, tasks: [{
      id: taskId, provider: 'volcengine', status: 'succeeded', model: 'fixture-video',
      videoUrl: 'https://cdn.example.test/original.mp4',
      createdAt: '2026-11-14T00:00:00.000Z', updatedAt: '2026-11-14T00:00:00.000Z',
    }] }))
    const scheduled: Array<() => Promise<void>> = []
    let lookups = 0, downloads = 0, markEntered!: () => void, release!: () => void
    const entered = new Promise<void>(resolveEntered => { markEntered = resolveEntered })
    const held = new Promise<void>(resolveHeld => { release = resolveHeld })
    const nativeStore = new VideoResultStore({
      directory: join(root, 'generated-results'),
      lookup: async () => {
        if (++lookups === 2) { markEntered(); await held }
        return [{ address: '93.184.216.34', family: 4 }]
      },
      fetchImpl: async () => { downloads++; throw new Error('controlled first native GET failure') },
    })
    const local = new VideoTaskLocalResults({
      dataStore: store, videoResultStore: nativeStore,
      localSaveRetryDelaysMs: [10], scheduleLocalSaveRetry: callback => { scheduled.push(callback) },
      persistExistingTask: async (id, update, beforeMutation) => {
        const next = await store.transact(async data => {
          await beforeMutation?.(data)
          return { ...data, tasks: data.tasks.map(task => task.id === id ? update(task) : task) }
        })
        return next.tasks.find(task => task.id === id)
      },
    })
    // A real failed native GET creates the pre-existing automatic retry.
    await local.persist(taskId, 0)
    expect(scheduled).toHaveLength(1)
    expect(downloads).toBe(1)
    const before = (await store.read()).tasks[0]
    expect(before?.localSaveStatus).toBe('failed')
    const originalRejection = new Error('controlled_stopped_before_native_download')
    let started = 0
    const guarded = local.persist(taskId, 0, {
      beforeStart: async () => { throw originalRejection },
      started: () => { started++ }, assertOriginal: () => {},
      rejectInFlight: () => { throw new Error('unexpected second guarded caller') },
    }).then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
    await entered
    // The actual old native timer callback now joins the guarded in-flight run.
    const oldTimer = scheduled[0]!().then(() => ({ ok: true as const }), error => ({ ok: false as const, error }))
    release()
    const [guardedResult, timerResult] = await Promise.all([guarded, oldTimer])
    const after = (await store.read()).tasks[0]
    const evidence = resolve(process.env.HOODMAGIC_VIDEO_RETRY_OBSERVER_EVIDENCE ?? `../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/${process.env.HOODMAGIC_NATIVE_TARGET_EVIDENCE_PREFIX ?? 'video-retry-observer-formal'}`)
    await mkdir(evidence, { recursive: true })
    await writeFile(join(evidence, 'proof.json'), JSON.stringify({
      status: timerResult.ok ? 'Passed' : 'Failed',
      boundary: 'Actual VideoTaskLocalResults, VideoToolDataStore and VideoResultStore native GET/lookup path with controlled DNS/fetch and captured real native retry callback. Guard is a local controlled refusal, not full Harness stop, runtime, SDK transport, packaged Main or UI.',
      nativeLocalResults: 'Passed', realModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun',
      initialDownloads: 1, totalDownloads: downloads, lookups, scheduledCallbacks: scheduled.length, started,
      exactOriginalGuardRejection: !guardedResult.ok && guardedResult.error === originalRejection,
      oldAutomaticCallbackNaturalCompletion: timerResult.ok,
      oldAutomaticCallbackError: !timerResult.ok ? String(timerResult.error) : null,
      originalNativeTaskUnchangedAfterRefusal: JSON.stringify(before) === JSON.stringify(after), before, after,
    }, null, 2) + '\n')
    expect(guardedResult.ok).toBe(false)
    if (!guardedResult.ok) expect(guardedResult.error).toBe(originalRejection)
    expect(downloads).toBe(1)
    expect(started).toBe(0)
    expect(after).toEqual(before)
    expect(scheduled).toHaveLength(1)
    // Default production scheduling voids this callback, so rejection escapes
    // as an unhandled promise. It must only observe the guarded refusal.
    expect(timerResult.ok).toBe(true)
  }, 15_000)
})
