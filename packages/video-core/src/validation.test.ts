import { describe, expect, it } from 'vitest'

import { validateAssetSourceUrl, validateVideoGenerationRequest } from './validation'
import type { VideoGenerationRequest } from './shared/types/videoGeneration'

const baseRequest: VideoGenerationRequest = {
  provider: 'volcengine',
  model: 'doubao-seedance-2-0-260128',
  prompt: 'A camera glides through a neon street.',
  mode: 'text_only',
  content: [{ type: 'text', text: 'A camera glides through a neon street.' }],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
}

const dynamicModel = {
  id: 'custom-video-model',
  label: 'Custom video model',
  provider: 'both' as const,
  supportedResolutions: ['720p'] as Array<'720p'>,
  supportedRatios: ['16:9'] as Array<'16:9'>,
  supports1080p: false,
  supportsAudio: false,
  supportsWebSearch: false,
  supportsReturnLastFrame: false,
  durationMin: 3,
  durationMax: 8,
  allowSmartDuration: true,
}

const generationModeCases: Array<{
  label: string
  mode: VideoGenerationRequest['mode']
  capability: 'supportsOmniReference' | 'supportsFirstFrame' | 'supportsFirstLastFrame'
  issueCode: string
  content: VideoGenerationRequest['content']
}> = [
  {
    label: 'omni-reference',
    mode: 'reference',
    capability: 'supportsOmniReference',
    issueCode: 'reference_mode_not_supported',
    content: [
      baseRequest.content[0]!,
      {
        type: 'image_url',
        image_url: { url: 'asset://reference' },
        role: 'reference_image',
      },
    ],
  },
  {
    label: 'first-frame',
    mode: 'first_frame',
    capability: 'supportsFirstFrame',
    issueCode: 'first_frame_mode_not_supported',
    content: [
      baseRequest.content[0]!,
      {
        type: 'image_url',
        image_url: { url: 'asset://first-frame' },
        role: 'first_frame',
      },
    ],
  },
  {
    label: 'first/last-frame',
    mode: 'first_last_frame',
    capability: 'supportsFirstLastFrame',
    issueCode: 'first_last_frame_mode_not_supported',
    content: [
      baseRequest.content[0]!,
      {
        type: 'image_url',
        image_url: { url: 'asset://first-frame' },
        role: 'first_frame',
      },
      {
        type: 'image_url',
        image_url: { url: 'asset://last-frame' },
        role: 'last_frame',
      },
    ],
  },
]

describe('validateVideoGenerationRequest', () => {
  it('accepts a text-only request', () => {
    expect(validateVideoGenerationRequest(baseRequest)).toEqual({ ok: true })
  })

  it('rejects 1080p on fast model', () => {
    const result = validateVideoGenerationRequest({
      ...baseRequest,
      model: 'doubao-seedance-2-0-fast-260128',
      resolution: '1080p',
    })

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toContain('resolution_not_supported')
  })

  it('rejects a resolution omitted from a dynamic model capability list', () => {
    const result = validateVideoGenerationRequest({ ...baseRequest, resolution: '480p' }, dynamicModel)

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toContain('resolution_not_supported')
  })

  it('rejects a ratio omitted from a dynamic model capability list', () => {
    const result = validateVideoGenerationRequest({ ...baseRequest, ratio: '1:1' }, dynamicModel)

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toContain('ratio_not_supported')
  })

  it('rejects audio generation when a dynamic model does not support audio', () => {
    const result = validateVideoGenerationRequest({ ...baseRequest, generateAudio: true }, dynamicModel)

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toContain('audio_not_supported')
  })

  it('rejects last-frame output when a dynamic model does not support it', () => {
    const result = validateVideoGenerationRequest({ ...baseRequest, returnLastFrame: true }, dynamicModel)

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toContain('last_frame_not_supported')
  })

  it('uses a dynamic model duration range and smart-duration capability', () => {
    expect(validateVideoGenerationRequest({ ...baseRequest, duration: -1 }, dynamicModel)).toEqual({ ok: true })

    const outsideRange = validateVideoGenerationRequest({ ...baseRequest, duration: 9 }, dynamicModel)
    const smartDisabled = validateVideoGenerationRequest(
      { ...baseRequest, duration: -1 },
      { ...dynamicModel, allowSmartDuration: false },
    )

    expect(outsideRange.ok ? [] : outsideRange.issues.map((issue) => issue.code)).toContain('duration_out_of_range')
    expect(smartDisabled.ok ? [] : smartDisabled.issues.map((issue) => issue.code)).toContain(
      'smart_duration_not_supported',
    )
  })

  it('rejects audio-only reference mode with only its dedicated code', () => {
    const result = validateVideoGenerationRequest({
      ...baseRequest,
      mode: 'reference',
      content: [
        { type: 'text', text: 'Use the beat.' },
        { type: 'audio_url', audio_url: { url: 'asset://asset-audio' }, role: 'reference_audio' },
      ],
    })

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toEqual(['audio_requires_visual_reference'])
  })

  it('accepts 9+3+3 references without an aggregate count limit', () => {
    const result = validateVideoGenerationRequest({
      ...baseRequest,
      mode: 'reference',
      content: [
        baseRequest.content[0]!,
        ...Array.from({ length: 9 }, (_, index) => ({
          type: 'image_url' as const,
          image_url: { url: `asset://image-${index}` },
          role: 'reference_image' as const,
        })),
        ...Array.from({ length: 3 }, (_, index) => ({
          type: 'video_url' as const,
          video_url: { url: `asset://video-${index}` },
          role: 'reference_video' as const,
        })),
        ...Array.from({ length: 3 }, (_, index) => ({
          type: 'audio_url' as const,
          audio_url: { url: `asset://audio-${index}` },
          role: 'reference_audio' as const,
        })),
      ],
    })

    expect(result).toEqual({ ok: true })
  })

  it.each([
    ['images', 'too_many_reference_images', 10],
    ['videos', 'too_many_reference_videos', 4],
    ['audios', 'too_many_reference_audios', 4],
  ] as const)('rejects too many reference %s independently', (kind, code, count) => {
    const visual =
      kind === 'images'
        ? Array.from({ length: count }, (_, index) => ({
            type: 'image_url' as const,
            image_url: { url: `asset://image-${index}` },
            role: 'reference_image' as const,
          }))
        : kind === 'videos'
          ? Array.from({ length: count }, (_, index) => ({
              type: 'video_url' as const,
              video_url: { url: `asset://video-${index}` },
              role: 'reference_video' as const,
            }))
          : [
              {
                type: 'image_url' as const,
                image_url: { url: 'asset://visual' },
                role: 'reference_image' as const,
              },
              ...Array.from({ length: count }, (_, index) => ({
                type: 'audio_url' as const,
                audio_url: { url: `asset://audio-${index}` },
                role: 'reference_audio' as const,
              })),
            ]
    const result = validateVideoGenerationRequest({
      ...baseRequest,
      mode: 'reference',
      content: [baseRequest.content[0]!, ...visual],
    })

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toContain(code)
  })

  it('accepts audio with either visual media type and preserves empty-reference validation', () => {
    const audio = {
      type: 'audio_url' as const,
      audio_url: { url: 'asset://audio' },
      role: 'reference_audio' as const,
    }
    const imageResult = validateVideoGenerationRequest({
      ...baseRequest,
      mode: 'reference',
      content: [
        baseRequest.content[0]!,
        {
          type: 'image_url',
          image_url: { url: 'asset://image' },
          role: 'reference_image',
        },
        audio,
      ],
    })
    const videoResult = validateVideoGenerationRequest({
      ...baseRequest,
      mode: 'reference',
      content: [
        baseRequest.content[0]!,
        {
          type: 'video_url',
          video_url: { url: 'asset://video' },
          role: 'reference_video',
        },
        audio,
      ],
    })
    const emptyResult = validateVideoGenerationRequest({
      ...baseRequest,
      mode: 'reference',
    })

    expect(imageResult).toEqual({ ok: true })
    expect(videoResult).toEqual({ ok: true })
    expect(emptyResult.ok ? [] : emptyResult.issues.map((issue) => issue.code)).toEqual(['reference_media_required'])
  })
  it.each(generationModeCases)(
    'rejects $label mode when the resolved model explicitly disables it',
    ({ mode, capability, issueCode, content }) => {
      const result = validateVideoGenerationRequest(
        { ...baseRequest, mode, content },
        { ...dynamicModel, [capability]: false },
      )

      expect(result.ok).toBe(false)
      expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toContain(issueCode)
    },
  )

  it.each(generationModeCases)(
    'accepts $label mode when the resolved model enables it',
    ({ mode, capability, content }) => {
      expect(
        validateVideoGenerationRequest({ ...baseRequest, mode, content }, { ...dynamicModel, [capability]: true }),
      ).toEqual({ ok: true })
    },
  )

  it('keeps legacy model configurations without generation-mode fields compatible', () => {
    expect(
      validateVideoGenerationRequest(
        {
          ...baseRequest,
          mode: 'reference',
          content: generationModeCases[0]!.content,
        },
        dynamicModel,
      ),
    ).toEqual({ ok: true })
  })
})

describe('validateAssetSourceUrl', () => {
  it('accepts public http URLs and rejects local URLs', () => {
    expect(validateAssetSourceUrl('https://example.com/reference.jpg')).toEqual({ ok: true })
    expect(validateAssetSourceUrl('file:///C:/reference.jpg').ok).toBe(false)
    expect(validateAssetSourceUrl('http://localhost/reference.jpg').ok).toBe(false)
    expect(validateAssetSourceUrl('http://192.168.1.10/reference.jpg').ok).toBe(false)
  })
})

describe('specialized video request validation', () => {
  const portrait = (role: 'first_frame' | 'reference_image' | 'last_frame' = 'reference_image') => ({ type: 'image_url' as const, image_url: { url: 'asset://portrait' }, role })
  const video = { type: 'video_url' as const, video_url: { url: 'asset://motion' }, role: 'reference_video' as const }
  const audio = { type: 'audio_url' as const, audio_url: { url: 'asset://voice' }, role: 'reference_audio' as const }
  const issueCodes = (request: VideoGenerationRequest) => { const result = validateVideoGenerationRequest(request); return result.ok ? [] : result.issues.map(item => item.code) }
  it.each(['first_frame', 'reference_image'] as const)('accepts avatar and motion non-tail image role %s without treating them as mixed frame generation', role => {
    expect(issueCodes({ ...baseRequest, model: 'kling-avatar', mode: 'avatar', content: [portrait(role), audio] })).toEqual([])
    expect(issueCodes({ ...baseRequest, model: 'wan2.2-s2v', mode: 'avatar', content: [portrait(role), audio] })).toEqual([])
    expect(issueCodes({ ...baseRequest, model: 'kling-3.0', mode: 'motion_control', motionControl: { orientation: 'video' }, content: [portrait(role), video] })).toEqual([])
    expect(issueCodes({ ...baseRequest, model: 'wan2.2-animate-move', mode: 'motion_control', motionControl: { quality: 'pro' }, content: [portrait(role), video] })).toEqual([])
  })
  it('accepts exactly one source video and audio for lip sync, with detection retained for Main verification', () => {
    expect(issueCodes({ ...baseRequest, model: 'kling-lip-sync', mode: 'lip_sync', lipSync: { detectionId: 'scoped-detection', faceId: 'face' }, content: [video, audio] })).toEqual([])
  })
  it('rejects extra references and tail role in specialized operations', () => {
    expect(issueCodes({ ...baseRequest, model: 'kling-avatar', mode: 'avatar', content: [portrait(), audio, video] })).toContain('specialized_reference_count')
    expect(issueCodes({ ...baseRequest, model: 'kling-3.0', mode: 'motion_control', content: [portrait('last_frame'), video] })).toContain('specialized_reference_role')
    expect(issueCodes({ ...baseRequest, model: 'kling-lip-sync', mode: 'lip_sync', content: [video] })).toContain('specialized_reference_count')
  })
  it('does not grant specialized operations to unsupported exact models', () => {
    expect(issueCodes({ ...baseRequest, mode: 'avatar', content: [portrait(), audio] })).toContain('operation_not_supported')
  })
  it.each(['360p', '540p'] as const)('accepts %s only when the resolved model explicitly supports it', resolution => {
    expect(validateVideoGenerationRequest({ ...baseRequest, resolution }, { ...dynamicModel, supportedResolutions: [resolution] })).toEqual({ ok: true })
    expect(issueCodes({ ...baseRequest, resolution })).toContain('resolution_not_supported')
    expect(issueCodes({ ...baseRequest, resolution })).not.toContain('invalid_resolution')
  })
})
