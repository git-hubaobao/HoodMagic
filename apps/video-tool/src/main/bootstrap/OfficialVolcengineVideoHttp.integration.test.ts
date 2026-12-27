import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { getReviewedVideoModelCapabilities, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import {
  createOfficialVolcengineVideoHttpClient,
  createOfficialVolcengineVideoTaskService,
} from './OfficialVolcengineVideoTaskService'
import { resolveVideoV5GatewayBinding } from '../features/generation/video/VideoV5RuntimeBinding'
import { standardSeedanceValues, additionalOfficialSeedancePresets } from '../media/registry/volcengineVideoContract'
import { createPublicAdmissionFixture } from '../media/ProviderPublicAdmissionFixture'
import { seedHistoricalSeedanceStore, seedanceRevisionTwoFixtures } from '../media/testFixtures/seedanceRevisionTwo'

// Reproduce the enrollment policy used to save SD1.5, as in ArkModelPersistenceReadiness.
// VideoProductHistory separately verifies that current policy blocks new use of this model.
vi.mock('../media/registry/VideoProductPolicy', async importOriginal => {
  const policy = await importOriginal<typeof import('../media/registry/VideoProductPolicy')>()
  return { ...policy, reviewedVideoProduct: (identity: import('../media/registry/VideoProductPolicy').VideoProductIdentity) =>
    identity.providerDefinitionId === 'volcengine' && identity.adapterId === 'volcengine.seedance' &&
    identity.upstreamModel === 'doubao-seedance-1-5-Pro-251215' && identity.contractVersion === 1
      ? { ...identity, promptOnly: true, sourceEdit: false, annotationEdit: false }
      : policy.reviewedVideoProduct(identity) }
})

// A real independent HTTP receiver sits AFTER the official production wrapper.
// Only this test's injected fetch rewrites the already-approved destination.
describe('official Ark final HTTP JSON contract (offline receiver)', () => {
  it.each(seedanceRevisionTwoFixtures.flatMap(historical => [false, true].map(legacyV4Identity => ({ historical, legacyV4Identity }))))(
    'submits and polls $historical.upstreamModel (V4: $legacyV4Identity) using its real migrated Store -> Facade -> Resolver binding', async ({ historical, legacyV4Identity }) => {
    const evidenceRoot = resolve(process.cwd(), '../../output/qa-chains/seedance')
    await mkdir(evidenceRoot, { recursive: true })
    const directory = await mkdtemp(join(evidenceRoot, 'migrated-http-'))
    const seeded = await seedHistoricalSeedanceStore(directory, historical, { legacyV4Identity })
    const fixture = await createPublicAdmissionFixture(directory, [])
    const bodies: Record<string, unknown>[] = []
    const frameBytes: Partial<Record<'first_frame' | 'last_frame', Buffer>> = {}
    if (historical.upstreamModel === 'doubao-seedance-1-5-Pro-251215') {
      for (const [role, background] of [['first_frame', '#446688'], ['last_frame', '#886644']] as const) {
        const bytes = await sharp({ create: { width: 640, height: 360, channels: 3, background } }).png().toBuffer()
        expect(await sharp(bytes).metadata()).toMatchObject({ format: 'png', width: 640, height: 360 })
        frameBytes[role] = bytes
        await writeFile(join(directory, role + '.png'), bytes)
      }
    }
    let status = 'queued'
    let requests = 0
    const server = createServer(async (req, res) => {
      requests++
      const frame = req.url === '/fixtures/first_frame.png' ? frameBytes.first_frame
        : req.url === '/fixtures/last_frame.png' ? frameBytes.last_frame : undefined
      if (req.method === 'GET' && frame) {
        res.setHeader('content-type', 'image/png')
        res.end(frame)
        return
      }
      if (req.method === 'POST') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()))
      }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ id: 'historical-offline-task', status,
        ...(status === 'succeeded' ? { content: { video_url: 'https://media.example.test/fixture-output.mp4' } } : {}),
      }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address() as { port: number }
      const service = createOfficialVolcengineVideoTaskService(createOfficialVolcengineVideoHttpClient(async (url, init) => {
        // The real wrapper validates the official destination; this test-owned
        // injected transport is the only component that redirects to loopback.
        expect(new URL(String(url)).origin).toBe('https://ark.cn-beijing.volces.com')
        expect(init?.redirect).toBe('manual')
        return fetch(`http://127.0.0.1:${address.port}${new URL(String(url)).pathname}`, init)
      }))
      expect((await fixture.facade.listManagedModels()).find(model => model.id === seeded.modelId))
        .toMatchObject({ runtimeReadiness: 'ready', isDefault: true })
      const runtimeBinding = await fixture.configuration.resolveRuntimeBinding(seeded.modelId, 'video')
      expect(runtimeBinding.capabilityValues).toMatchObject({ videoCapabilityRevision: 3,
        supportsEdit: historical.supportsEdit, supportsExtend: historical.supportsExtend })
      const gateway = resolveVideoV5GatewayBinding(runtimeBinding)
      if (historical.upstreamModel === 'doubao-seedance-1-5-Pro-251215') {
        expect({ ...getReviewedVideoModelCapabilities(historical.upstreamModel), videoCapabilityRevision: 3 })
          .toEqual(runtimeBinding.capabilityValues)
        expect(Object.keys(runtimeBinding.capabilityValues)).toHaveLength(17)
      }
      const request: VideoGenerationRequest = {
        modelConfigId: seeded.modelId, model: gateway.config.defaultModel, prompt: 'Isolated historical fixture', mode: 'text_only',
        content: [{ type: 'text', text: 'Isolated historical fixture' }], resolution: '720p', ratio: '16:9', duration: 5,
        generateAudio: true, watermark: false, returnLastFrame: true,
      }
      const task = await service.createTask(request, gateway.config)
      expect(bodies).toHaveLength(1)
      expect(bodies[0]).toMatchObject({ model: historical.upstreamModel, content: request.content, duration: 5 })
      const acceptedSnapshot = JSON.stringify(task)
      for (const nextStatus of ['running', 'succeeded'] as const) {
        status = nextStatus
        expect((await service.refreshTask(task, gateway.config)).status).toBe(nextStatus)
      }
      const basicModes: string[] = ['text_only']
      if (historical.upstreamModel === 'doubao-seedance-1-5-Pro-251215') {
        const frame = (role: 'first_frame' | 'last_frame') => ({ type: 'image_url' as const,
          image_url: { url: `http://127.0.0.1:${address.port}/fixtures/${role}.png` }, role })
        // These two URLs serve the actual isolated PNGs above. No supplier is
        // asked to fetch a loopback resource and no real source is uploaded.
        for (const role of ['first_frame', 'last_frame'] as const) {
          const image = await fetch(frame(role).image_url.url)
          expect(image.headers.get('content-type')).toBe('image/png')
          expect(Buffer.from(await image.arrayBuffer())).toEqual(frameBytes[role])
        }
        for (const mode of ['first_frame', 'first_last_frame'] as const) {
          status = 'queued'
          const content = [{ type: 'text' as const, text: 'Isolated ordered frame fixture' }, frame('first_frame'),
            ...(mode === 'first_last_frame' ? [frame('last_frame')] : [])]
          const before = bodies.length
          await service.createTask({ ...request, mode, content, seed: 0, watermark: true }, gateway.config)
          expect(bodies).toHaveLength(before + 1)
          expect(bodies.at(-1)).toEqual({ model: historical.upstreamModel, content,
            resolution: '720p', ratio: '16:9', duration: 5, generate_audio: true,
            watermark: true, return_last_frame: true, seed: 0 })
          basicModes.push(mode)
        }
      }
      // Starting from the same valid request and migrated binding, exercise the
      // exact operation boundary without any upload or external receiver.
      const operations: Record<string, string> = {}
      for (const mode of ['edit', 'extend'] as const) {
        status = 'queued'
        const operationRequest: VideoGenerationRequest = { ...request, mode, ratio: 'adaptive',
          duration: mode === 'edit' ? -1 : 5,
          primarySource: { kind: 'asset', assetId: 'synthetic-primary-video' },
          ...(mode === 'extend' ? { extendDirection: 'forward' as const } : {}),
          content: [{ type: 'text', text: 'Isolated operation' },
            { type: 'video_url', video_url: { url: 'https://media.example.test/synthetic-source.mp4' }, role: 'reference_video' }],
        }
        const before = bodies.length
        if (!historical.supportsEdit) {
          await expect(service.createTask(operationRequest, gateway.config)).rejects.toBeDefined()
          expect(bodies).toHaveLength(before)
          operations[mode] = 'rejected-before-http'
        } else {
          await service.createTask(operationRequest, gateway.config)
          expect(bodies).toHaveLength(before + 1)
          expect(bodies.at(-1)).toEqual({
            model: historical.upstreamModel, omni_reference_task_type: mode,
            content: operationRequest.content, resolution: '720p', ratio: 'adaptive',
            duration: mode === 'edit' ? -1 : 5, generate_audio: true,
            watermark: false, return_last_frame: true,
          })
          operations[mode] = 'submitted-to-loopback'
        }
      }
      expect(JSON.stringify(task)).toBe(acceptedSnapshot)
      expect(fixture.providerFetch).not.toHaveBeenCalled()
      expect(fixture.forbidden).not.toHaveBeenCalled()
      await writeFile(join(directory, 'http-evidence.json'), JSON.stringify({
        fixtureSourceCommit: '2015609229a36a5d50e915357cb7a24ef538aa93', upstreamModel: historical.upstreamModel,
        enrollmentPolicy: historical.upstreamModel === 'doubao-seedance-1-5-Pro-251215' ? 'historical' : 'current',
        modelId: seeded.modelId, legacyV4Identity, bindingSource: 'Store -> Facade -> Resolver', requests,
        submittedBodies: bodies, pollStates: ['running', 'succeeded'], basicModes, operations,
        actualProviderRequests: 0, uploadedRealMedia: false,
      }, null, 2))
    } finally {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      await fixture.close()
    }
  }, 30_000)

  it('receives exact mode roles and all non-default controls, polls terminal states, never retries an unknown create', async () => {
    const bodies: Record<string, unknown>[] = []
    let status = 'queued'
    let unknownCreate = false
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      if (req.method === 'POST') {
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()))
        if (unknownCreate) {
          req.socket.destroy()
          return
        }
      }
      res.setHeader('content-type', 'application/json')
      if (req.method === 'DELETE') {
        res.end('{}')
        return
      }
      res.end(
        JSON.stringify({
          id: 'offline-task',
          status,
          ...(status === 'succeeded'
            ? {
                content: {
                  video_url: 'https://media.example.test/video.mp4',
                  last_frame_url: 'https://media.example.test/tail.jpg',
                },
              }
            : {}),
          ...(status === 'failed' ? { error: { code: 'offline_failure', message: 'Fixture failure' } } : {}),
        }),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address() as { port: number }
    const officialClient = createOfficialVolcengineVideoHttpClient(async (url, init) => {
      expect(new URL(String(url)).origin).toBe('https://ark.cn-beijing.volces.com')
      expect(init?.redirect).toBe('manual')
      return fetch(`http://127.0.0.1:${address.port}${new URL(String(url)).pathname}`, init)
    })
    const service = createOfficialVolcengineVideoTaskService(officialClient)
    const binding = (model: string, capabilityValues: Record<string, unknown>) =>
      resolveVideoV5GatewayBinding({
        modelConfigId: 'offline-model',
        providerProfileId: 'offline-profile',
        providerConnectionId: 'offline-connection',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        mediaKind: 'video',
        upstreamModel: model,
        endpointSchemaId: 'endpoint.volcengine-ark.v1',
        endpointConfig: { region: 'cn-beijing' },
        credentials: { apiKey: 'test-api-key' },
        capabilitySchemaId: 'capability.volcengine.seedance.v1',
        capabilityValues: capabilityValues as never,
      })
    const sd2 = binding('doubao-seedance-2-0-260128', standardSeedanceValues())
    const media = (role: 'first_frame' | 'last_frame' | 'reference_image') => ({
      type: 'image_url' as const,
      image_url: { url: `https://media.example.test/${role}.png` },
      role,
    })
    const modes: Array<[VideoGenerationRequest['mode'], VideoGenerationRequest['content']]> = [
      ['text_only', []],
      ['first_frame', [media('first_frame')]],
      ['first_last_frame', [media('first_frame'), media('last_frame')]],
      [
        'reference',
        [
          media('reference_image'),
          { type: 'video_url', video_url: { url: 'https://media.example.test/input.mp4' }, role: 'reference_video' },
          { type: 'audio_url', audio_url: { url: 'https://media.example.test/input.wav' }, role: 'reference_audio' },
        ],
      ],
    ]
    try {
      let task
      let lastRequest: VideoGenerationRequest | undefined
      for (const [index, [mode, content]] of modes.entries()) {
        const request: VideoGenerationRequest = {
          modelConfigId: 'offline-model',
          model: sd2.config.defaultModel,
          prompt: 'Offline scene',
          mode,
          content: [{ type: 'text', text: 'Offline scene' }, ...content],
          resolution: '4k',
          ratio: '9:16',
          duration: [11, 13, 14, -1][index]!,
          generateAudio: true,
          watermark: true,
          returnLastFrame: true,
          tools: [{ type: 'web_search' }],
        }
        task = await service.createTask(request, sd2.config)
        lastRequest = request
        expect(bodies[index]).toEqual({
          model: sd2.config.defaultModel,
          content: request.content,
          resolution: '4k',
          ratio: '9:16',
          duration: request.duration,
          generate_audio: true,
          watermark: true,
          return_last_frame: true,
          tools: [{ type: 'web_search' }],
        })
        expect(bodies[index]).not.toHaveProperty('mode')
      }
      for (const state of ['running', 'succeeded', 'failed', 'expired', 'cancelled'] as const) {
        status = state
        const result = await service.refreshTask(task!, sd2.config)
        expect(result.status).toBe(state)
        if (state === 'succeeded')
          expect(result).toMatchObject({
            videoUrl: 'https://media.example.test/video.mp4',
            lastFrameUrl: 'https://media.example.test/tail.jpg',
          })
      }
      const pro = additionalOfficialSeedancePresets().find(item => item.upstreamModel === 'doubao-seedance-1-5-Pro-251215')!
      const proBinding = binding(pro.upstreamModel, pro.capabilityValues)
      await expect(
        service.createTask({ ...lastRequest!, model: pro.upstreamModel }, proBinding.config),
      ).rejects.toThrow()
      status = 'queued'
      await service.createTask(
        {
          ...lastRequest!,
          model: pro.upstreamModel,
          mode: 'text_only',
          content: [{ type: 'text', text: 'Scene' }],
          resolution: '1080p',
          duration: 12,
          seed: 2147483647,
          tools: [],
        },
        proBinding.config,
      )
      expect(bodies.at(-1)).toMatchObject({
        model: pro.upstreamModel,
        seed: 2147483647,
        resolution: '1080p',
        duration: 12,
      })
      const before = bodies.length
      unknownCreate = true
      await expect(service.createTask(lastRequest!, sd2.config)).rejects.toThrow()
      expect(bodies).toHaveLength(before + 1)
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
