import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createWorkspaceItem, deleteWorkspaceItem } from '@hoodmagic/storage'
import {
  getReviewedVideoModelConfig,
  type ProviderHttpClient,
  type ProviderHttpRequest,
  type VideoGenerationRequest,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { createOfficialVideoTaskService } from './bootstrap/OfficialVideoTaskService'
import { TaskEventBus } from './taskEventBus'
import { type ActiveResolvedVideoGenerationConfig, VideoTaskCoordinator } from './videoTaskCoordinator'
import { VideoToolDataStore } from './videoToolDataStore'

const models = ['doubao-seedance-2-5-260628', 'wan3.0-video', 'wan3.0-video-prime']
describe('Chat advanced operations through Main coordinator and official transport', () => {
  it.each(
    models.flatMap((model) =>
      (['edit', 'extend'] as const).flatMap((mode) =>
        (['explicit', 'asset_identity', 'task_identity', 'auxiliary'] as const).map((sourcePath) => ({
          model,
          mode,
          sourcePath,
        })),
      ),
    ),
  )(
    '$model $mode $sourcePath freezes native operation and resumes original route',
    async ({ model, mode, sourcePath }) => {
      const wan = model.startsWith('wan'),
        provider = wan ? 'bailian' : 'volcengine'
      const root = resolve(process.cwd(), '../../tmp/advanced-video-chat')
      await mkdir(root, { recursive: true })
      const dir = await mkdtemp(join(root, 'case-'))
      const dataStore = new VideoToolDataStore(join(dir, 'data.json'))
      let chatId = ''
      await dataStore.transact((data) => {
        const created = createWorkspaceItem(data, { kind: 'chat', title: 'Original advanced operation' })
        chatId = created.item.id
        return created.data
      })
      const url = 'https://media.example.test/source.mp4'
      const auxiliaryUrl = 'https://media.example.test/auxiliary.mp4'
      const facts = {
        mimeType: 'video/mp4',
        sizeBytes: 1024,
        width: 1280,
        height: 720,
        codec: 'avc1',
        framesPerSecond: 24,
        durationSeconds: 5,
      }
      const primarySource =
        sourcePath === 'task_identity'
          ? { kind: 'video_task' as const, taskId: 'saved-original' }
          : { kind: 'asset' as const, assetId: 'source-video' }
      await dataStore.transact((data) => ({
        ...data,
        assetCache: {
          ...data.assetCache,
          items: [
            {
              id: 'source-video',
              name: 'Source',
              assetType: 'Video',
              assetUrl: url,
              url,
              status: 'Active',
              videoInputMediaFacts: {
                mimeType: 'video/mp4',
                sizeBytes: 1024,
                width: 1280,
                height: 720,
                codec: 'avc1',
                framesPerSecond: 24,
                durationSeconds: 10,
              },
            },
            {
              id: 'auxiliary-video',
              name: 'Auxiliary',
              assetType: 'Video',
              assetUrl: auxiliaryUrl,
              url: auxiliaryUrl,
              status: 'Active',
              videoInputMediaFacts: facts,
            },
          ],
        },
      }))
      const binding: ActiveResolvedVideoGenerationConfig = {
        providerProfileId: 'profile-original',
        providerConnectionId: 'connection-original',
        adapterId: wan ? 'bailian.wan' : 'volcengine.seedance',
        contractVersion: 1,
        upstreamModel: model,
        legacyProvider: provider,
        config: {
          provider,
          baseUrl: wan ? 'https://workspace.cn-beijing.maas.aliyuncs.com' : 'https://ark.cn-beijing.volces.com',
          apiKey: 'placeholder',
          defaultModel: model,
          defaultResolution: '720p',
          defaultRatio: 'adaptive',
          defaultDuration: 5,
          generateAudio: false,
          enableWebSearch: false,
          models: [getReviewedVideoModelConfig(model)!],
        },
      }
      const requests: ProviderHttpRequest[] = []
      const client: ProviderHttpClient = {
        async request(r) {
          requests.push(r)
          const create = r.method === 'POST'
          const response = wan
            ? { output: { task_id: 'accepted-advanced', task_status: create ? 'PENDING' : 'RUNNING' } }
            : { id: 'accepted-advanced', status: create ? 'queued' : 'running' }
          return {
            status: 200,
            headers: {},
            elapsedMs: 0,
            correlationId: r.correlationId,
            body: new TextEncoder().encode(JSON.stringify(response)),
          }
        },
      }
      let removeOwnerDuringResolve = false
      const dependencies = {
        resolveOperationSource: async () =>
          sourcePath === 'task_identity' ? { identity: primarySource, url, facts } : undefined,
        dataStore,
        eventBus: new TaskEventBus(),
        createProviderService: () => createOfficialVideoTaskService(provider, client),
        resolveVideoGenerationConfig: async (id: string) => {
          expect(id).toBe('model-original')
          if (removeOwnerDuringResolve) {
            removeOwnerDuringResolve = false
            await dataStore.transact((data) => deleteWorkspaceItem(data, chatId))
          }
          return binding
        },
      }
      const coordinator = new VideoTaskCoordinator(dependencies)
      const request: VideoGenerationRequest = {
        modelConfigId: 'model-original',
        model,
        provider,
        prompt: '将背景改成清晨。',
        mode,
        content: [
          { type: 'text', text: '将背景改成清晨。' },
          ...(sourcePath === 'explicit'
            ? [{ type: 'video_url' as const, video_url: { url }, role: 'reference_video' as const }]
            : sourcePath === 'auxiliary'
              ? [{ type: 'video_url' as const, video_url: { url: auxiliaryUrl }, role: 'reference_video' as const }]
              : []),
        ],
        ratio: 'adaptive',
        resolution: '720p',
        duration: !wan && mode === 'edit' ? -1 : 5,
        generateAudio: false,
        outputFormat: wan ? 'mp4' : 'mov',
        primarySource,
        ...(mode === 'extend' ? { extendDirection: 'forward' } : {}),
      }
      await expect(
        coordinator.createTask(request, { kind: 'quick_generate', conversationId: 'missing-chat-owner' }),
      ).rejects.toMatchObject({ code: 'chat_owner_unavailable' })
      expect(requests).toHaveLength(0)
      const task = await coordinator.createTask(request, { kind: 'quick_generate', conversationId: chatId })
      expect(task).toMatchObject({ providerConnectionId: 'connection-original', upstreamModel: model })
      const body = JSON.parse(requests[0]!.body as string)
      expect(body.model).toBe(model)
      const ordinal = sourcePath === 'auxiliary' ? 2 : 1
      if (wan) {
        expect(body.input.prompt).toContain(`${mode === 'edit' ? '编辑' : '向后延长'}主源视频${ordinal}`)
        expect(
          body.input.media
            .filter((item: { type: string }) => item.type === 'reference_video')
            .map((item: { url: string }) => item.url),
        ).toEqual(sourcePath === 'auxiliary' ? [auxiliaryUrl, url] : [url])
        expect(body).not.toHaveProperty('omni_reference_task_type')
      } else
        expect(body).toMatchObject({
          omni_reference_task_type: mode,
          output_format: 'mov',
          duration: mode === 'edit' ? -1 : 5,
        })
      const changedDraft = { ...request, prompt: 'Changed after submit', duration: 30 }
      expect(changedDraft.prompt).not.toBe(task.prompt)
      const restarted = new VideoTaskCoordinator(dependencies)
      await restarted.refreshTask(task.id)
      expect(requests).toHaveLength(2)
      expect(requests[1]!.method).toBe('GET')
      expect(requests[1]!.url.hostname).toBe(new URL(binding.config.baseUrl).hostname)
      const saved = (await dataStore.read()).tasks.find((item) => item.id === task.id)!
      expect(saved.request?.primarySource).toEqual(primarySource)
      expect(saved.request?.prompt).toBe('将背景改成清晨。')
      expect(saved.request?.outputFormat).toBe(wan ? 'mp4' : 'mov')
      removeOwnerDuringResolve = true
      await expect(
        coordinator.createTask(request, { kind: 'quick_generate', conversationId: chatId }),
      ).rejects.toMatchObject({ code: 'chat_owner_unavailable' })
      expect(requests).toHaveLength(2)
      expect((await dataStore.read()).workspaceItems.some((item) => item.id === chatId)).toBe(false)
    },
  )
})

it('Chat annotations export before upload, preserve durable identity, and reach native HTTP with final ordinals', async () => {
  const model = 'doubao-seedance-2-5-260628',
    provider = 'volcengine' as const
  const root = resolve(process.cwd(), '../../tmp/video-annotation-editor')
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, 'chat-main-'))
  const dataStore = new VideoToolDataStore(join(dir, 'data.json'))
  let chatId = ''
  await dataStore.transact((data) => {
    const created = createWorkspaceItem(data, { kind: 'chat', title: 'Annotation operation' })
    chatId = created.item.id
    return created.data
  })
  const source = { kind: 'asset' as const, assetId: 'source-video' },
    url = 'https://media.test/source.mp4'
  const hash = 'a'.repeat(64),
    assetId = `video-annotation-${hash}`,
    annotationDocument = { id: 'doc-1', version: 3, sourceRevision: 'source-revision' }
  const calls: string[] = [],
    requests: ProviderHttpRequest[] = []
  await dataStore.transact((data) => ({
    ...data,
    assetCache: {
      ...data.assetCache,
      items: [
        {
          id: source.assetId,
          name: 'Video',
          assetType: 'Video',
          assetUrl: url,
          url,
          status: 'Active',
          videoInputMediaFacts: {
            mimeType: 'video/mp4',
            sizeBytes: 1024,
            width: 1280,
            height: 720,
            codec: 'avc1',
            framesPerSecond: 24,
            durationSeconds: 5,
          },
        },
        {
          id: 'aux',
          name: 'Ref',
          assetType: 'Image',
          assetUrl: 'https://media.test/aux.png',
          status: 'Active',
          width: 1280,
          height: 720,
          sizeBytes: 1024,
          mimeType: 'image/png',
        },
      ],
    },
  }))
  const binding: ActiveResolvedVideoGenerationConfig = {
    providerProfileId: 'p',
    providerConnectionId: 'c',
    adapterId: 'volcengine.seedance',
    contractVersion: 1,
    upstreamModel: model,
    legacyProvider: provider,
    config: {
      provider,
      baseUrl: 'https://ark.cn-beijing.volces.com',
      apiKey: 'synthetic',
      defaultModel: model,
      defaultResolution: '720p',
      defaultRatio: 'adaptive',
      defaultDuration: 5,
      generateAudio: false,
      enableWebSearch: false,
      models: [getReviewedVideoModelConfig(model)!],
    },
  }
  const client: ProviderHttpClient = {
    async request(r) {
      requests.push(r)
      return {
        status: 200,
        headers: {},
        elapsedMs: 0,
        correlationId: r.correlationId,
        body: new TextEncoder().encode('{"id":"annotated","status":"queued"}'),
      }
    },
  }
  const coordinator = new VideoTaskCoordinator({
    dataStore,
    eventBus: new TaskEventBus(),
    resolveVideoGenerationConfig: async () => binding,
    createProviderService: () => createOfficialVideoTaskService(provider, client),
    resolveAnnotation: async (ref, primary) => {
      calls.push('export')
      expect(ref).toEqual(annotationDocument)
      expect(primary).toEqual(source)
      return {
        frames: [
          { assetId, contentHash: hash, timestamp: 1.25, frameId: 'f1' },
          { assetId, contentHash: hash, timestamp: 2.5, frameId: 'f2' },
        ],
        editRange: { startSeconds: 1, endSeconds: 4 },
      }
    },
    resolveAnnotationAsset: (id) =>
      id === assetId
        ? {
            id,
            name: 'Annotation',
            assetType: 'Image',
            assetUrl: 'hoodmagic-media://annotation/image',
            status: 'Active',
            contentHash: hash,
          }
        : undefined,
    resolveLocalReference: async (asset) => {
      calls.push('upload')
      expect(asset.id).toBe(assetId)
      return {
        identity: { kind: 'asset', assetId },
        url: 'https://media.test/annotation.png',
        facts: { mimeType: 'image/png', sizeBytes: 1024, width: 1280, height: 720 },
      }
    },
  })
  await expect(
    coordinator.createTask(
      {
        modelConfigId: 'm',
        model,
        prompt: '',
        mode: 'edit',
        content: [],
        ratio: 'adaptive',
        resolution: '720p',
        duration: -1,
        generateAudio: false,
        primarySource: source,
        annotationDocument,
      },
      { kind: 'quick_generate', conversationId: chatId },
    ),
  ).rejects.toMatchObject({ code: 'video_annotation_requirement_missing' })
  expect(calls).toEqual(['export'])
  expect(requests).toHaveLength(0)
  calls.length = 0
  const task = await coordinator.createTask(
    {
      modelConfigId: 'm',
      model,
      prompt: '只改变图片1所示颜色。',
      mode: 'edit',
      content: [
        { type: 'text', text: '只改变图片1所示颜色。' },
        { type: 'image_url', image_url: { url: 'https://media.test/aux.png' }, role: 'reference_image' },
      ],
      ratio: 'adaptive',
      resolution: '720p',
      duration: -1,
      generateAudio: true,
      watermark: true,
      outputFormat: 'mov',
      primarySource: source,
      annotationDocument,
    },
    { kind: 'quick_generate', conversationId: chatId },
  )
  expect(calls).toEqual(['export', 'upload'])
  const body = JSON.parse(requests[0]!.body as string)
  expect(body).toMatchObject({
    omni_reference_task_type: 'edit',
    ratio: 'adaptive',
    duration: -1,
    output_format: 'mov',
    generate_audio: true,
    watermark: true,
  })
  expect(body.content.filter((x: { type: string }) => x.type === 'image_url')).toHaveLength(2)
  expect(body.content[0].text).toContain('@图片2 对应主源@视频1第 1.250 秒')
  expect(body.content[0].text).toContain('@图片2 对应主源@视频1第 2.500 秒')
  expect(body).not.toHaveProperty('annotationDocument')
  expect(body).not.toHaveProperty('mask')
  const reopened = new VideoToolDataStore(join(dir, 'data.json'))
  const saved = (await reopened.read()).tasks.find((t) => t.id === task.id)!
  expect(saved.request?.annotationDocument).toEqual(annotationDocument)
  expect(saved.request?.prompt).toBe('只改变图片1所示颜色。')
  expect(saved.request?.primarySource).toEqual(source)
  expect((await reopened.read()).assetCache.items.some((a) => a.id === assetId)).toBe(false)
})

it('Chat annotation descriptions alone compile against an ordinary image with matching pixels without a duplicate upload', async () => {
  const model = 'doubao-seedance-2-5-260628',
    provider = 'volcengine' as const
  const root = resolve(process.cwd(), '../../tmp/video-annotation-editor')
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, 'chat-main-'))
  const dataStore = new VideoToolDataStore(join(dir, 'data.json'))
  let chatId = ''
  await dataStore.transact((data) => {
    const created = createWorkspaceItem(data, { kind: 'chat', title: 'Annotation operation' })
    chatId = created.item.id
    return created.data
  })
  const source = { kind: 'asset' as const, assetId: 'source-video' },
    url = 'https://media.test/source.mp4'
  const hash = 'a'.repeat(64),
    assetId = `video-annotation-${hash}`,
    annotationDocument = { id: 'doc-1', version: 3, sourceRevision: 'source-revision' }
  const calls: string[] = [],
    requests: ProviderHttpRequest[] = []
  await dataStore.transact((data) => ({
    ...data,
    assetCache: {
      ...data.assetCache,
      items: [
        {
          id: source.assetId,
          name: 'Video',
          assetType: 'Video',
          assetUrl: url,
          url,
          status: 'Active',
          videoInputMediaFacts: {
            mimeType: 'video/mp4',
            sizeBytes: 1024,
            width: 1280,
            height: 720,
            codec: 'avc1',
            framesPerSecond: 24,
            durationSeconds: 5,
          },
        },
        {
          id: 'aux',
          name: 'Ref',
          assetType: 'Image',
          assetUrl: 'https://media.test/aux.png',
          contentHash: hash,
          status: 'Active',
          width: 1280,
          height: 720,
          sizeBytes: 1024,
          mimeType: 'image/png',
        },
      ],
    },
  }))
  const binding: ActiveResolvedVideoGenerationConfig = {
    providerProfileId: 'p',
    providerConnectionId: 'c',
    adapterId: 'volcengine.seedance',
    contractVersion: 1,
    upstreamModel: model,
    legacyProvider: provider,
    config: {
      provider,
      baseUrl: 'https://ark.cn-beijing.volces.com',
      apiKey: 'synthetic',
      defaultModel: model,
      defaultResolution: '720p',
      defaultRatio: 'adaptive',
      defaultDuration: 5,
      generateAudio: false,
      enableWebSearch: false,
      models: [getReviewedVideoModelConfig(model)!],
    },
  }
  const client: ProviderHttpClient = {
    async request(r) {
      requests.push(r)
      return {
        status: 200,
        headers: {},
        elapsedMs: 0,
        correlationId: r.correlationId,
        body: new TextEncoder().encode('{"id":"annotated","status":"queued"}'),
      }
    },
  }
  const coordinator = new VideoTaskCoordinator({
    dataStore,
    eventBus: new TaskEventBus(),
    resolveVideoGenerationConfig: async () => binding,
    createProviderService: () => createOfficialVideoTaskService(provider, client),
    resolveAnnotation: async (ref, primary) => {
      calls.push('export')
      expect(ref).toEqual(annotationDocument)
      expect(primary).toEqual(source)
      return {
        frames: [
          {
            assetId,
            contentHash: hash,
            timestamp: 1.25,
            frameId: 'f1',
            entryId: 'entry-one',
            description: '第一帧更换主体',
          },
          {
            assetId,
            contentHash: hash,
            timestamp: 2.5,
            frameId: 'f2',
            entryId: 'entry-two',
            description: '第二帧保留背景',
          },
        ],
        editRange: { startSeconds: 1, endSeconds: 4 },
      }
    },
    resolveAnnotationAsset: (id) =>
      id === assetId
        ? {
            id,
            name: 'Annotation',
            assetType: 'Image',
            assetUrl: 'hoodmagic-media://annotation/image',
            status: 'Active',
            contentHash: hash,
          }
        : undefined,
    resolveLocalReference: async (asset) => {
      calls.push('upload')
      expect(asset.id).toBe(assetId)
      return {
        identity: { kind: 'asset', assetId },
        url: 'https://media.test/annotation.png',
        facts: { mimeType: 'image/png', sizeBytes: 1024, width: 1280, height: 720 },
      }
    },
  })
  const task = await coordinator.createTask(
    {
      modelConfigId: 'm',
      model,
      prompt: '',
      mode: 'edit',
      content: [
        { type: 'text', text: '' },
        { type: 'image_url', image_url: { url: 'https://media.test/aux.png' }, role: 'reference_image' },
      ],
      ratio: 'adaptive',
      resolution: '720p',
      duration: -1,
      generateAudio: true,
      watermark: true,
      outputFormat: 'mov',
      primarySource: source,
      annotationDocument,
    },
    { kind: 'quick_generate', conversationId: chatId },
  )
  expect(calls).toEqual(['export'])
  const body = JSON.parse(requests[0]!.body as string)
  expect(body).toMatchObject({
    omni_reference_task_type: 'edit',
    ratio: 'adaptive',
    duration: -1,
    output_format: 'mov',
    generate_audio: true,
    watermark: true,
  })
  expect(body.content.filter((x: { type: string }) => x.type === 'image_url')).toHaveLength(1)
  expect(body.content[0].text).toContain('@图片1 对应主源@视频1第 1.250 秒')
  expect(body.content[0].text).toContain('@图片1 对应主源@视频1第 2.500 秒')
  expect(body.content[0].text).toContain('第一帧更换主体')
  expect(body.content[0].text).toContain('第二帧保留背景')
  expect(body).not.toHaveProperty('annotationDocument')
  expect(body).not.toHaveProperty('mask')
  const reopened = new VideoToolDataStore(join(dir, 'data.json'))
  const saved = (await reopened.read()).tasks.find((t) => t.id === task.id)!
  expect(saved.request?.annotationDocument).toEqual(annotationDocument)
  expect(saved.request?.prompt).toBe('')
  expect(saved.request?.primarySource).toEqual(source)
  expect((await reopened.read()).assetCache.items.some((a) => a.id === assetId)).toBe(false)
})
