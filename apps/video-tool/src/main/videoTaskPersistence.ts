import { upsertUsageForVideoTask, upsertVideoTask, type VideoToolData } from '@hoodmagic/storage'
import { VideoProviderError } from '@hoodmagic/provider-adapters'
import type { VideoTask } from '@hoodmagic/video-core'

import type { TaskEventBus } from './taskEventBus'
import type { VideoTaskLocalResults } from './videoTaskLocalResults'
import { markVideoLocalSavePending, repairVideoTaskMediaUrls, toRendererVideoTask } from './videoTaskMediaProjection'
import type { VideoToolDataStore } from './videoToolDataStore'
import { isProviderModelTaskRemoved } from './media/ProviderModelRemoval'

type VideoTaskPersistenceOptions = {
  dataStore: VideoToolDataStore
  eventBus: TaskEventBus
  localResults: VideoTaskLocalResults
}

export class VideoTaskPersistence {
  private readonly dataStore: VideoToolDataStore
  private readonly eventBus: TaskEventBus
  private readonly localResults: VideoTaskLocalResults

  constructor(options: VideoTaskPersistenceOptions) {
    this.dataStore = options.dataStore
    this.eventBus = options.eventBus
    this.localResults = options.localResults
  }

  async persistTask(task: VideoTask, eventType: 'created' | 'updated'): Promise<VideoTask> {
    const normalizedTask = repairVideoTaskMediaUrls(task)
    const nextData = await this.dataStore.transact((currentData) =>
      this.upsertTaskAndUsage(currentData, normalizedTask),
    )

    const savedTask = nextData.tasks.find((item) => item.id === normalizedTask.id)
    if (!savedTask) throw new VideoProviderError('chat_owner_unavailable', 'The originating Chat was removed before generation could be accepted.')

    this.eventBus.emit({ type: eventType, task: toRendererVideoTask(savedTask) })
    return savedTask
  }

  async persistProviderTask(initialTask: VideoTask, providerTask: VideoTask): Promise<VideoTask | undefined> {
    let savedTask: VideoTask | undefined

    await this.dataStore.transact((currentData) => {
      const latestTask = currentData.tasks.find((task) => task.id === initialTask.id)

      if (!latestTask) {
        return currentData
      }
      if (latestTask.error?.code === 'model_removed' || isProviderModelTaskRemoved(currentData, latestTask)) {
        savedTask = latestTask
        return currentData
      }

      let normalizedTask = repairVideoTaskMediaUrls(this.mergeProviderTaskResult(latestTask, initialTask, providerTask))

      if (
        this.localResults.enabled &&
        normalizedTask.status === 'succeeded' &&
        (normalizedTask.videoUrl || this.localResults.hasInlineOutput(normalizedTask.id)) &&
        !normalizedTask.localFilePath
      ) {
        normalizedTask = markVideoLocalSavePending(normalizedTask)
      }

      const nextData = this.upsertTaskAndUsage(currentData, normalizedTask)

      savedTask = nextData.tasks.find((task) => task.id === normalizedTask.id) ?? normalizedTask

      return nextData
    })

    if (!savedTask) {
      return undefined
    }

    this.eventBus.emit({ type: 'updated', task: toRendererVideoTask(savedTask) })
    if (savedTask.localSaveStatus === 'pending') {
      void this.localResults.persist(savedTask.id, 0)
    }

    return savedTask
  }

  async persistExistingTask(
    taskId: string,

    update: (latestTask: VideoTask) => VideoTask,
    beforeMutation?: (data: VideoToolData) => void | Promise<void>,
  ): Promise<VideoTask | undefined> {
    let savedTask: VideoTask | undefined

    await this.dataStore.transact(async (currentData) => {
      // Main-only native admission after the transaction acquired its actual
      // current snapshot, before any mutation or file publication.
      if (beforeMutation) await beforeMutation(currentData)
      const latestTask = currentData.tasks.find((task) => task.id === taskId)

      if (!latestTask) {
        return currentData
      }

      const normalizedTask = latestTask.error?.code === 'model_removed' ? latestTask : repairVideoTaskMediaUrls(update(latestTask))
      const nextData = this.upsertTaskAndUsage(currentData, normalizedTask)

      savedTask = nextData.tasks.find((task) => task.id === normalizedTask.id) ?? normalizedTask

      return nextData
    })

    if (!savedTask) {
      return undefined
    }

    this.eventBus.emit({ type: 'updated', task: toRendererVideoTask(savedTask) })
    return savedTask
  }

  mergeProviderTaskResult(latestTask: VideoTask, initialTask: VideoTask, providerTask: VideoTask): VideoTask {
    const coordinatorOwnedFields = new Set<keyof VideoTask>([
      'id',

      'providerTaskId',

      'provider',

      'providerProfileId',

      'providerBaseUrl',

      'protocol',

      'upstreamModel',

      'origin',

      'conversationId',

      'prompt',

      'mode',

      'request',
      'acceptedRecipe',

      'tokenEstimateSnapshot',

      'createdAt',

      'hidden',

      'localFilePath',

      'localFileUrl',

      'localSaveStatus',
      'outputDurationSeconds',

      'localSaveError',
    ])

    const providerChanges: Partial<VideoTask> = {}

    for (const key of Object.keys(providerTask) as Array<keyof VideoTask>) {
      if (coordinatorOwnedFields.has(key)) {
        continue
      }

      if (JSON.stringify(providerTask[key]) === JSON.stringify(initialTask[key])) {
        continue
      }

      Object.assign(providerChanges, { [key]: providerTask[key] })
    }

    const merged: VideoTask = {
      ...latestTask,

      ...providerChanges,

      id: latestTask.id,

      providerTaskId:
        latestTask.providerTaskId ?? initialTask.providerTaskId ?? providerTask.providerTaskId ?? providerTask.id,
    }

    if (providerTask.status === 'succeeded') {
      delete merged.error
    }
    if (providerTask.status !== 'unknown' && ['video_task_submission_unknown', 'video_task_cancellation_unknown'].includes(merged.error?.code ?? '')) delete merged.error

    if (latestTask.origin?.kind === 'workflow') delete merged.request

    return merged
  }

  private upsertTaskAndUsage(data: VideoToolData, task: VideoTask): VideoToolData {
    const withTask = upsertVideoTask(data, task)
    if (withTask === data && !data.tasks.some(item => item.id === task.id)) return data

    const savedTask = withTask.tasks.find((candidate) => candidate.id === task.id) ?? task

    return {
      ...withTask,

      usageRecords: upsertUsageForVideoTask(withTask.usageRecords, savedTask),
    }
  }
}
