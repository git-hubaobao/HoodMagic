import type { VideoToolSettings } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const materializer = vi.hoisted(() => ({
  create: vi.fn(),
  persist: vi.fn(),
}))

vi.mock('./videos/videoResultStore', () => ({
  VideoResultStore: class {
    constructor(options: { directory: string }) {
      materializer.create(options)
    }

    persist = materializer.persist
  },
}))

import { downloadVideoForTask } from './videoTaskLocalFiles'

const task = (patch: Partial<VideoTask> = {}): VideoTask =>
  ({
    id: 'task-1',
    provider: 'volcengine',
    videoUrl: 'https://provider.example.test/result.mp4?signature=private',
    ...patch,
  }) as VideoTask

const settings = (patch: Partial<VideoToolSettings> = {}): VideoToolSettings =>
  ({ objectStorage: {}, ...patch }) as VideoToolSettings

describe('downloadVideoForTask', () => {
  beforeEach(() => {
    materializer.create.mockReset()
    materializer.persist.mockReset()
    materializer.persist.mockResolvedValue({
      filePath: 'C:\\downloads\\task-1.webm',
      fileUrl: 'hoodmagic-media://artifact/task-1',
    })
  })

  it('uses guarded result materialization instead of deriving a local file from an untrusted URL', async () => {
    const source = task({ videoUrl: 'https://provider.example.test/result.exe?signature=private' })

    await expect(
      downloadVideoForTask(source, settings({ downloadDirectory: ' C:\\downloads ' }), 'C:\\fallback'),
    ).resolves.toBe('C:\\downloads\\task-1.webm')

    expect(materializer.create).toHaveBeenCalledExactlyOnceWith({ directory: 'C:\\downloads' })
    expect(materializer.persist).toHaveBeenCalledExactlyOnceWith(source.id, source.videoUrl)
  })

  it('preserves the configured download directory before the fallback directory', async () => {
    await downloadVideoForTask(task(), settings({ downloadDirectory: 'C:\\global' }), 'C:\\fallback')

    expect(materializer.create).toHaveBeenCalledExactlyOnceWith({ directory: 'C:\\global' })
  })

  it('fails before creating a store when no source URL or destination directory is available', async () => {
    const taskWithoutVideoUrl = task()
    delete taskWithoutVideoUrl.videoUrl

    await expect(downloadVideoForTask(taskWithoutVideoUrl, settings(), 'C:\\fallback')).rejects.toThrow(
      'No video URL is available',
    )
    await expect(downloadVideoForTask(task(), settings(), undefined)).rejects.toThrow(
      'No video download directory is configured',
    )

    expect(materializer.create).not.toHaveBeenCalled()
  })

  it('propagates guarded materialization failures without weakening their fail-closed error code', async () => {
    const failure = Object.assign(new Error('video_address_not_public'), { code: 'video_address_not_public' })
    materializer.persist.mockRejectedValueOnce(failure)

    await expect(downloadVideoForTask(task(), settings(), 'C:\\fallback')).rejects.toBe(failure)
    expect(materializer.persist).toHaveBeenCalledOnce()
  })
})
