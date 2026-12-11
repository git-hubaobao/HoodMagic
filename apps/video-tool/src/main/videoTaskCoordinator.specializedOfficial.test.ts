import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createWorkspaceItem } from '@hoodmagic/storage'
import { getReviewedVideoModelConfig, validateVideoGenerationRequest, type ProviderHttpClient, type ProviderHttpRequest, type VideoGenerationRequest } from '@hoodmagic/video-core'
import type { OfficialVideoGenerationRequest } from '@hoodmagic/provider-adapters'
import { describe, expect, it } from 'vitest'
import { createOfficialVideoTaskService, getOfficialVideoFaceDetectionService } from './bootstrap/OfficialVideoTaskService'
import { TaskEventBus } from './taskEventBus'
import { type ActiveResolvedVideoGenerationConfig, VideoTaskCoordinator } from './videoTaskCoordinator'
import { VideoToolDataStore } from './videoToolDataStore'

describe('actual Chat source-derived official video duration', () => {
  it.each(['kling-avatar', 'kling-lip-sync'] as const)('%s accepts the source sentinel without advertising smart duration', async model => {
    const root = resolve(process.cwd(), '../../tmp/official-specialized-chat')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'case-'))
    const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
    let chatId = ''
    const avatar = model === 'kling-avatar'
    const sourceKind = avatar ? 'image' as const : 'video' as const
    const sourceUrl = 'https://fixture.invalid/source.' + (avatar ? 'png' : 'mp4')
    const audioUrl = 'https://fixture.invalid/driving.mp3'
    const sourceHash = 'a'.repeat(64), audioHash = 'b'.repeat(64)
    const sourceFacts = { mimeType: avatar ? 'image/png' : 'video/mp4', sizeBytes: 100, width: 1280, height: 720, ...(avatar ? {} : { durationSeconds: 8, framesPerSecond: 24, codec: 'avc1' }) }
    const audioFacts = { mimeType: 'audio/mpeg', sizeBytes: 100, durationSeconds: 3 }
    await dataStore.transact(data => {
      const created = createWorkspaceItem(data, { kind: 'chat', title: 'Synthetic source-duration acceptance' })
      chatId = created.item.id
      return { ...created.data, assetCache: { ...created.data.assetCache, items: [
        { id: 'source', name: 'Synthetic source', assetType: avatar ? 'Image' as const : 'Video' as const, assetUrl: sourceUrl, url: sourceUrl, status: 'Active' as const, contentHash: sourceHash, videoInputMediaFacts: sourceFacts },
        { id: 'driving', name: 'Synthetic audio', assetType: 'Audio' as const, assetUrl: audioUrl, url: audioUrl, status: 'Active' as const, contentHash: audioHash, videoInputMediaFacts: audioFacts },
      ] } }
    })
    const reviewed = getReviewedVideoModelConfig(model)!
    expect(reviewed.allowSmartDuration).toBe(false)
    const binding: ActiveResolvedVideoGenerationConfig = {
      providerProfileId: 'profile', providerConnectionId: 'connection', adapterId: 'kling.video', contractVersion: 1,
      upstreamModel: model, legacyProvider: 'kling', config: {
        provider: 'kling', routingScope: 'connection', baseUrl: 'https://api-beijing.klingai.com', apiKey: 'test-local-key',
        defaultModel: model, defaultResolution: '720p', defaultRatio: 'adaptive', defaultDuration: 5,
        generateAudio: false, enableWebSearch: false, models: [reviewed],
      },
    }
    const requests: ProviderHttpRequest[] = []
    const createPath = avatar ? '/v1/videos/avatar/image2video' : '/v1/videos/advanced-lip-sync'
    const client: ProviderHttpClient = { async request(request) {
      requests.push(request)
      let body: unknown
      if (request.url.pathname === '/v1/videos/identify-face') body = { code: 0, data: { session_id: 'private-fixture-session', face_data: [{ face_id: 'one-face', start_time: 0, end_time: 8000 }] } }
      else if (request.method === 'POST') {
        expect(request.url.pathname).toBe(createPath)
        const native = JSON.parse(String(request.body))
        expect(native).not.toHaveProperty('duration')
        expect(native).not.toHaveProperty('resolution')
        expect(native).not.toHaveProperty('aspect_ratio')
        expect(native).not.toHaveProperty('providerMedia')
        if (avatar) expect(native).toMatchObject({ image: sourceUrl, sound_file: audioUrl, mode: 'std' })
        else expect(native).toMatchObject({ session_id: 'private-fixture-session', face_choose: [{ face_id: 'one-face', sound_file: audioUrl, sound_start_time: 0, sound_end_time: 3000 }] })
        body = { code: 0, data: { task_id: 'accepted-known', task_status: 'submitted' } }
      } else {
        expect(request.method).toBe('GET')
        expect(request.url.pathname).toBe(createPath + '/accepted-known')
        body = { code: 0, data: { task_id: 'accepted-known', task_status: 'processing' } }
      }
      return { status: 200, headers: {}, elapsedMs: 0, body: new TextEncoder().encode(JSON.stringify(body)) }
    } }
    let request: VideoGenerationRequest = {
      modelConfigId: 'model', model, provider: 'kling', prompt: 'Synthetic media acceptance', mode: avatar ? 'avatar' : 'lip_sync',
      duration: -1, ratio: 'adaptive', resolution: '720p', generateAudio: false,
      content: [{ type: 'text', text: 'Synthetic media acceptance' },
        ...(avatar ? [{ type: 'image_url' as const, role: 'reference_image' as const, image_url: { url: sourceUrl } }]
          : [{ type: 'video_url' as const, role: 'reference_video' as const, video_url: { url: sourceUrl } }]),
        { type: 'audio_url', role: 'reference_audio', audio_url: { url: audioUrl } }],
      ...(avatar ? { avatar: { quality: 'std' as const } } : {}),
    }
    expect(validateVideoGenerationRequest(request, reviewed).ok).toBe(true)
    expect(validateVideoGenerationRequest({ ...request, duration: -2 }, reviewed).ok).toBe(false)
    expect(validateVideoGenerationRequest({ ...request, provider: 'bailian' }, reviewed).ok).toBe(false)
    if (!avatar) {
      const detectionInput: OfficialVideoGenerationRequest = { ...request, providerMedia: [
        { kind: sourceKind, url: sourceUrl, contentIdentity: 'sha256:' + sourceHash, ...sourceFacts },
        { kind: 'audio', url: audioUrl, contentIdentity: 'sha256:' + audioHash, ...audioFacts },
      ] }
      const detected = await getOfficialVideoFaceDetectionService(client).detect(detectionInput, binding.config, 'chat:' + chatId)
      request = { ...request, lipSync: { detectionId: detected.detectionId, faceId: detected.faces[0]!.faceId } }
    }
    const dependencies = { dataStore, eventBus: new TaskEventBus(),
      resolveVideoGenerationConfig: async () => binding,
      createProviderService: () => createOfficialVideoTaskService('kling', client) }
    const coordinator = new VideoTaskCoordinator(dependencies)
    const accepted = await coordinator.createTask(request, { kind: 'quick_generate', conversationId: chatId })
    expect(accepted).toMatchObject({ providerTaskId: 'accepted-known', status: 'queued', model })
    const saved = (await dataStore.read()).tasks.find(task => task.id === accepted.id)!
    expect(saved.request?.duration).toBe(-1)
    expect(saved.acceptedRecipe?.configurationSnapshot.duration).toBe(-1)
    expect(JSON.stringify(accepted)).not.toMatch(/private-fixture-session|test-local-key|providerMedia/)
    const restarted = new VideoTaskCoordinator(dependencies)
    await restarted.refreshTask(accepted.id)
    expect(requests.filter(item => item.method === 'POST' && item.url.pathname === createPath)).toHaveLength(1)
    expect(requests.filter(item => item.url.pathname === '/v1/videos/identify-face')).toHaveLength(avatar ? 0 : 1)
    expect(requests.at(-1)?.method).toBe('GET')
    const before = requests.length
    await dataStore.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(item =>
      item.id === 'driving' ? { ...item, videoInputMediaFacts: { ...audioFacts, durationSeconds: 0.5 } } : item) } }))
    await expect(restarted.createTask(request, { kind: 'quick_generate', conversationId: chatId })).rejects.toBeDefined()
    expect(requests).toHaveLength(before)
  })
  it('ordinary Kling generation still rejects an unsupported smart duration', () => {
    const request: VideoGenerationRequest = { provider: 'kling', model: 'kling-3.0', mode: 'text_only',
      prompt: 'Synthetic text', content: [{ type: 'text', text: 'Synthetic text' }], resolution: '720p', ratio: '16:9', duration: -1, generateAudio: false }
    const result = validateVideoGenerationRequest(request)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.some(issue => issue.code === 'smart_duration_not_supported')).toBe(true)
  })
})
