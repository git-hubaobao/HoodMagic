import type { VideoToolSettings } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'

import { VideoResultStore } from './videos/videoResultStore'

export const downloadVideoForTask = async (
  task: VideoTask,
  settings: VideoToolSettings,
  defaultDownloadDirectory?: string,
  beforeStart?: () => Promise<void>,
): Promise<string> => {
  if (!task.videoUrl) {
    throw new Error('No video URL is available for this task.')
  }

  const configuredDirectory = settings.downloadDirectory ?? settings.providers?.[task.provider]?.downloadDirectory
  const downloadDirectory = configuredDirectory?.trim() || defaultDownloadDirectory
  if (!downloadDirectory) {
    throw new Error('No video download directory is configured.')
  }

  const resultStore = new VideoResultStore({ directory: downloadDirectory })
  return (await (beforeStart
    ? resultStore.persist(task.id, task.videoUrl, beforeStart)
    : resultStore.persist(task.id, task.videoUrl))).filePath
}
