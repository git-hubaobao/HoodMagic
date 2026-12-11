import { describe, expect, it } from 'vitest'

import {
  compileDoubaoSeedAudioPrompt,
  compileDoubaoSeedAudioRequest,
  DOUBAO_SEED_AUDIO_ENDPOINT,
  decodeDoubaoSeedAudioResponse,
} from './DoubaoSeedAudioCodec'

const base64 = Buffer.from([1, 2, 3]).toString('base64')

describe('Doubao seed-audio codec', () => {
  it('accepts the official code-less success while refusing code-less errors and empty audio', () => {
    const decode = (body: object) =>
      decodeDoubaoSeedAudioResponse({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
        enableSubtitle: false,
      })
    expect(decode({ audio: base64, duration: 1, extension_field: 'ignored' })).toMatchObject({
      ok: true,
      audio: new Uint8Array([1, 2, 3]),
    })
    expect(decode({ message: 'permission denied' })).toEqual({ ok: false, code: 'provider_protocol_error' })
    expect(decode({ audio: '' })).toEqual({ ok: false, code: 'provider_protocol_error' })
    expect(decode({ code: 1001, audio: base64 })).toMatchObject({ ok: false, code: 'provider_rejected' })
  })

  it('distinguishes bad credentials from access denied without exposing error bodies', () => {
    const decode = (status: number) =>
      decodeDoubaoSeedAudioResponse({
        status,
        contentType: 'application/json',
        body: '{"message":"secret-key-do-not-log"}',
        enableSubtitle: false,
      })
    expect(decode(401)).toMatchObject({ ok: false, code: 'auth_invalid' })
    expect(decode(403)).toMatchObject({ ok: false, code: 'provider_forbidden' })
    expect(JSON.stringify(decode(403))).not.toContain('secret-key')
  })

  it('forces opus to 48k and rejects a mismatched explicit sample rate', () => {
    const compile = (sampleRate?: 24000 | 48000) =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'A short soundscape.',
        audioReferenceIds: [],
        parameters: { format: 'opus', ...(sampleRate ? { sampleRate } : {}) },
      })
    expect(compile().body.audio_config).toMatchObject({ format: 'ogg_opus', sample_rate: 48000 })
    expect(compile(48000).body.audio_config.sample_rate).toBe(48000)
    expect(() => compile(24000)).toThrow()
  })

  it('allows documented 40k WAV but not 40k MP3', () => {
    const request = (format: 'wav' | 'mp3', sampleRate?: 40000) =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'A short soundscape.',
        audioReferenceIds: [],
        parameters: { format, ...(sampleRate ? { sampleRate } : {}) },
      })
    expect(request('wav').body.audio_config.sample_rate).toBe(40000)
    expect(request('wav', 40000).body.audio_config.sample_rate).toBe(40000)
    expect(() => request('mp3', 40000)).toThrow()
  })

  it('keeps modern and legacy credential headers mutually exclusive', () => {
    const base = { text: 'A short soundscape.', audioReferenceIds: [] }
    const modern = compileDoubaoSeedAudioRequest({ ...base, apiKey: 'modern-secret' })
    const legacy = compileDoubaoSeedAudioRequest({
      ...base,
      auth: { kind: 'legacy', appId: 'app-123', accessKey: 'legacy-secret' },
    })
    expect(modern.headers).toMatchObject({ 'X-Api-Key': 'modern-secret' })
    expect(modern.headers).not.toHaveProperty('X-Api-App-Id')
    expect(legacy.headers).toMatchObject({ 'X-Api-App-Id': 'app-123', 'X-Api-Access-Key': 'legacy-secret' })
    expect(legacy.headers).not.toHaveProperty('X-Api-Key')
    expect(() =>
      compileDoubaoSeedAudioRequest({
        ...base,
        apiKey: 'modern-secret',
        auth: { kind: 'legacy', appId: 'app-123', accessKey: 'legacy-secret' },
      }),
    ).toThrow()
  })
  it('accepts slowed output duration while retaining the original generation duration limit', () => {
    const decode = (duration: number, originalDuration: number) =>
      decodeDoubaoSeedAudioResponse({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 0, audio: base64, duration, original_duration: originalDuration }),
        enableSubtitle: false,
      })
    expect(decode(240, 120)).toMatchObject({ ok: true, providerDurationMs: 240000, providerOriginalDurationMs: 120000 })
    expect(decode(120, 121)).toMatchObject({ ok: false })
    expect(decode(241, 120)).toMatchObject({ ok: false })
  })
  it('compiles the exact POST transport, defaults, and ordered audio markers', () => {
    const request = compileDoubaoSeedAudioRequest({
      apiKey: 'test-key',
      requestId: 'run-123',
      text: 'Compose a short transition.',
      audioReferenceIds: ['audio-a', 'audio-b'],
      references: [
        {
          id: 'audio-a',
          mediaKind: 'audio',
          format: 'mp3',
          mimeType: 'audio/mpeg',
          sizeBytes: 3,
          durationMs: 30_000,
          transport: { kind: 'base64', data: base64 },
        },
        {
          id: 'audio-b',
          mediaKind: 'audio',
          format: 'opus',
          mimeType: 'audio/ogg',
          sizeBytes: 3,
          durationMs: 1,
          transport: { kind: 'url', url: 'https://media.example.test/audio-b.ogg' },
        },
      ],
    })

    expect(request).toEqual({
      method: 'POST',
      endpoint: DOUBAO_SEED_AUDIO_ENDPOINT,
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': 'test-key',
        'X-Api-Request-Id': 'run-123',
      },
      body: {
        model: 'seed-audio-1.0',
        text_prompt: 'Compose a short transition.\n@音频1 @音频2',
        references: [{ audio_data: base64 }, { audio_url: 'https://media.example.test/audio-b.ogg' }],
        audio_config: {
          format: 'mp3',
          sample_rate: 44100,
          speech_rate: 0,
          loudness_rate: 0,
          pitch_rate: 0,
          enable_subtitle: false,
        },
      },
    })
  })

  it('compiles an image-only request, maps opus, and omits references for text only', () => {
    const imageRequest = compileDoubaoSeedAudioRequest({
      apiKey: 'test-key',
      text: 'Describe the image as a soundscape.',
      audioReferenceIds: [],
      references: [
        {
          id: 'image-a',
          mediaKind: 'image',
          mimeType: 'image/png',
          sizeBytes: 3,
          transport: { kind: 'base64', data: base64 },
        },
      ],
      parameters: { format: 'opus', sampleRate: 48000, enableSubtitle: true },
    })
    const textRequest = compileDoubaoSeedAudioRequest({
      apiKey: 'test-key',
      text: 'Pure text.',
      audioReferenceIds: [],
    })

    expect(imageRequest.body.references).toEqual([{ image_data: base64 }])
    expect(imageRequest.body.audio_config).toMatchObject({
      format: 'ogg_opus',
      sample_rate: 48000,
      enable_subtitle: true,
    })
    expect(textRequest.body).not.toHaveProperty('references')
  })

  it('preserves frozen in-prose markers without duplicating them and appends only unused references', () => {
    expect(
      compileDoubaoSeedAudioPrompt(
        'Start @音频2, then @音频1 and repeat @音频2.',
        ['first', 'second', 'third'],
        [2, 1],
      ),
    ).toBe('Start @音频2, then @音频1 and repeat @音频2.\n@音频3')
    expect(() => compileDoubaoSeedAudioPrompt('No binding', ['first'], [1])).toThrow('mentions')
  })

  it('rejects mixed references, mismatched order, PCM, speakers, and unsafe URLs', () => {
    const audio = {
      id: 'audio-a',
      mediaKind: 'audio' as const,
      format: 'mp3' as const,
      mimeType: 'audio/mpeg' as const,
      sizeBytes: 3,
      durationMs: 2,
      transport: { kind: 'base64' as const, data: base64 },
    }
    const image = {
      id: 'image-a',
      mediaKind: 'image' as const,
      mimeType: 'image/png' as const,
      sizeBytes: 3,
      transport: { kind: 'base64' as const, data: base64 },
    }

    expect(() =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'mixed',
        audioReferenceIds: ['audio-a'],
        references: [audio, image],
      }),
    ).toThrow('reference mode is invalid')
    expect(() =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'wrong order',
        audioReferenceIds: ['other'],
        references: [audio],
      }),
    ).toThrow('prompt order does not match canonical reference order')
    expect(() =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'pcm',
        audioReferenceIds: [],
        parameters: { format: 'pcm' as 'mp3' },
      }),
    ).toThrow('audio format is invalid')
    expect(() =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'speaker',
        audioReferenceIds: [],
        parameters: { speaker: 'unavailable' } as never,
      }),
    ).toThrow('Doubao parameters is invalid')
    expect(() =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'pcm reference',
        audioReferenceIds: ['audio-a'],
        references: [{ ...audio, format: 'pcm' as 'mp3' }],
      }),
    ).toThrow('Audio reference MIME type is invalid')
    expect(() =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'speaker reference',
        audioReferenceIds: ['audio-a'],
        references: [{ ...audio, speaker: 'unavailable' } as never],
      }),
    ).toThrow('Audio reference is invalid')
    expect(() =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'test-key',
        text: 'unsafe',
        audioReferenceIds: ['audio-a'],
        references: [{ ...audio, transport: { kind: 'url', url: 'https://user:pass@example.test/a.mp3' } }],
      }),
    ).toThrow('Audio reference is invalid')
  })

  it('enforces documented reference count, duration, size and image limits', () => {
    const audio = {
      id: 'audio-a',
      mediaKind: 'audio' as const,
      format: 'mp3' as const,
      mimeType: 'audio/mpeg' as const,
      sizeBytes: 3,
      durationMs: 1000,
      transport: { kind: 'base64' as const, data: base64 },
    }
    const compile = (references: readonly (typeof audio)[]) =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'synthetic',
        text: 'Soundscape',
        audioReferenceIds: references.map((item) => item.id),
        references,
      })
    expect(() => compile([0, 1, 2, 3].map((index) => ({ ...audio, id: `audio-${index}` })))).toThrow(
      'references are invalid',
    )
    expect(() => compile([{ ...audio, durationMs: 30_001 }])).toThrow('duration is invalid')
    expect(() => compile([{ ...audio, sizeBytes: 10 * 1024 * 1024 + 1 }])).toThrow('size is invalid')
    const image = {
      id: 'image-a',
      mediaKind: 'image' as const,
      mimeType: 'image/png' as const,
      sizeBytes: 3,
      transport: audio.transport,
    }
    expect(() =>
      compileDoubaoSeedAudioRequest({
        apiKey: 'synthetic',
        text: 'Soundscape',
        audioReferenceIds: [],
        references: [image, { ...image, id: 'image-b' }],
      }),
    ).toThrow('reference mode is invalid')
  })

  it('strictly decodes Base64 success and redacts business and malformed errors', () => {
    const success = decodeDoubaoSeedAudioResponse({
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        code: 0,
        message: 'provider message that must not escape',
        audio: base64,
        duration: 1.25,
        original_duration: 1.5,
        url: 'https://temporary.provider.example/audio',
      }),
      headers: { 'x-tt-logid': 'trace-123' },
      enableSubtitle: false,
    })
    const rejected = decodeDoubaoSeedAudioResponse({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 1001, message: 'credential=secret' }),
      enableSubtitle: false,
    })
    const malformed = decodeDoubaoSeedAudioResponse({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 0, audio: 'not base64!' }),
      enableSubtitle: false,
    })

    expect(success).toEqual({
      ok: true,
      audio: new Uint8Array([1, 2, 3]),
      providerDurationMs: 1250,
      providerOriginalDurationMs: 1500,
      providerRequestId: 'trace-123',
      subtitleAvailable: false,
    })
    expect(rejected).toMatchObject({ ok: false, code: 'provider_rejected' })
    expect(JSON.stringify(rejected)).not.toContain('secret')
    expect(malformed).toEqual({ ok: false, code: 'provider_protocol_error' })
  })

  it('maps HTTP failures without POST retry semantics', () => {
    expect(
      decodeDoubaoSeedAudioResponse({
        status: 429,
        contentType: 'application/json',
        body: '',
        enableSubtitle: false,
      }),
    ).toMatchObject({ ok: false, code: 'rate_limited' })
    expect(
      decodeDoubaoSeedAudioResponse({
        status: 401,
        contentType: 'application/json',
        body: '',
        enableSubtitle: false,
      }),
    ).toMatchObject({ ok: false, code: 'auth_invalid' })
  })
})

it('classifies documented Seed Audio parameter codes even on an HTTP error response', () => {
  for (const code of [45001001, 45001115, 45001116, 45001117, 40000020, 40402002]) {
    expect(
      decodeDoubaoSeedAudioResponse({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ code, message: 'private text must not survive decoding' }),
        enableSubtitle: false,
      }),
    ).toMatchObject({ ok: false, code: 'parameters_invalid' })
  }
})

it('preserves bounded numeric business diagnostics for auth without retaining private response data', () => {
  const decoded = decodeDoubaoSeedAudioResponse({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ code: 45000000, message: 'private key and user text', data: 'private audio' }),
    headers: { 'x-tt-logid': 'trace-safe' },
    enableSubtitle: false,
  })
  expect(decoded).toEqual({
    ok: false,
    code: 'auth_invalid',
    providerRequestId: 'trace-safe',
    diagnostic: { stage: 'response', httpStatus: 401, businessCode: 45000000 },
  })
  expect(JSON.stringify(decoded)).not.toContain('private')
  const oversized = decodeDoubaoSeedAudioResponse({
    status: 403,
    body: JSON.stringify({ code: 45000000, message: 'x'.repeat(65536) }),
    enableSubtitle: false,
  })
  expect(oversized).toMatchObject({ diagnostic: { stage: 'response', httpStatus: 403 } })
  expect(oversized).not.toHaveProperty('diagnostic.businessCode')
})

it('decodes a legitimate 12 MiB audio payload without regex stack exhaustion', () => {
  const audio = Buffer.alloc(12 * 1024 * 1024, 0x55)
  const result = decodeDoubaoSeedAudioResponse({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ audio: audio.toString('base64') }),
    enableSubtitle: false,
  })
  expect(result.ok).toBe(true)
  if (result.ok) expect(result.audio.byteLength).toBe(audio.byteLength)
})

it('compiles a verified speaker as a numbered voice reference, never an audio_config parameter', () => {
  const request = compileDoubaoSeedAudioRequest({
    apiKey: 'fixture',
    text: '你好',
    audioReferenceIds: ['speaker-1'],
    references: [{ id: 'speaker-1', mediaKind: 'speaker', speaker: 'zh_female_vv_uranus_bigtts' }],
  })
  expect(request.body.references).toEqual([{ speaker: 'zh_female_vv_uranus_bigtts' }])
  expect(request.body.text_prompt).toBe('你好\n@音频1')
  expect(request.body.audio_config).not.toHaveProperty('speaker')
})

it('treats speaker/audio references as one ordered family and forbids mixing images or exceeding three', () => {
  const speaker = { id: 'speaker-1', mediaKind: 'speaker' as const, speaker: 'zh_female_vv_uranus_bigtts' }
  const image = {
    id: 'image',
    mediaKind: 'image' as const,
    mimeType: 'image/png' as const,
    sizeBytes: 3,
    transport: { kind: 'base64' as const, data: 'YWJj' },
  }
  expect(() =>
    compileDoubaoSeedAudioRequest({
      apiKey: 'fixture',
      text: 'Test',
      audioReferenceIds: ['speaker-1'],
      references: [speaker, image],
    }),
  ).toThrow('reference mode')
  expect(() =>
    compileDoubaoSeedAudioRequest({
      apiKey: 'fixture',
      text: 'Test',
      audioReferenceIds: ['speaker-1'],
      references: [{ ...speaker, audio_data: 'YWJj' } as never],
    }),
  ).toThrow('Speaker reference')
  expect(() =>
    compileDoubaoSeedAudioRequest({ apiKey: 'fixture', text: 'Test', audioReferenceIds: [], references: [speaker] }),
  ).toThrow('prompt order')
  const four = Array.from({ length: 4 }, (_, i) => ({ ...speaker, id: 'speaker-' + i }))
  expect(() =>
    compileDoubaoSeedAudioRequest({
      apiKey: 'fixture',
      text: 'Test',
      audioReferenceIds: four.map((r) => r.id),
      references: four,
    }),
  ).toThrow('references are invalid')
})
