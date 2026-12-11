import { createWorkspaceItem } from '@hoodmagic/storage'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { createLocalAssetUploadService } from './LocalAssetUploadService'
import { VideoToolDataStore } from '../videoToolDataStore'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import sharp from 'sharp'
import {
  createLocalVideoReferenceTransport,
  createVideoOperationSourceTransport,
} from '../videos/videoOperationSourceTransport'
import { VideoTaskCoordinator } from '../videoTaskCoordinator'
import { TaskEventBus } from '../taskEventBus'
import { createOfficialVideoTaskService } from '../bootstrap/OfficialVideoTaskService'
import { getReviewedVideoModelConfig, type ProviderHttpRequest } from '@hoodmagic/video-core'
import { ProviderChainObjectStorage } from '../bootstrap/ProviderChainObjectStorage'
describe('video operation local material selection through real Main import and storage', () => {
  it('imports MOV as Video with decoded metadata, controlled preview and restart-safe original identity', async () => {
    const root = resolve('../../tmp/advanced-local-import')
    await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, 'case-')),
      source = join(dir, 'original.mov')
    await promisify(execFile)(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=1280x720:r=24:d=4',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        source,
      ],
      { windowsHide: true },
    )
    const dataPath = join(dir, 'data.json'),
      dataStore = new VideoToolDataStore(dataPath)
    let chatId = ''
    await dataStore.transact(data => { const created = createWorkspaceItem(data, { kind: 'chat', title: 'Local import audit' }); chatId = created.item.id; return created.data })
    const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: [source] }))
    const service = createLocalAssetUploadService({
      dataStore,
      readData: () => dataStore.read(),
      localAssetResultsDir: join(dir, 'assets'),
      dialog: { showOpenDialog },
      objectStorageService: {},
      assetService: {},
      assetLibraryRuntime: {},
      resolveAssetProviderContext: vi.fn(),
    } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
    const imported = await service.importLocalAssets({ assetType: 'Video', allowMultiple: false })
    expect(imported.cancelled).toBe(false)
    expect(imported.items[0]).toMatchObject({
      assetType: 'Video',
      mimeType: 'video/quicktime',
      width: 1280,
      height: 720,
      videoInputMediaFacts: { durationSeconds: 4, framesPerSecond: 24 },
    })
    expect(imported.items[0]).not.toHaveProperty('localFilePath')
    expect(imported.items[0]).not.toHaveProperty('contentHash')
    const saved = (await new VideoToolDataStore(dataPath).read()).assetCache.items.find(
      (a) => a.id === imported.items[0]!.id,
    )!
    expect(saved.localFilePath).not.toBe(source)
    expect(saved.assetUrl).toBe(`hoodmagic-media://artifact/${saved.id}`)
    expect(await readFile(saved.localFilePath!)).toEqual(await readFile(source))
    expect(saved.videoInputMediaFacts?.durationSeconds).toBe(4)
    const image = join(dir, 'reference.png')
    await sharp({ create: { width: 512, height: 512, channels: 3, background: '#ff0000' } })
      .png()
      .toFile(image)
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [image] })
    const importedImage = (await service.importLocalAssets({ assetType: 'Image' })).items[0]!
    await dataStore.transact((data) => ({
      ...data,
      settings: {
        ...data.settings,
        objectStorage: {
          ...data.settings.objectStorage,
          publicDomain: 'https://storage.provider-chain.invalid',
          bucket: 'synthetic',
        },
      },
    }))
    const storage = new ProviderChainObjectStorage(dir, join(dir, 'wire.jsonl')),
      model = 'doubao-seedance-2-5-260628',
      requests: ProviderHttpRequest[] = []
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      resolveOperationSource: createVideoOperationSourceTransport(storage),
      resolveLocalReference: createLocalVideoReferenceTransport(storage),
      createProviderService: () =>
        createOfficialVideoTaskService('volcengine', {
          request: async (request) => {
            requests.push(request)
            return {
              status: 200,
              headers: {},
              elapsedMs: 0,
              correlationId: request.correlationId,
              body: new TextEncoder().encode(JSON.stringify({ id: 'native-edit', status: 'queued' })),
            }
          },
        }),
      resolveVideoGenerationConfig: async () => ({
        providerProfileId: 'profile',
        providerConnectionId: 'connection',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        upstreamModel: model,
        legacyProvider: 'volcengine',
        config: {
          provider: 'volcengine',
          baseUrl: 'https://ark.cn-beijing.volces.com',
          apiKey: 'placeholder',
          models: [getReviewedVideoModelConfig(model)!],
          defaultModel: model,
          defaultResolution: '720p',
          defaultRatio: 'adaptive',
          defaultDuration: 5,
          generateAudio: false,
          enableWebSearch: false,
        },
      }),
    })
    await coordinator.createTask(
      {
        provider: 'volcengine',
        model,
        modelConfigId: 'model',
        mode: 'edit',
        primarySource: { kind: 'asset', assetId: saved.id },
        prompt: '参考图片编辑背景',
        resolution: '720p',
        ratio: 'adaptive',
        duration: -1,
        generateAudio: false,
        content: [
          { type: 'text', text: '参考图片编辑背景' },
          { type: 'image_url', image_url: { url: importedImage.assetUrl }, role: 'reference_image' },
        ],
      },
      { kind: 'quick_generate', conversationId: chatId },
    )
    const body = JSON.parse(requests[0]!.body as string)
    expect(body.omni_reference_task_type).toBe('edit')
    expect(body.content.map((item: { type: string }) => item.type)).toEqual(['text', 'image_url', 'video_url'])
    expect(body.content[1].image_url.url).toContain('https://storage.provider-chain.invalid/')
    expect(body.content[2].video_url.url).toContain('https://storage.provider-chain.invalid/')
    expect(body.content[0].text).toContain('编辑主源@视频1')
  }, 20000)
})
