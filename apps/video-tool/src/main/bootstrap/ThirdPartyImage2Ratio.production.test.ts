import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CreateImageTaskRequest } from '@hoodmagic/image-core'
import { GPT_IMAGE_PRODUCT_SIZES } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { ImageArtifactStore } from '../images/imageArtifactStore'
import { ImageReferenceStagingService } from '../images/imageReferenceStagingService'
import { ImageTaskCoordinator } from '../images/imageTaskCoordinator'
import { cloneImageTask, toPublicImageTaskRequest } from '../images/imageTaskCoordinatorContracts'
import { ImageTaskEventBus } from '../images/imageTaskEventBus'
import { IMAGE_SIZING_REVISION } from '../media/imageSizingCapabilityUpgrade'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Service'
import { VideoToolDataStore } from '../videoToolDataStore'
import { createMainCoreImageProviderService } from './MainCoreImageProviderService'

const root = fileURLToPath(new URL('../../../../../tmp/', import.meta.url))
const originalPrompt = 'A lantern in a snowy forest'
const cases = [
  ['3:4', '1536x2048'],
  ['4:3', '2048x1536'],
  ['16:9', '2048x1152'],
  ['1:1', '1920x1920'],
] as const

const createFixture = async (
  providerDefinitionId: 'openai-compatible' | 'third-party-compatible',
  upstreamModel: string,
) => {
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'image2-ratio-production-'))
  const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
  let binding: MainOnlyResolvedProviderRuntimeBinding = {
    providerDefinitionId,
    modelConfigId: 'model-1',
    providerProfileId: 'profile-1',
    providerConnectionId: 'connection-1',
    adapterId: 'openai.images',
    contractVersion: 1,
    mediaKind: 'image',
    upstreamModel,
    endpointSchemaId: 'endpoint.openai-compatible.v1',
    endpointConfig: { baseUrl: 'https://fixture.example.test/v1' },
    credentials: { apiKey: 'fixture-key' },
    capabilitySchemaId: 'capability.openai.images.v1',
    capabilityValues: {
      textToImage: true,
      referenceImage: true,
      maskedEdit: true,
      ...(providerDefinitionId === 'third-party-compatible' ? { imageEditEncoding: 'multipart' } : {}),
      supportedSizes: [...GPT_IMAGE_PRODUCT_SIZES],
      defaultSize2k: '1920x1920',
      sizingRevision: IMAGE_SIZING_REVISION,
    },
  }
  let bytes = await sharp({ create: { width: 768, height: 1024, channels: 4, background: '#18a999' } })
    .png()
    .toBuffer()
  const submitted: { url: string; body: Record<string, unknown>; multipart: boolean }[] = []
  let responseGate: Promise<void> | undefined
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const multipart = init?.body instanceof FormData
    submitted.push({
      url: String(url),
      multipart,
      body: multipart ? Object.fromEntries((init?.body as FormData).entries()) : JSON.parse(String(init?.body)),
    })
    await responseGate
    // Deliberately advertise the requested portrait dimensions while returning
    // different actual pixels. Durable dimensions must come from decoding.
    return Response.json({ size: '1536x2048', data: [{ b64_json: bytes.toString('base64') }] })
  })
  const service = createMainCoreImageProviderService({
    dataStore,
    credentialStore: {} as never,
    resolveRuntimeBinding: async () => binding,
    providerFetch: fetch,
  })
  const staging = new ImageReferenceStagingService({ directory: join(directory, 'references') })
  const coordinator = new ImageTaskCoordinator({
    dataStore,
    providerService: service,
    stagingService: staging,
    artifactStore: new ImageArtifactStore({ directory: join(directory, 'artifacts') }),
    eventBus: new ImageTaskEventBus(),
  })
  const create = async (overrides: Partial<CreateImageTaskRequest> = {}) => {
    const task = await coordinator.create({
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      prompt: originalPrompt,
      size: '1536x2048',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
      origin: { kind: 'chat', workspaceItemId: 'chat-1' },
      ...overrides,
    })
    await vi.waitFor(
      async () =>
        expect((await dataStore.read()).imageTasks.find((row) => row.id === task.id)?.status).toBe('succeeded'),
      { timeout: 10000 },
    )
    const persisted = (await dataStore.read()).imageTasks.find((row) => row.id === task.id)
    if (!persisted) throw new Error('durable task absent')
    expect(persisted.request.prompt).toBe(originalPrompt)
    expect(persisted.request.upstreamModelSnapshot).toBe(upstreamModel)
    expect(persisted.request.runtimeBinding?.upstreamModel).toBe(upstreamModel)
    const decoded = await sharp(bytes).metadata()
    expect((await dataStore.read()).imageArtifacts.find((row) => row.taskId === task.id)).toMatchObject({
      width: decoded.width,
      height: decoded.height,
    })
    return persisted
  }
  return {
    coordinator,
    directory,
    holdResponses: (gate: Promise<void> | undefined) => {
      responseGate = gate
    },
    staging,
    create,
    submitted,
    bytes,
    service,
    dataStore,
    switchIdentity: (identity: typeof providerDefinitionId) => {
      binding = { ...binding, providerDefinitionId: identity }
    },
    setOutput: (value: Buffer) => {
      bytes = value
    },
  }
}

describe.each(['gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'])(
  '%s production coordinator visual parameter request contract',
  (model) => {
    const fixture = (identity: 'openai-compatible' | 'third-party-compatible') => createFixture(identity, model)
    it.each(['chat', 'workflow'] as const)(
      'third-party %s sends the selected ratio exactly once and preserves its durable original',
      async (kind) => {
        const f = await fixture('third-party-compatible')
        try {
          for (const [aspectRatio, size] of cases) {
            await f.create({
              size,
              parameterSelection: { aspectRatio, resolutionTier: '2k' },
              origin:
                kind === 'chat'
                  ? { kind: 'chat', workspaceItemId: 'chat-1' }
                  : { kind: 'workflow', workflowId: 'workflow-1', nodeId: 'node-1', runId: 'run-1' },
            })
            const sent = f.submitted.at(-1)
            if (!sent) throw new Error('wire request absent')
            expect(sent.body.size).toBe(size)
            expect(String(sent.body.prompt)).toContain(originalPrompt)
            expect(String(sent.body.prompt).split(aspectRatio)).toHaveLength(2)
            expect(sent.body.prompt).toContain(`Target canvas dimensions: ${size} pixels.`)
            expect(sent.body.prompt).toContain('Requested resolution tier: 2K.')
            expect(sent.body.prompt).toContain('Image quality: auto')
            expect(String(sent.body.prompt).match(/Visual generation constraints:/gu)).toHaveLength(1)
            expect(sent.multipart).toBe(false)
          }
          expect(f.submitted).toHaveLength(cases.length)
        } finally {
          await f.coordinator.dispose()
        }
      },
    )

    it.each(['openai-compatible', 'third-party-compatible'] as const)(
      '%s preserves protocol fields across generation, reference and mask',
      async (identity) => {
        const f = await fixture(identity)
        try {
          for (const mode of ['generate', 'reference', 'mask'] as const) {
            const reference =
              mode === 'generate'
                ? undefined
                : await f.staging.stageBytes({ name: 'reference.png', mimeType: 'image/png', bytes: f.bytes })
            const mask =
              mode === 'mask'
                ? await f.staging.stageBytes({
                    name: 'mask.png',
                    mimeType: 'image/png',
                    bytes: await sharp({
                      create: { width: 768, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
                    })
                      .png()
                      .toBuffer(),
                  })
                : undefined
            await f.create({
              ...(reference
                ? { referenceImages: [{ source: 'staged_file', referenceId: reference.referenceId }] }
                : {}),
              ...(mask
                ? { mask: { source: 'staged_file', referenceId: mask.referenceId }, editSizeOverride: '1536x2048' }
                : { parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' } }),
            })
            const sent = f.submitted.at(-1)
            if (!sent) throw new Error('wire request absent')
            expect(new URL(sent.url).pathname).toBe(mode === 'generate' ? '/v1/images/generations' : '/v1/images/edits')
            const multipart = mode !== 'generate' && (identity === 'third-party-compatible' || model === 'gpt-image-2')
            expect(sent.multipart).toBe(multipart)
            expect(sent.body).toMatchObject({
              model,
              size: '1536x2048',
              quality: 'auto',
              n: multipart ? '1' : 1,
              output_format: 'png',
            })
            if (identity === 'openai-compatible') expect(sent.body.prompt).toBe(originalPrompt)
            else expect(String(sent.body.prompt).split('3:4')).toHaveLength(2)
            expect(Object.keys(sent.body).sort()).toEqual(
              [
                'model',
                'prompt',
                'size',
                'quality',
                'n',
                'output_format',
                ...(reference ? [multipart ? 'image' : 'images'] : []),
                ...(mask ? ['mask'] : []),
              ].sort(),
            )
          }
          expect(f.submitted).toHaveLength(3)
        } finally {
          await f.coordinator.dispose()
        }
      },
    )
    it('smart requests with no explicit target never invent a square constraint', async () => {
      const f = await fixture('third-party-compatible')
      try {
        await f.create({ size: '1920x1920', parameterSelection: { aspectRatio: 'smart', resolutionTier: '2k' } })
        expect(f.submitted[0]?.body.prompt).toContain('Requested resolution tier: 2K.')
        expect(f.submitted[0]?.body.prompt).toContain('Image quality: auto')
        expect(f.submitted[0]?.body.prompt).not.toContain('Aspect ratio constraint:')
        expect(f.submitted[0]?.body.prompt).not.toContain('Target canvas dimensions:')
        expect(f.submitted.map((row) => row.body.size)).toEqual(['1920x1920'])
      } finally {
        await f.coordinator.dispose()
      }
    })

    it.each(['openai-compatible', 'third-party-compatible'] as const)(
      '%s preserved masked canvas ignores the unrelated selected landscape size',
      async (identity) => {
        const f = await fixture(identity)
        try {
          const source = await f.staging.stageBytes({ name: 'source.png', mimeType: 'image/png', bytes: f.bytes })
          const mask = await f.staging.stageBytes({
            name: 'mask.png',
            mimeType: 'image/png',
            bytes: await sharp({
              create: { width: 768, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
            })
              .png()
              .toBuffer(),
          })
          await f.create({
            size: '2048x1536',
            referenceImages: [{ source: 'staged_file', referenceId: source.referenceId }],
            mask: { source: 'staged_file', referenceId: mask.referenceId },
          })
          expect(f.submitted[0]?.body.size).toBe('768x1024')
          if (identity === 'openai-compatible') expect(f.submitted[0]?.body.prompt).toBe(originalPrompt)
          else expect(String(f.submitted[0]?.body.prompt).split('3:4')).toHaveLength(2)
          expect(String(f.submitted[0]?.body.prompt)).not.toContain('4:3')
        } finally {
          await f.coordinator.dispose()
        }
      },
    )

    it('copy and retry from reopened durable originals recompile only the current ratio', async () => {
      const f = await fixture('third-party-compatible')
      try {
        const initial = await f.create({
          quality: 'high',
          parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
        })
        const restored = cloneImageTask(JSON.parse(JSON.stringify(initial)))
        const original = toPublicImageTaskRequest(restored)
        await f.create(original)
        await f.create({
          ...original,
          size: '2880x2160',
          quality: 'low',
          parameterSelection: { aspectRatio: '4:3', resolutionTier: '4k' },
        })
        expect(f.submitted).toHaveLength(3)
        expect(f.submitted[0]?.body.prompt).toBe(f.submitted[1]?.body.prompt)
        expect(String(f.submitted[2]?.body.prompt).split('4:3')).toHaveLength(2)
        expect(String(f.submitted[2]?.body.prompt)).not.toContain('3:4')
        expect(f.submitted[2]?.body.prompt).toContain('Requested resolution tier: 4K.')
        expect(f.submitted[2]?.body.prompt).toContain('Target canvas dimensions: 2880x2160 pixels.')
        expect(f.submitted[2]?.body.prompt).toContain('Image quality: low.')
        expect(f.submitted[2]?.body.prompt).not.toContain('Image quality: high.')
        expect(f.submitted[2]?.body.prompt).not.toContain('Requested resolution tier: 2K.')
        expect(original.prompt).toBe(originalPrompt)
      } finally {
        await f.coordinator.dispose()
      }
    })

    it('prepared tasks retain their own identity and ratio after provider switching', async () => {
      const f = await fixture('third-party-compatible')
      try {
        const base: CreateImageTaskRequest = {
          providerProfileId: 'profile-1',
          modelConfigId: 'model-1',
          prompt: originalPrompt,
          size: '1536x2048',
          quality: 'auto',
          count: 1,
          outputFormat: 'png',
          parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
          origin: { kind: 'chat', workspaceItemId: 'chat-1' },
        }
        const third = await f.service.prepare(base, { taskId: 'prepared-third', resolvedReferences: [] })
        f.switchIdentity('openai-compatible')
        const official = await f.service.prepare(
          { ...base, size: '2048x1536', parameterSelection: { aspectRatio: '4:3', resolutionTier: '2k' } },
          { taskId: 'prepared-official', resolvedReferences: [] },
        )
        await Promise.all([f.service.execute(third), f.service.execute(official)])
        expect(f.submitted.find((row) => row.body.size === '2048x1536')?.body.prompt).toBe(originalPrompt)
        expect(String(f.submitted.find((row) => row.body.size === '1536x2048')?.body.prompt).split('3:4')).toHaveLength(
          2,
        )
        f.switchIdentity('third-party-compatible')
        await f.service.execute(official)
        expect(f.submitted.at(-1)?.body.prompt).toBe(originalPrompt)
      } finally {
        await f.coordinator.dispose()
      }
    })

    it('low-pixel correct-ratio and decodable wrong-ratio output stay durable without network retries', async () => {
      const f = await fixture('third-party-compatible')
      try {
        for (const [width, height] of [
          [768, 1024],
          [1312, 1199],
        ] as const) {
          f.setOutput(
            await sharp({ create: { width, height, channels: 3, background: '#18a999' } })
              .png()
              .toBuffer(),
          )
          const task = await f.create({ parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' } })
          expect(task.result?.warnings).toContainEqual(expect.objectContaining({ code: 'image_output_size_mismatch' }))
          expect((await f.dataStore.read()).imageArtifacts.find((row) => row.taskId === task.id)).toMatchObject({
            width,
            height,
          })
        }
        expect(f.submitted).toHaveLength(2)
      } finally {
        await f.coordinator.dispose()
      }
    })
    it('an actual in-flight third-party response remains one submission across an official switch', async () => {
      const f = await fixture('third-party-compatible')
      let release = () => {}
      f.holdResponses(
        new Promise<void>((resolve) => {
          release = resolve
        }),
      )
      try {
        const inFlight = f.create({ parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' } })
        await vi.waitFor(() => expect(f.submitted).toHaveLength(1))
        expect((await f.dataStore.read()).imageTasks[0]?.status).toBe('running')
        f.switchIdentity('openai-compatible')
        release()
        const completed = await inFlight
        expect(completed.status).toBe('succeeded')
        expect(String(f.submitted[0]?.body.prompt).split('3:4')).toHaveLength(2)
        expect(f.submitted).toHaveLength(1)
        f.holdResponses(undefined)
        await f.create({ size: '2048x1536', parameterSelection: { aspectRatio: '4:3', resolutionTier: '2k' } })
        expect(f.submitted[1]?.body.prompt).toBe(originalPrompt)
        expect(f.submitted).toHaveLength(2)
      } finally {
        release()
        await f.coordinator.dispose()
      }
    })

    it.each([
      { kind: 'chat', behavior: 'preserves frozen ratios offline without resubmitting legacy tasks' },
      { kind: 'workflow', behavior: 'compiles each frozen ratio once without replaying completed tasks' },
    ] as const)(
      'reopens $kind queued tasks and $behavior',
      async ({ kind }) => {
        const f = await fixture('third-party-compatible')
        const queued: ReturnType<typeof cloneImageTask>[] = []
        const origin: CreateImageTaskRequest['origin'] =
          kind === 'chat'
            ? { kind: 'chat', workspaceItemId: 'recovery-chat' }
            : { kind: 'workflow', workflowId: 'recovery-workflow', nodeId: 'image-node', runId: 'frozen-run' }
        for (const [aspectRatio, size] of cases.slice(0, 2)) {
          const prepared = await f.service.prepare(
            {
              providerProfileId: 'profile-1',
              modelConfigId: 'model-1',
              prompt: originalPrompt,
              size,
              parameterSelection: { aspectRatio, resolutionTier: '2k' },
              quality: 'auto',
              count: 1,
              outputFormat: 'png',
              origin,
            },
            { taskId: `queued-${aspectRatio.replace(':', '-')}`, resolvedReferences: [] },
          )
          queued.push(cloneImageTask(prepared.task))
        }
        await f.dataStore.transact((data) => ({ ...data, imageTasks: queued }))
        await f.coordinator.dispose()
        const reopened = new VideoToolDataStore(join(f.directory, 'data.json'))
        const recovery = new ImageTaskCoordinator({
          dataStore: reopened,
          providerService: f.service,
          stagingService: f.staging,
          artifactStore: new ImageArtifactStore({ directory: join(f.directory, 'artifacts') }),
          eventBus: new ImageTaskEventBus(),
        })
        try {
          expect(f.submitted).toHaveLength(0)
          await recovery.recover()
          if (kind === 'chat') {
            // Chat history is read-only. Repeated recovery must not turn it into paid work.
            await recovery.recover()
            const restored = await reopened.read()
            expect(restored.imageTasks).toEqual(queued)
            expect(restored.imageArtifacts).toHaveLength(0)
            expect(f.submitted).toHaveLength(0)
            return
          }
          await vi.waitFor(
            async () =>
              expect((await reopened.read()).imageTasks.map((task) => task.status)).toEqual(['succeeded', 'succeeded']),
            { timeout: 10000 },
          )
          expect(f.submitted).toHaveLength(2)
          for (const [aspectRatio, size] of cases.slice(0, 2)) {
            const sent = f.submitted.find((row) => row.body.size === size)
            expect(String(sent?.body.prompt).split(aspectRatio)).toHaveLength(2)
            expect(String(sent?.body.prompt)).not.toContain(aspectRatio === '3:4' ? '4:3' : '3:4')
          }
          const restored = await reopened.read()
          expect(restored.imageTasks.map((task) => task.request.prompt)).toEqual([originalPrompt, originalPrompt])
          for (const task of restored.imageTasks) {
            expect(task.request.upstreamModelSnapshot).toBe(model)
            expect(task.request.runtimeBinding?.upstreamModel).toBe(model)
            expect(task.request.origin).toEqual(origin)
          }
          expect(restored.imageArtifacts).toHaveLength(2)
          expect(restored.imageArtifacts.every((artifact) => artifact.width === 768 && artifact.height === 1024)).toBe(
            true,
          )
          await recovery.recover()
          expect(f.submitted).toHaveLength(2)
        } finally {
          await recovery.dispose()
        }
      },
    )
  },
)
