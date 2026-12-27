import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDefaultProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import sharp from 'sharp'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { CredentialStore } from '../credentials/credentialStore'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { ImageGenerationRuntime } from '../features/generation/image/ImageGenerationRuntime'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { ImageArtifactStore } from '../images/imageArtifactStore'
import { ImageReferenceStagingService } from '../images/imageReferenceStagingService'
import { ImageTaskCoordinator } from '../images/imageTaskCoordinator'
import { ImageTaskEventBus } from '../images/imageTaskEventBus'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../media/installations/ProviderInstallationService'
import {
  MediaConfigurationV5Service,
  type ProviderConfigurationV5Catalog,
  type ProviderConfigurationV5CatalogStore,
} from '../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../media/registry/ProviderCapabilityRegistry'
import { VideoToolDataStore } from '../videoToolDataStore'
import { createMainCoreImageProviderService } from './MainCoreImageProviderService'
import { activateImageProviderRuntimes } from './MainCoreImageRuntimeComposition'
import { createMainCoreModelDiscoveryReadinessResolver } from './MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from './MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from './MainProviderModelDiscoveryComposition'

const root = fileURLToPath(new URL('../../../../../tmp/', import.meta.url))
const contracts = [
  ['third-party-compatible', 'gpt-image-2', 'https://gateway.example.test', '/v1/images/generations', 'preset.openai-compatible.gpt-image-2.v1', '1536x2048'],
  [
    'openai-compatible',
    'gpt-image-2',
    'https://api.openai.com/v1',
    '/v1/images/generations',
    'preset.openai-compatible.gpt-image-2.v1',
    '1024x1024',
  ],
  ['minimax', 'image-01', 'https://api.minimax.cn', '/v1/image_generation', 'preset.minimax.image-01.v1', '1024x1024'],
  [
    'volcengine',
    'doubao-seedream-5-0-pro-260628',
    'https://ark.cn-beijing.volces.com/api/v3',
    '/api/v3/images/generations',
    'preset.volcengine.ark-seedream-5.0-pro.260628.v1',
    '1024x1024',
  ],
  ...(['1536x2048', '2048x1536', '2160x2160'] as const).map(
    (size) =>
      [
        'openai-compatible',
        'gpt-image-2',
        'https://api.openai.com/v1',
        '/v1/images/generations',
        'preset.openai-compatible.gpt-image-2.v1',
        size,
      ] as const,
  ),
] as const

describe.each(['official', 'custom'] as const)(
  'production %s image configuration to durable Chat artifacts',
  (connectionKind) => {
    it.each(contracts.filter(row => row[0] !== 'third-party-compatible' || connectionKind === 'custom'))(
      '%s retains actual adapter output, model identity and default across disk reopen',
      async (definition, officialModel, officialUrl, operationPath, preset, size) => {
        const [width, height] = size.split('x').map(Number) as [number, number]
        const upstreamModel = connectionKind === 'custom' && definition !== 'volcengine' && definition !== 'third-party-compatible' ? 'Org/Image-Alias' : officialModel
        const baseUrl = connectionKind === 'custom' ? 'https://gateway.example.test' : officialUrl
        await mkdir(root, { recursive: true })
        const directory = await mkdtemp(join(root, 'provider-image-chain-'))
        const dataPath = join(directory, 'data.json')
        const dataStore = new VideoToolDataStore(dataPath)
        const credentialStore = new CredentialStore({
          filePath: join(directory, 'credentials.json'),
          safeStorage: {
            isEncryptionAvailable: () => true,
            encryptString: (value) => Buffer.from(`fixture:${value}`),
            decryptString: (value) => value.toString().replace(/^fixture:/u, ''),
          },
        })
        const catalogStore: ProviderConfigurationV5CatalogStore = {
          read: async () => (await dataStore.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
          transact: async (mutator) => {
            let next: ProviderConfigurationV5Catalog | undefined
            await dataStore.transact(async (data) => {
              next = await mutator(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5())
              return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> }
            })
            if (!next) throw new Error('transaction did not commit')
            return next
          },
        }
        const runtimes = createMainProviderGenerationAdapterRegistry()
        const input = createBuiltInProviderCapabilityRegistryInput()
        const registry = createProviderCapabilityRegistry({
          ...input,
          runtimeAdapterRegistry: runtimes,
          runtimeAdapterRegistrations: runtimes.list(),
        })
        // The synthetic alias is an independently reviewed test contract. A selected
        // protocol template alone must never grant an arbitrary alias image output.
        const modelSupports = createBuiltInModelSupportDescriptors(input.modelPresets).map(descriptor =>
          connectionKind === 'custom' && descriptor.id === `support.${preset}`
            ? { ...descriptor, upstreamModelIds: [...new Set([...descriptor.upstreamModelIds, upstreamModel])] }
            : descriptor)
        const configuration = new MediaConfigurationV5Service({
          catalogStore,
          credentialStore,
          registry,
          modelSupportDescriptors: modelSupports,
          modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(dataStore),
        })
        const image = await sharp({ create: { width, height, channels: 3, background: '#18a999' } })
          .png()
          .toBuffer()
        const submitted: { url: string; body: Record<string, unknown>; authorization: string | null }[] = []
        let failureMode: 'none' | '400' | '503' | 'invalid_binary' | '1312x1199' | '1370x1148' | '768x1024' = 'none'
        const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
          const address = String(url)
          if (init?.method === 'GET' || !init?.method) return Response.json({ data: [{ id: upstreamModel }] })
          submitted.push({
            url: address,
            body: JSON.parse(String(init.body)),
            authorization: new Headers(init.headers).get('Authorization'),
          })
          if (failureMode === '400' || failureMode === '503')
            return Response.json(
              { error: { message: 'private upstream prompt/key diagnostic' } },
              { status: Number(failureMode) },
            )
          const mismatched = failureMode.includes('x')
            ? await sharp({
                create: {
                  width: Number(failureMode.split('x')[0]),
                  height: Number(failureMode.split('x')[1]),
                  channels: 3,
                  background: '#18a999',
                },
              })
                .png()
                .toBuffer()
            : image
          const encoded =
            failureMode === 'invalid_binary'
              ? Buffer.from('not an image').toString('base64')
              : mismatched.toString('base64')
          return Response.json(
            definition === 'minimax'
              ? { base_resp: { status_code: 0 }, data: { image_base64: [encoded] } }
              : { data: [{ b64_json: encoded }] },
          )
        })
        const provider = createMainCoreImageProviderService({
          dataStore,
          credentialStore,
          resolveRuntimeBinding: (id) => configuration.resolveRuntimeBinding(id, 'image'),
          generationAdapterRegistry: runtimes,
          providerFetch: fetch,
        })
        // Main also validates the Canvas runtime when preparing a Chat-origin image.
        const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
        const getWorkflow = async (): Promise<never> => { throw new Error('Chat must not execute a workflow') }
        const host = new GenerationRuntimeHost({
          dataDirectory: directory, store, getWorkflow, getRuntimeCatalog: () => configuration.listRuntimeCatalog(),
        })
        onTestFinished(async () => {
          try { await host.dispose() } finally { await store.close() }
        })
        activateImageProviderRuntimes(runtimes, 'chat', provider)
        activateImageProviderRuntimes(runtimes, 'canvas', new ImageGenerationRuntime({ host, getWorkflow }))
        const discovery = createMainProviderModelDiscoveryService({
          getDataStore: () => dataStore,
          getMediaConfigurationV5Service: () => configuration,
          registry,
          modelSupportRegistry: new ModelSupportRegistry(modelSupports),
          createDefaultCatalog: createDefaultProviderConfigurationV5,
          providerFetch: fetch,
        })
        const facade = new ProviderInstallationService({
          mediaConfigurationV5Service: configuration,
          providerModelDiscoveryService: discovery,
        })
        const { registryFingerprint } = await facade.listProviderDefinitions()
        const installation = await facade.upsertProviderInstallation({
          registryFingerprint,
          providerDefinitionId: definition,
          connectionKind,
          displayName: `${definition} official`,
          url: baseUrl,
          apiKey: 'fixture-key',
        })
        expect(await facade.listManagedModels()).toHaveLength(0)
        let model: Awaited<ReturnType<ProviderInstallationService['addManagedModel']>> | undefined
        if (connectionKind === 'custom' && definition !== 'third-party-compatible') {
          model = await facade.addManagedModel({
            registryFingerprint,
            providerInstallationId: installation.id,
            upstreamModel,
            displayName: 'Manual image alias',
            templateId: `preset:support.${preset}`,
          })
        } else {
          const preview = await facade.previewProviderModels({ providerInstallationId: installation.id })
          expect(await facade.listManagedModels()).toHaveLength(0)
          const selected = preview.items.find((model) => model.upstreamModel === upstreamModel)
          if (!selected) throw new Error('official candidate absent')
          const added = await facade.addSelectedProviderModels({
            registryFingerprint,
            providerInstallationId: installation.id,
            previewToken: preview.previewToken,
            selectedModelIds: [selected.id],
          })
          model = added.models.find((row) => row.upstreamModel === upstreamModel)
        }
        if (!model) throw new Error('selected model absent')
        await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
        const coordinator = new ImageTaskCoordinator({
          dataStore,
          providerService: provider,
          stagingService: new ImageReferenceStagingService({ directory: join(directory, 'references') }),
          artifactStore: new ImageArtifactStore({ directory: join(directory, 'artifacts') }),
          eventBus: new ImageTaskEventBus(),
        })
        try {
          const task = await coordinator.create({
            providerProfileId: model.id,
            modelConfigId: model.id,
            prompt: 'A green square',
            size,
            quality: 'auto',
            outputFormat: 'png',
            count: 1,
            origin: { kind: 'chat', workspaceItemId: `chat-${definition}` },
          })
          await vi.waitFor(
            async () =>
              expect((await dataStore.read()).imageTasks.find((candidate) => candidate.id === task.id)?.status).toBe(
                'succeeded',
              ),
            { timeout: 10_000 },
          )
          expect(submitted).toHaveLength(1)
          expect(new URL(submitted[0]?.url ?? '').pathname).toBe(operationPath)
          expect(new URL(submitted[0]?.url ?? '').hostname).toBe(new URL(baseUrl).hostname)
          expect(submitted[0]?.body.model).toBe(upstreamModel)
          if (definition === 'third-party-compatible') {
            expect(String(submitted[0]?.body.prompt).split('3:4')).toHaveLength(2)
            expect(String(submitted[0]?.body.prompt)).toContain('A green square')
          } else if (definition === 'openai-compatible') expect(submitted[0]?.body.prompt).toBe('A green square')
          expect(submitted[0]?.authorization).toBe('Bearer fixture-key')
          if (definition === 'minimax') expect(submitted[0]?.body).toMatchObject({ width, height, n: 1 })
          else expect(submitted[0]?.body.size).toBe(size)
          const reopened = await new VideoToolDataStore(dataPath).read()
          expect(reopened.providerConfigurationV5?.defaults.defaultImageModelId).toBe(model.id)
          const restored = reopened.imageTasks.find((candidate) => candidate.id === task.id)
          expect(restored).toMatchObject({
            status: 'succeeded',
            request: { modelConfigId: model.id, origin: { kind: 'chat', workspaceItemId: `chat-${definition}` } },
          })
          const artifact = reopened.imageArtifacts.find((candidate) => candidate.taskId === task.id)
          expect(artifact).toMatchObject({ width, height, mimeType: 'image/png' })
          if (!artifact) throw new Error('durable artifact absent')
          expect(await readFile(artifact.filePath)).toEqual(image)
          expect(artifact.fileUrl).not.toContain('https:')
          expect(JSON.stringify(restored)).not.toContain('fixture-key')
          for (const mode of [
            '400',
            '503',
            'invalid_binary',
            ...(size === '1536x2048' ? (['1312x1199', '1370x1148', '768x1024'] as const) : []),
          ] as const) {
            failureMode = mode
            const previousRequests = submitted.length
            const failed = await coordinator.create({
              providerProfileId: model.id,
              modelConfigId: model.id,
              prompt: 'Failed output must not become an artifact',
              size,
              quality: 'auto',
              outputFormat: 'png',
              count: 1,
              origin: { kind: 'chat', workspaceItemId: `chat-failure-${mode}` },
            })
            await vi.waitFor(
              async () => {
                const current = (await dataStore.read()).imageTasks.find((candidate) => candidate.id === failed.id)
                expect(mode.includes('x') ? ['succeeded'] : ['failed', 'submission_unknown']).toContain(current?.status)
              },
              { timeout: 10_000 },
            )
            const afterFailure = await new VideoToolDataStore(dataPath).read()
            expect(afterFailure.imageArtifacts.some((candidate) => candidate.taskId === failed.id)).toBe(
              mode.includes('x'),
            )
            expect(submitted).toHaveLength(previousRequests + 1)
            const persistedEvidence = afterFailure.imageTasks.find(
              (candidate) => candidate.id === failed.id,
            )?.parameterEvidence
            if (definition === 'openai-compatible') {
              expect(persistedEvidence?.sent).toMatchObject({ size, quality: 'auto', outputFormat: 'png', n: 1 })
              expect(persistedEvidence?.response?.httpStatus).toBe(
                mode === '400' || mode === '503' ? Number(mode) : 200,
              )
              expect(JSON.stringify(persistedEvidence)).not.toMatch(/fixture-key|private upstream|https:|filePath/u)
            }
            if (mode.includes('x')) {
              const restoredFailure = afterFailure.imageTasks.find((candidate) => candidate.id === failed.id)
              expect(restoredFailure).toMatchObject({
                status: 'succeeded',
                result: {
                  warnings: [
                    expect.objectContaining({
                      code: 'image_output_size_mismatch',
                      outputSize: {
                        expectedWidth: width,
                        expectedHeight: height,
                        actualWidth: Number(mode.split('x')[0]),
                        actualHeight: Number(mode.split('x')[1]),
                      },
                    }),
                  ],
                },
              })
            }
            expect(
              JSON.stringify(afterFailure.imageTasks.find((candidate) => candidate.id === failed.id)),
            ).not.toContain('private upstream')
          }
        } finally {
          await coordinator.dispose()
        }
      },
      20_000,
    )
  },
)
