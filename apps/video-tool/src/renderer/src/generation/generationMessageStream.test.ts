import type { ImageTask } from '@hoodmagic/image-core'
import type { VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { mergeGenerationTimeline } from './generationTimeline'
import {
  buildGenerationDateGroups,
  formatGenerationEntryTime,
  imageGenerationMetadata,
  isNearGenerationBottom,
  isTerminalImageTask,
  isTerminalVideoTask,
  videoGenerationMetadata,
} from './generationMessageStream'

const imageTask = (id: string, createdAt: string, status: ImageTask['status'] = 'succeeded'): ImageTask => ({
  id,
  type: 'image_generation',
  status,
  request: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'gpt-image-1',
    configurationFingerprint: 'fingerprint-1',
    prompt: `prompt-${id}`,
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 2,
    origin: { kind: 'chat', workspaceItemId: 'chat-a' },
  },
  createdAt,
  updatedAt: createdAt,
})

const videoTask = (id: string, createdAt: string, status: VideoTask['status'] = 'succeeded'): VideoTask => ({
  id,
  provider: 'hoodmagic',
  status,
  model: 'seedance-legacy',
  createdAt,
  updatedAt: createdAt,
  request: {
    provider: 'hoodmagic',
    model: 'seedance-1-5-pro',
    prompt: `prompt-${id}`,
    mode: 'text_only',
    content: [],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: true,
  },
})

describe('generation message stream presentation', () => {
  it('keeps same-millisecond kind and ID ordering consistent with the Main keyset boundary', () => {
    const at = '2026-10-02T00:00:00.000Z', image = imageTask('z-image', at), video = videoTask('a-video', at)
    const groups = buildGenerationDateGroups([{ kind: 'video', id: video.id, createdAt: at, task: video }, { kind: 'image', id: image.id, createdAt: at, task: image }], 'en')
    expect(groups.flatMap(group => group.entries.map(entry => entry.kind))).toEqual(['image', 'video'])
  })
  it('groups entries by local date and orders them oldest-to-newest without mutation', () => {
    const video = videoTask('later', '2026-07-22T09:00:00.000Z')
    const image = imageTask('earlier', '2026-07-22T08:00:00.000Z')
    const timeline = Object.freeze(mergeGenerationTimeline([video], [image]))

    const groups = buildGenerationDateGroups(timeline, 'en')

    expect(groups).toHaveLength(1)
    expect(groups[0]?.entries.map(({ id }) => id)).toEqual(['earlier', 'later'])
    expect(groups[0]?.label).not.toBe('2026-07-22T08:00:00.000Z')
    expect(timeline.map(({ id }) => id)).toEqual(['later', 'earlier'])
  })

  it('groups calendar-invalid timestamps safely without exposing their raw values', () => {
    const invalid = imageTask('invalid', '2026-02-30T00:00:00.000Z')
    const [group] = buildGenerationDateGroups(
      [
        {
          kind: 'image',
          id: invalid.id,
          createdAt: invalid.createdAt,
          task: invalid,
        },
      ],
      'en',
    )

    expect(group?.key).toBe('unknown')
    expect(group?.label).toBe('Unknown date')
    expect(group?.label).not.toContain('2026-02-30')
    expect(formatGenerationEntryTime(invalid.createdAt, 'en')).toBe('-')
  })

  it('emits compact credential-free image and video metadata', () => {
    expect(imageGenerationMetadata(imageTask('image-meta', '2026-07-22T08:00:00.000Z'), 'en')).toEqual([
      'gpt-image-1',
      'High',
      'PNG',
      '2 images',
    ])

    expect(videoGenerationMetadata(videoTask('video-meta', '2026-07-22T09:00:00.000Z'), 'en')).toEqual([
      'seedance-1-5-pro',
      '5s',
      '16:9',
      '720p',
      'Audio on',
    ])
  })

  it('localizes user-facing metadata copy while preserving opaque model names', () => {
    expect(imageGenerationMetadata(imageTask('image-zh', '2026-07-22T08:00:00.000Z'), 'zh')).toEqual([
      'gpt-image-1',
      '高质量',
      'PNG',
      '2 张图片',
    ])
    expect(
      videoGenerationMetadata(
        {
          ...videoTask('video-zh', '2026-07-22T09:00:00.000Z'),
          request: {
            ...videoTask('video-zh', '2026-07-22T09:00:00.000Z').request!,
            generateAudio: false,
          },
        },
        'zh',
      ),
    ).toEqual(['seedance-1-5-pro', '5 秒', '16:9', '720p', '音频关闭'])
  })

  it('recognizes terminal tasks and a 96px bottom tolerance', () => {
    expect(isTerminalImageTask(imageTask('queued', '2026-07-22T08:00:00.000Z', 'queued'))).toBe(false)
    expect(isTerminalImageTask(imageTask('failed', '2026-07-22T08:00:00.000Z', 'failed'))).toBe(true)
    expect(isTerminalVideoTask(videoTask('running', '2026-07-22T08:00:00.000Z', 'running'))).toBe(false)
    expect(isTerminalVideoTask(videoTask('expired', '2026-07-22T08:00:00.000Z', 'expired'))).toBe(true)
    expect(isNearGenerationBottom({ scrollTop: 804, clientHeight: 100, scrollHeight: 1000 })).toBe(true)
    expect(isNearGenerationBottom({ scrollTop: 700, clientHeight: 100, scrollHeight: 1000 })).toBe(false)
  })
})
