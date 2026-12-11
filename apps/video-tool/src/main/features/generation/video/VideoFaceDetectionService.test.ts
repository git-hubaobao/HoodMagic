import { describe, it, expect, vi } from 'vitest'
import type { VideoProviderConfig, ProviderHttpClient } from '@hoodmagic/video-core'
import type { OfficialVideoGenerationRequest } from '@hoodmagic/provider-adapters'
import { VideoFaceDetectionService } from './VideoFaceDetectionService'
const cfg: VideoProviderConfig = {
  provider: 'kling',
  baseUrl: 'https://api-beijing.klingai.com',
  apiKey: 'fixture-key',
  routingScope: 'connection-a',
  defaultModel: 'kling-lip-sync',
  defaultResolution: '720p',
  defaultRatio: 'adaptive',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  models: [],
}
const input = (): OfficialVideoGenerationRequest => ({
  model: 'kling-lip-sync',
  prompt: '',
  mode: 'lip_sync',
  resolution: '720p',
  ratio: 'adaptive',
  duration: 5,
  generateAudio: false,
  content: [
    { type: 'video_url', video_url: { url: 'https://fixture.invalid/input.mp4' }, role: 'reference_video' },
    { type: 'audio_url', audio_url: { url: 'https://fixture.invalid/drive.mp3' }, role: 'reference_audio' },
  ],
  providerMedia: [
    {
      kind: 'video',
      url: 'https://fixture.invalid/input.mp4',
      contentIdentity: 'sha256:one',
      mimeType: 'video/mp4',
      sizeBytes: 100,
      width: 1280,
      height: 720,
      durationSeconds: 10,
    },
    {
      kind: 'audio',
      url: 'https://fixture.invalid/drive.mp3',
      contentIdentity: 'sha256:two',
      mimeType: 'audio/mpeg',
      sizeBytes: 100,
      durationSeconds: 5,
    },
  ],
})
const response = (
  faces = [{ face_id: 'face1', face_image: 'https://private.invalid/signed-preview', start_time: 0, end_time: 10000 }],
) => ({
  status: 200,
  headers: {},
  body: new TextEncoder().encode(
    JSON.stringify({ code: 0, data: { session_id: 'private-session', face_data: faces } }),
  ),
})
describe('scoped explicit face detection, mocked transport only', () => {
  it('does nothing on construction and returns no provider session or preview URL', async () => {
    const request = vi.fn().mockResolvedValue(response()),
      service = new VideoFaceDetectionService({ request } as ProviderHttpClient)
    expect(request).not.toHaveBeenCalled()
    const result = await service.detect(input(), cfg, 'chat:1')
    expect(result.faces).toEqual([{ faceId: 'face1', startMs: 0, endMs: 10000 }])
    expect(JSON.stringify(result)).not.toMatch(/private-session|private.invalid/)
    const prepared = await service.prepare(
      { ...input(), lipSync: { detectionId: result.detectionId, faceId: 'face1' } },
      cfg,
    )
    expect(prepared.sessionId).toBe('private-session')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('rejects changed account, key and content version', async () => {
    const request = vi.fn().mockResolvedValue(response()),
      service = new VideoFaceDetectionService({ request } as ProviderHttpClient)
    const result = await service.detect(input(), cfg, 'canvas:w:n'),
      selected = { ...input(), lipSync: { detectionId: result.detectionId, faceId: 'face1' } }
    await expect(service.prepare(selected, { ...cfg, apiKey: 'rotated' })).rejects.toThrow()
    await expect(service.prepare(selected, { ...cfg, routingScope: 'connection-b' })).rejects.toThrow()
    const changed = input()
    changed.providerMedia = changed.providerMedia!.map((i) =>
      i.kind === 'video' ? { ...i, contentIdentity: 'sha256:changed' } : i,
    )
    await expect(service.prepare({ ...changed, lipSync: selected.lipSync }, cfg)).rejects.toThrow()
  })
  it('invalidates an already selected token without triggering a second detection', async () => {
    const request = vi.fn().mockResolvedValue(response()),
      service = new VideoFaceDetectionService({ request })
    const result = await service.detect(input(), cfg, 'chat:1')
    service.invalidate('chat:1')
    await expect(
      service.prepare({ ...input(), lipSync: { detectionId: result.detectionId, faceId: 'face1' } }, cfg),
    ).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('fences late response after draft changes', async () => {
    let finish: (value: ReturnType<typeof response>) => void = () => undefined
    const request = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      ),
      service = new VideoFaceDetectionService({ request } as ProviderHttpClient)
    const pending = service.detect(input(), cfg, 'chat:1')
    service.invalidate('chat:1')
    finish(response())
    await expect(pending).rejects.toThrow()
  })
  it('keeps explicit face receipts invalid after restart, expiry or service-root changes without redetection', async () => {
    let now = 1000
    const request = vi.fn().mockResolvedValue(response()),
      service = new VideoFaceDetectionService({ request }, () => now)
    const detected = await service.detect(input(), cfg, 'canvas:original:node')
    const selected = { ...input(), lipSync: { detectionId: detected.detectionId, faceId: 'face1' } }
    await expect(service.prepare(selected, { ...cfg, defaultModel: 'kling-3.0' })).resolves.toMatchObject({
      sessionId: 'private-session',
    })
    for (const baseUrl of [
      'https://api-singapore.klingai.com',
      'https://www.moyu.info',
      'https://unknown.example.invalid',
      'https://api-beijing.klingai.com/v1',
    ]) {
      await expect(service.prepare(selected, { ...cfg, baseUrl })).rejects.toThrow()
    }
    await expect(new VideoFaceDetectionService({ request }, () => now).prepare(selected, cfg)).rejects.toThrow()
    now += 30 * 60 * 1000 + 1
    await expect(service.prepare(selected, cfg)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('does not consume an official face receipt under another provider, model or operation', async () => {
    const request = vi.fn().mockResolvedValue(response()),
      service = new VideoFaceDetectionService({ request })
    const detected = await service.detect(input(), cfg, 'chat:original')
    const selected = { ...input(), lipSync: { detectionId: detected.detectionId, faceId: 'face1' } }
    for (const provider of ['moyu', 'minimax', 'google'] as const)
      await expect(service.prepare(selected, { ...cfg, provider })).rejects.toThrow()
    for (const transportContract of ['moyu-video-v1', 'third-party-video-v1'] as const) {
      await expect(service.prepare(selected, { ...cfg, transportContract })).rejects.toThrow()
      await expect(service.detect(input(), { ...cfg, transportContract }, 'foreign-contract')).rejects.toThrow()
    }
    const { routingScope: _routingScope, ...unscoped } = cfg
    await expect(service.prepare(selected, unscoped)).rejects.toThrow()
    await expect(service.prepare({ ...selected, model: 'kling-3.0' }, cfg)).rejects.toThrow()
    await expect(service.prepare({ ...selected, mode: 'reference' }, cfg)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('requires explicit selection for multiple faces and validates audio intersection', async () => {
    const request = vi.fn().mockResolvedValue(
        response([
          { face_id: 'a', face_image: '', start_time: 0, end_time: 3000 },
          { face_id: 'b', face_image: '', start_time: 4000, end_time: 10000 },
        ]),
      ),
      service = new VideoFaceDetectionService({ request } as ProviderHttpClient)
    const result = await service.detect(input(), cfg, 'chat:1')
    await expect(service.prepare({ ...input(), lipSync: { detectionId: result.detectionId } }, cfg)).rejects.toThrow()
    await expect(
      service.prepare({ ...input(), lipSync: { detectionId: result.detectionId, faceId: 'a', insertAtMs: 4000 } }, cfg),
    ).rejects.toThrow()
    await expect(
      service.prepare({ ...input(), lipSync: { detectionId: result.detectionId, faceId: 'b', audioEndMs: 9000 } }, cfg),
    ).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
})
