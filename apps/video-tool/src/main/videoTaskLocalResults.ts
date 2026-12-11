import { stat } from 'node:fs/promises'
import { inspectVideoInputFile } from './assets/VideoInputMediaFacts'

import type { VideoTask } from '@hoodmagic/video-core'
import type { VideoToolData } from '@hoodmagic/storage'

import { toControlledMediaArtifactUrl } from './media/registerMediaArtifactProtocol'
import { VideoResultStoreError, type VideoResultStore } from './videos/videoResultStore'
import {
  markVideoLocalSaveFailed,
  markVideoLocalSavePending,
  markVideoLocalSaveSucceeded,
  repairVideoTaskMediaUrls,
} from './videoTaskMediaProjection'
import type { VideoToolDataStore } from './videoToolDataStore'

const outputDurationForFile = async (filePath: string): Promise<number | undefined> => {
  try {
    const duration = (await inspectVideoInputFile(filePath, 'Video')).durationSeconds
    return typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : undefined
  } catch {
    // Unsupported or unavailable originals stay unknown; local-save success does not imply probe success.
    return undefined
  }
}

const DEFAULT_LOCAL_SAVE_RETRY_DELAYS_MS = [5_000, 30_000] as const

const defaultScheduleLocalSaveRetry = (callback: () => Promise<void>, delayMs: number): void => {
  const timer = setTimeout(() => {
    void callback()
  }, delayMs)
  timer.unref()
}

type PersistExistingVideoTask = (
  taskId: string,
  update: (latestTask: VideoTask) => VideoTask,
  beforeMutation?: (data: VideoToolData) => void | Promise<void>,
) => Promise<VideoTask | undefined>

type VideoTaskLocalResultsOptions = {
  dataStore: VideoToolDataStore
  videoResultStore: (Pick<VideoResultStore, 'persist'> & Partial<Pick<VideoResultStore,'persistBytes'>>) | undefined
  localSaveRetryDelaysMs: readonly number[] | undefined
  scheduleLocalSaveRetry: ((callback: () => Promise<void>, delayMs: number) => void) | undefined
  persistExistingTask: PersistExistingVideoTask
}

/** Internal callbacks, never persisted or exposed over IPC/MCP. */
export type VideoTaskLocalResultAdmission = Readonly<{
  beforeStart(data: VideoToolData): Promise<void>
  started(): void
  assertOriginal(data: VideoToolData): void
  rejectInFlight(): never
}>

/** Emitted only after the real materializer reports a typed known failure and
 * that same original task's failed-state publication naturally completed. */
export class VideoTaskLocalRecoveryFailedError extends Error {
  constructor(readonly task: VideoTask, readonly failure: VideoResultStoreError) {
    super('video_original_materialization_failed'); this.name = 'VideoTaskLocalRecoveryFailedError'
  }
}

export class VideoTaskLocalResults {
  private readonly dataStore: VideoToolDataStore
  private readonly videoResultStore: (Pick<VideoResultStore, 'persist'> & Partial<Pick<VideoResultStore,'persistBytes'>>) | undefined
  private readonly localSaveRetryDelaysMs: readonly number[]
  private readonly scheduleLocalSaveRetry: (callback: () => Promise<void>, delayMs: number) => void
  private readonly persistExistingTask: PersistExistingVideoTask
  private readonly inlineOutputs = new Map<string, Uint8Array>()
  retainInlineOutput(taskId:string, data:string, mimeType:string|undefined):void {
    if(mimeType!=='video/mp4'||data.length>180*1024*1024||data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/u.test(data))throw new Error('video_inline_output_invalid')
    const bytes=Buffer.from(data,'base64')
    if(bytes.toString('base64')!==data||bytes.length<12||bytes.toString('ascii',4,8)!=='ftyp')throw new Error('video_inline_output_invalid')
    this.inlineOutputs.delete(taskId)
    while (this.inlineOutputs.size && [...this.inlineOutputs.values()].reduce((total,item)=>total+item.byteLength,bytes.byteLength)>256*1024*1024) this.inlineOutputs.delete(this.inlineOutputs.keys().next().value!)
    this.inlineOutputs.set(taskId,bytes)
  }
  hasInlineOutput(taskId:string):boolean{return this.inlineOutputs.has(taskId)}
  private readonly localSaveInFlight = new Map<string, Promise<VideoTask | undefined>>()
  private readonly scheduledLocalSaveRetries = new Map<string, number>()
  private readonly localSaveRetryGenerations = new Map<string, number>()

  constructor(options: VideoTaskLocalResultsOptions) {
    this.dataStore = options.dataStore
    this.videoResultStore = options.videoResultStore
    this.localSaveRetryDelaysMs = options.localSaveRetryDelaysMs ?? DEFAULT_LOCAL_SAVE_RETRY_DELAYS_MS
    this.scheduleLocalSaveRetry = options.scheduleLocalSaveRetry ?? defaultScheduleLocalSaveRetry
    this.persistExistingTask = options.persistExistingTask
  }

  get enabled(): boolean {
    return this.videoResultStore !== undefined
  }

  async isExistingLocalFile(filePath: string): Promise<boolean> {
    try {
      return (await stat(filePath)).isFile()
    } catch {
      return false
    }
  }

  persist(taskId: string, retryAttempt: number, admission?: VideoTaskLocalResultAdmission): Promise<VideoTask | undefined> {
    const existing = this.localSaveInFlight.get(taskId)

    if (existing) {
      // Never join an unguarded download and label its effects as this scoped recovery.
      if (admission) admission.rejectInFlight()
      return existing
    }

    let tracked!: Promise<VideoTask | undefined>

    tracked = this.runLocalResultPersistence(taskId, retryAttempt, admission).finally(() => {
      if (this.localSaveInFlight.get(taskId) === tracked) {
        this.localSaveInFlight.delete(taskId)
      }
    })

    this.localSaveInFlight.set(taskId, tracked)

    return tracked
  }

  private async runLocalResultPersistence(taskId: string, retryAttempt: number, admission?: VideoTaskLocalResultAdmission): Promise<VideoTask | undefined> {
    if (!this.videoResultStore) return undefined

    const data = await this.dataStore.read()

    let task = data.tasks.find((candidate) => candidate.id === taskId)

    if (!task) return undefined

    task = repairVideoTaskMediaUrls(task)
    if (task.status !== 'succeeded') return task

    const existingLocalFilePath = task.localFilePath

    if (existingLocalFilePath && (await this.isExistingLocalFile(existingLocalFilePath))) {
      const existingTaskId = task.id

      const existingLocalFileUrl = toControlledMediaArtifactUrl(task.id)
      const outputDurationSeconds = task.outputDurationSeconds ?? await outputDurationForFile(existingLocalFilePath)
      const savedTask = await this.persistExistingTask(existingTaskId, (latestTask) =>
        markVideoLocalSaveSucceeded(
          latestTask,

          existingLocalFilePath,

          existingLocalFileUrl,
          outputDurationSeconds,
        ),
        admission ? async current => { await admission.beforeStart(current); admission.started() } : undefined,
      )

      this.invalidateScheduledLocalSaveRetry(existingTaskId)

      return savedTask
    }

    if (!task.videoUrl && !this.hasInlineOutput(task.id)) return task

    if (admission) {
      // Explicit scoped recovery admits after native reads/DNS preparation.
      // Do not publish a pending marker first: a later refusal must leave zero
      // download/write effects and must not enter the local failure/retry path.
      let started = false
      const beforeStart = async (): Promise<void> => {
        await admission.beforeStart(await this.dataStore.read())
        started = true
        this.invalidateScheduledLocalSaveRetry(task!.id)
        admission.started()
      }
      const inline = this.inlineOutputs.get(task.id)
      if (inline && !this.videoResultStore.persistBytes) throw new Error('video_inline_storage_unavailable')
      let result: Awaited<ReturnType<VideoResultStore['persist']>>
      try {
        result = inline && this.videoResultStore.persistBytes
          ? await this.videoResultStore.persistBytes(task.id, inline, 'video/mp4', beforeStart)
          : await this.videoResultStore.persist(task.id, task.videoUrl!, beforeStart)
      } catch (error) {
        // Exact guard rejections retain their original error/code and cannot
        // write failed metadata or schedule an unguarded automatic retry.
        if (!started || !(error instanceof VideoResultStoreError)) throw error
        const failed = await this.persistExistingTask(task.id, latest => markVideoLocalSaveFailed(latest), current => admission.assertOriginal(current))
        if (!failed) throw new Error('video_recovery_failure_receipt_missing')
        throw new VideoTaskLocalRecoveryFailedError(failed, error)
      }
      this.inlineOutputs.delete(task.id)
      const duration = await outputDurationForFile(result.filePath)
      // Materialization has already started. Probe/receipt/CAS failures are not
      // converted to a known no-effect refusal or an automatic retry.
      const saved = await this.persistExistingTask(task.id, latest => markVideoLocalSaveSucceeded(latest, result.filePath, result.fileUrl, duration), async current => {
        if (started) admission.assertOriginal(current)
        else { await admission.beforeStart(current); admission.started() }
      })
      this.invalidateScheduledLocalSaveRetry(task.id)
      return saved
    }

    if (task.localSaveStatus !== 'pending' || task.localSaveError || task.localFilePath || task.localFileUrl) {
      task = await this.persistExistingTask(task.id, (latestTask) => {
        const normalizedTask = repairVideoTaskMediaUrls(latestTask)
        return normalizedTask.status === 'succeeded' && (normalizedTask.videoUrl || this.hasInlineOutput(normalizedTask.id))
          ? markVideoLocalSavePending(normalizedTask)
          : latestTask
      })

      if (!task || task.status !== 'succeeded' || (!task.videoUrl && !this.hasInlineOutput(task.id))) return task
    }

    try {
      const inline=this.inlineOutputs.get(task.id)
      if (inline && !this.videoResultStore.persistBytes) throw new Error('video_inline_storage_unavailable')
      if (!inline && !task.videoUrl) throw new Error('video_output_unavailable')
      const result = inline && this.videoResultStore.persistBytes
        ? await this.videoResultStore.persistBytes(task.id,inline,'video/mp4')
        : await this.videoResultStore.persist(task.id,task.videoUrl!)
      this.inlineOutputs.delete(task.id)
      const outputDurationSeconds = await outputDurationForFile(result.filePath)

      const savedTask = await this.persistExistingTask(task.id, (latestTask) =>
        latestTask.status === 'succeeded'
          ? markVideoLocalSaveSucceeded(latestTask, result.filePath, result.fileUrl, outputDurationSeconds)
          : latestTask,
      )

      this.invalidateScheduledLocalSaveRetry(task.id)

      return savedTask
    } catch {
      const failedTask = await this.persistExistingTask(task.id, (latestTask) =>
        latestTask.status === 'succeeded' ? markVideoLocalSaveFailed(latestTask) : latestTask,
      )

      if (failedTask?.status === 'succeeded') {
        this.scheduleNextLocalSaveRetry(task.id, retryAttempt)
      }

      return failedTask
    }
  }

  private scheduleNextLocalSaveRetry(taskId: string, retryAttempt: number): void {
    const delayMs = this.localSaveRetryDelaysMs[retryAttempt]

    if (delayMs === undefined || this.scheduledLocalSaveRetries.has(taskId)) return

    const generation = this.localSaveRetryGenerations.get(taskId) ?? 0

    this.scheduledLocalSaveRetries.set(taskId, generation)

    this.scheduleLocalSaveRetry(async () => {
      if (this.scheduledLocalSaveRetries.get(taskId) !== generation) return
      this.scheduledLocalSaveRetries.delete(taskId)
      // A previous timer may observe a later guarded recovery. Its caller
      // retains the exact refusal; this detached observer must end naturally.
      await this.persist(taskId, retryAttempt + 1).catch(() => undefined)
    }, delayMs)
  }

  invalidateScheduledLocalSaveRetry(taskId: string): void {
    this.scheduledLocalSaveRetries.delete(taskId)

    this.localSaveRetryGenerations.set(taskId, (this.localSaveRetryGenerations.get(taskId) ?? 0) + 1)
  }
}

export { downloadVideoForTask } from './videoTaskLocalFiles'
