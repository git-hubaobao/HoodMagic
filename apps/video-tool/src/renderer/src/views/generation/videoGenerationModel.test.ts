import { describe, expect, it } from 'vitest'
import {
  buildVideoGenerationRequest,
  FIXED_VIDEO_DURATIONS,
  resolveRuntimeVideoDraft,
  videoMaterialIssue,
  videoModeSupported,
} from './videoGenerationModel'

describe('Chat explicit video intent', () => {
  it('preserves first/last mode and roles rather than inferring reference from attachments', () => {
    const request = buildVideoGenerationRequest({
      workspaceItemId: 'chat-a',
      modelConfigId: 'sd2',
      model: 'SD2',
      prompt: 'Move',
      videoGenerationMode: 'first_last_frame',
      selectedMedia: [
        { id: 'a', name: 'a', url: 'asset://a', type: 'Image', role: 'first_frame' },
        { id: 'b', name: 'b', url: 'asset://b', type: 'Image', role: 'last_frame' },
      ],
      resolution: '720p',
      ratio: '9:16',
      duration: '11',
      generateAudio: true,
      seed: '',
      watermark: true,
      returnLastFrame: true,
      useWebSearch: false,
    } as Parameters<typeof buildVideoGenerationRequest>[0])
    expect(request.mode).toBe('first_last_frame')
    expect(request.content?.slice(1).map((item) => ('role' in item ? item.role : undefined))).toEqual([
      'first_frame',
      'last_frame',
    ])
    expect(request.duration).toBe(11)
  })
})

describe('video materials and capability readiness', () => {
  const image = (role: 'first_frame' | 'last_frame' | 'reference_image', id: string = role) => ({
    id,
    name: id,
    url: `asset://${id}`,
    type: 'Image' as const,
    role,
  })
  const video = {
    id: 'video',
    name: 'video',
    url: 'asset://video',
    type: 'Video' as const,
    role: 'reference_video' as const,
  }
  const audio = {
    id: 'audio',
    name: 'audio',
    url: 'asset://audio',
    type: 'Audio' as const,
    role: 'reference_audio' as const,
  }
  it('keeps supported modes selectable while independently blocking missing/conflicting inputs', () => {
    expect(
      videoModeSupported('first_last_frame', {
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
        supportsOmniReference: false,
      }),
    ).toBe(true)
    expect(
      videoModeSupported('reference', {
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
        supportsOmniReference: false,
      }),
    ).toBe(false)
    expect(videoMaterialIssue('first_last_frame', [], '', false)).toBe('first_last_frame')
    expect(
      videoMaterialIssue('first_last_frame', [image('first_frame'), image('last_frame')], '', false),
    ).toBeUndefined()
    expect(
      videoMaterialIssue('first_last_frame', [image('first_frame'), image('first_frame', 'duplicate')], '', false),
    ).toBe('first_last_frame')
    expect(videoMaterialIssue('first_last_frame', [image('first_frame'), image('last_frame'), video], '', false)).toBe(
      'first_last_frame',
    )
    expect(videoMaterialIssue('reference', [image('first_frame')], '', false)).toBe('roles')
  })
  it('validates media per type without truncating mixed references or accepting audio alone', () => {
    const media = [...Array.from({ length: 9 }, (_, i) => image('reference_image', String(i))), video, audio]
    expect(videoMaterialIssue('reference', media, '', false)).toBeUndefined()
    expect(media).toHaveLength(11)
    expect(videoMaterialIssue('reference', [...media, image('reference_image', '10')], '', false)).toBe('limit')
    expect(videoMaterialIssue('reference', [audio], '', false)).toBe('visual')
    expect(videoMaterialIssue('reference', [video], '', false)).toBeUndefined()
    expect(videoMaterialIssue('reference', [video], '', true)).toBe('uploading')
    expect(videoMaterialIssue('text_only', media, 'Move', false)).toBeUndefined()
  })
  it('keeps all documented integer durations plus the wire automatic sentinel', () => {
    expect(FIXED_VIDEO_DURATIONS).toEqual([-1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
  })
  it('preserves selected values during an empty catalog refresh', () => {
    const draft = {
      modelConfigId: 'sd2',
      model: 'SD2',
      resolution: '4k' as const,
      ratio: '9:16' as const,
      duration: 14,
      generateAudio: true,
      useWebSearch: true,
      returnLastFrame: true,
    }
    expect(resolveRuntimeVideoDraft(draft, { schemaVersion: 1, models: [], defaults: {}, retiredModels: [] })).toEqual(
      draft,
    )
  })
})

it.each(['text_only', 'first_frame', 'first_last_frame', 'reference'] as const)(
  'compiles %s intent with its selected parameters and roles',
  (mode) => {
    const roles =
      mode === 'first_frame'
        ? (['first_frame'] as const)
        : mode === 'first_last_frame'
          ? (['first_frame', 'last_frame'] as const)
          : (['reference_image'] as const)
    const selectedMedia = roles.map((role, index) => ({
      id: String(index),
      name: 'Image',
      url: `asset://image-${index}`,
      type: 'Image' as const,
      role,
    }))
    const request = buildVideoGenerationRequest({
      workspaceItemId: 'chat',
      modelConfigId: 'sd2',
      model: 'SD2',
      prompt: 'Move',
      videoGenerationMode: mode,
      selectedMedia,
      resolution: '4k',
      ratio: '9:16',
      duration: '-1',
      generateAudio: true,
      seed: '',
      watermark: true,
      returnLastFrame: true,
      useWebSearch: true,
    })
    expect(request.mode).toBe(mode)
    expect(request.resolution).toBe('4k')
    expect(request.ratio).toBe('9:16')
    expect(request.duration).toBe(-1)
    expect(request.content?.filter((item) => item.type !== 'text')).toHaveLength(
      mode === 'text_only' ? 0 : roles.length,
    )
    expect(selectedMedia).toHaveLength(roles.length)
    expect(request.tools).toEqual([{ type: 'web_search' }])
  },
)
