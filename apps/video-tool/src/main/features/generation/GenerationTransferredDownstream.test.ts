import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  createAcceptedGenerationRun,
  createGenerationArtifact,
  type GenerationExecutor,
  immutableJsonSnapshot,
} from '@hoodmagic/generation-core'
import type { CreateImageTaskRequest, ImageArtifact, ImageTask, MediaImageModelConfig } from '@hoodmagic/image-core'
import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { managedContentPreviewUrl } from '../../../shared/workbench/managedContentLocator'
import { resolveProviderChainTestTransport } from '../../bootstrap/ProviderChainTestTransport'
import { ImageArtifactStore } from '../../images/imageArtifactStore'
import { defaultImageProviderGateway, ImageProviderService } from '../../images/imageProviderService'
import { ImageReferenceStagingService } from '../../images/imageReferenceStagingService'
import { ImageTaskCoordinator } from '../../images/imageTaskCoordinator'
import { ImageTaskEventBus } from '../../images/imageTaskEventBus'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { createAudioReferenceResolver } from './audio/AudioReferenceResolver'
import { CanvasGenerationApplicationService } from './canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from './canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from './canvas/CanvasGenerationPreflightService'
import { CanvasImageInvocationBindingResolver } from './canvas/CanvasImageInvocationBindingResolver'
import { resolveGenerationCatalogCapability } from './GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from './GenerationRuntimeHost'
import { ImageGenerationInputCompiler } from './image/ImageGenerationInputCompiler'
import { ImageGenerationRequestPreparer } from './image/ImageGenerationRequestPreparer'
import { imageCapabilityFingerprint } from './image/ImageGenerationRequestPreparerSnapshot'
import { createImageGenerationComposition } from './image/imageGenerationComposition'
import { ManagedImageInputStore } from './image/ManagedImageInputStore'
import { createControlledGenerationArtifactPathResolver } from './sqlite/ControlledGenerationArtifactPathResolver'
import { SqliteGenerationRepository } from './sqlite/SqliteGenerationRepository'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
})
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const now = '2026-10-04T08:00:00.000Z'
const imageConfiguration = {
  providerProfileId: 'synthetic-profile',
  modelConfigId: 'synthetic-image-model',
  size: '1024x1024',
  quality: 'auto' as const,
  outputFormat: 'png' as const,
  count: 1,
}
const capabilities = { text_to_image: true, image_to_image: true, edit: true, variation: false }
const capabilitySchemaId = 'capability.openai.images.v1'
const capabilityValues = {
  textToImage: true,
  referenceImage: true,
  maskedEdit: true,
  supportedSizes: ['1024x1024'],
}
const imageRuntimeBinding = {
  providerProfileId: imageConfiguration.providerProfileId,
  modelConfigId: imageConfiguration.modelConfigId,
  providerConnectionId: 'synthetic-connection',
  adapterId: 'openai.images' as const,
  contractVersion: 1 as const,
  upstreamModel: 'synthetic-model',
  capabilityFingerprint: imageCapabilityFingerprint(capabilitySchemaId, capabilityValues),
  capabilities,
}
const imageNode = (id: string): WorkflowImageGenerationNode => ({
  id,
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: { label: id, prompt: 'Use the exact historical original', ...imageConfiguration },
})
const wav = () => {
  const bytes = Buffer.alloc(44 + 16_000)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8_000, 24)
  bytes.writeUInt32LE(16_000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(16_000, 40)
  return bytes
}

async function fixture(withImageCatalog = false) {
  const temporary = resolve(process.cwd(), '../../tmp')
  await mkdir(temporary, { recursive: true })
  const root = await mkdtemp(join(temporary, 'transferred-downstream-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  cleanup.push(() => store.close())
  const managed = new ManagedContentStore(root, store)
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('downstream-canvas', now),
    nodes: [
      imageNode('source-image'),
      imageNode('target-image'),
      {
        id: 'source-audio',
        type: 'audio_generation',
        position: { x: 0, y: 300 },
        data: { label: 'Source audio', prompt: '', providerId: '', model: '' },
      },
      {
        id: 'target-audio',
        type: 'audio_generation',
        position: { x: 300, y: 300 },
        data: {
          label: 'Target audio',
          prompt: 'Use the exact historical original',
          providerId: 'synthetic-profile',
          modelConfigId: 'synthetic-audio-model',
          model: 'seed-audio-1.0',
        },
      },
    ],
    edges: [],
  }
  const hostOptions: ConstructorParameters<typeof GenerationRuntimeHost>[0] = {
    dataDirectory: root,
    store,
    getWorkflow: async () => workflow,
    now: () => now,
    reconcileDelayMs: 0,
    delay: async () => {},
    ...(withImageCatalog
      ? {
          getRuntimeCatalog: async () => ({
            version: 5 as const,
            providerProfiles: [
              {
                id: imageConfiguration.providerProfileId,
                providerDefinitionId: 'openai-compatible',
                name: 'Local synthetic profile',
                enabled: true,
              },
            ],
            providerConnections: [
              {
                id: imageRuntimeBinding.providerConnectionId,
                providerProfileId: imageConfiguration.providerProfileId,
                slotId: 'generation',
                enabled: true,
                endpoint: { status: 'configured' as const },
                credential: { fields: [], complete: true, usable: true },
                configurationStatus: { state: 'complete' as const },
              },
            ],
            mediaModelConfigs: [
              {
                id: imageConfiguration.modelConfigId,
                providerConnectionId: imageRuntimeBinding.providerConnectionId,
                mediaKind: 'image' as const,
                adapterId: imageRuntimeBinding.adapterId,
                contractVersion: 1,
                upstreamModel: imageRuntimeBinding.upstreamModel,
                label: 'Synthetic image',
                enabled: true,
                capabilitySchemaId,
                capabilityValues,
                buildStatus: { state: 'supported' as const },
                configurationStatus: { state: 'complete' as const },
                connectionTestSupport: { mode: 'unsupported' as const, reasonCode: 'not_required' },
                runtimeReadiness: { state: 'ready' as const },
                surfaceAvailability: { chat: { state: 'ready' as const }, canvas: { state: 'ready' as const } },
              },
            ],
            retiredModelBindings: [],
            defaults: {},
          }),
        }
      : {}),
  }
  const host = new GenerationRuntimeHost(hostOptions)
  cleanup.push(async () => {
    await host.dispose()
  })
  const bytes = {
    image: await sharp({ create: { width: 16, height: 12, channels: 3, background: 'red' } })
      .png()
      .toBuffer(),
    audio: wav(),
  }
  const originals = {} as Record<'image' | 'audio', Awaited<ReturnType<ManagedContentStore['importFile']>>['content']>
  const versions = {} as Record<
    'image' | 'audio',
    Awaited<ReturnType<GenerationRuntimeHost['registerTransferredResult']>>
  >
  for (const kind of ['image', 'audio'] as const) {
    const path = join(root, `source.${kind === 'image' ? 'png' : 'wav'}`)
    await writeFile(path, bytes[kind])
    const { content } = await managed.importFile(path, { ownerOperationId: `transfer-${kind}` })
    originals[kind] = content
    await store.workbench({
      type: 'retainContentRoot',
      input: { ownerKind: 'project', ownerId: workflow.projectId, referenceId: `V1:${kind}`, contentId: content.id },
    })
    versions[kind] = await host.registerTransferredResult({
      commandId: `transfer-${kind}`,
      workflowId: workflow.id,
      nodeId: `source-${kind}`,
      mediaKind: kind,
      inputSnapshot: { prompt: 'Frozen Chat recipe' },
      configurationSnapshot: {},
      sourceCreatedAt: '2026-10-03T08:00:00.000Z',
      sourceIdentity: { kind: 'chat_result', workspaceItemId: 'removed-chat' },
      artifact: {
        role: kind,
        locator: { kind: 'controlled_local', url: managedContentPreviewUrl(content.id) },
        contentIdentity: `sha256:${content.sha256}`,
        metadata: {
          contentId: content.id,
          sha256: content.sha256,
          mimeType: content.mimeType,
          sizeBytes: content.sizeBytes,
        },
      },
    })
    await rm(path)
  }
  const forbidden = vi.fn(async (): Promise<never> => {
    throw new Error('No legacy artifact, URL download or asset fallback for a transferred output')
  })
  const references = (kind: 'image' | 'audio', origin = 'transferred_generation') => [
    {
      sourceNodeId: `source-${kind}`,
      sourcePortId: kind,
      targetPortId: kind === 'image' ? 'referenceImages' : 'referenceAudios',
      source: { kind: 'generation_artifact', runId: versions[kind].runId, artifactId: versions[kind].artifactId },
      origin,
      mediaKind: kind,
      contentIdentity: `sha256:${originals[kind].sha256}`,
      contentHash: originals[kind].sha256,
      role: `reference_${kind}`,
      order: 0,
    },
  ]
  const resolveAudio = (overrides: Partial<Parameters<typeof createAudioReferenceResolver>[0]> = {}) =>
    createAudioReferenceResolver({
      audioArtifactStore: { get: forbidden },
      resolveLocalAsset: forbidden,
      resolveImageArtifact: forbidden,
      resolveGenerationArtifact: (input) => host.getArtifact(input.workflowId, input.runId, input.artifactId),
      resolveWorkbenchContent: async (id) => {
        const original = await managed.resolve(id)
        return {
          mediaKind: original.content.contentKind as 'image' | 'audio',
          filePath: original.filePath,
          contentHash: original.content.sha256,
          mimeType: original.content.mimeType,
          sizeBytes: original.content.sizeBytes,
        }
      },
      ...overrides,
    })
  return {
    root,
    store,
    managed,
    workflow,
    host,
    hostOptions,
    bytes,
    originals,
    versions,
    forbidden,
    references,
    resolveAudio,
  }
}

describe('transferred V1 downstream uses exact managed originals', () => {
  it('keeps an edge pinned to transferred V1 while its standard source is active V2 through native image execution, selection changes and SQLite/host reopen', async () => {
    const f = await fixture(true)
    const repository = resolve(process.cwd(), '../..')
    const evidenceDirectory = process.env.HOODMAGIC_PINNED_DOWNSTREAM_EVIDENCE_DIR
    if (evidenceDirectory) {
      const bounded = relative(join(repository, 'output/chat-canvas-transfer'), resolve(evidenceDirectory))
      expect(bounded.startsWith('pinned-downstream-combination-')).toBe(true)
      expect(isAbsolute(bounded) || bounded.startsWith(`..${sep}`)).toBe(false)
      await mkdir(evidenceDirectory, { recursive: true })
    }
    const transportLog = evidenceDirectory
      ? join(evidenceDirectory, 'native-provider-requests.jsonl')
      : join(await mkdtemp(join(repository, 'output', 'pinned-downstream-combination-')), 'requests.jsonl')
    if (!evidenceDirectory) cleanup.push(() => rm(resolve(transportLog, '..'), { recursive: true, force: true }))
    const evidence: Record<string, unknown> = {
      status: 'Unrun',
      kind: 'actual-Main-runtime-SQLite-managed-originals-with-synthetic-native-provider',
      actualElectron: 'Unrun',
      realSupplierCalls: 'Unrun',
      sourceEntrypoint: 'CanvasGenerationApplicationService.start (identity-only production Canvas boundary)',
      downstreamEntrypoint:
        'actual image composition/runtime with Main-compiled inputs and Canvas preflight comparison',
      preflights: [],
      phases: [],
    }
    const saveEvidence = async () => {
      if (evidenceDirectory)
        await writeFile(join(evidenceDirectory, 'combination.json'), JSON.stringify(evidence, null, 2))
    }
    const generatedBytes = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: 'blue' } })
      .png()
      .toBuffer()
    const downstreamBytes = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: 'green' } })
      .png()
      .toBuffer()
    expect(hash(generatedBytes)).not.toBe(f.originals.image.sha256)
    expect(hash(downstreamBytes)).not.toBe(hash(generatedBytes))
    expect(hash(downstreamBytes)).not.toBe(f.originals.image.sha256)
    const fixturePath = join(f.root, 'native-provider-fixture.json')
    const providerHost = 'pinned-downstream-image.invalid'
    await writeFile(
      fixturePath,
      JSON.stringify({
        logPath: transportLog,
        captureNativeRequests: true,
        routes: [
          {
            host: providerHost,
            method: 'POST',
            path: '/v1/images/generations',
            model: imageRuntimeBinding.upstreamModel,
            requestIndex: 1,
            json: { data: [{ b64_json: generatedBytes.toString('base64') }] },
          },
          ...[1, 2, 3].map((requestIndex) => ({
            host: providerHost,
            method: 'POST',
            path: '/v1/images/edits',
            model: imageRuntimeBinding.upstreamModel,
            requestIndex,
            json: { data: [{ b64_json: downstreamBytes.toString('base64') }] },
          })),
        ],
      }),
    )
    const transport = resolveProviderChainTestTransport(
      ['--provider-chain-test', `--user-data-dir=${f.root}`],
      { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath },
      repository,
    )
    if (!transport) throw new Error('An in-memory native provider fixture is required.')
    const externalFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('No external network is permitted in this integration test.')
    })
    cleanup.push(async () => {
      externalFetch.mockRestore()
    })
    const nativeRequests: Array<{ path: string; images: Array<{ field: string; sha256: string; sizeBytes: number }> }> =
      []
    const providerFetch: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString())
      expect(url.host).toBe(providerHost)
      const images: Array<{ field: string; sha256: string; sizeBytes: number }> = []
      if (init?.body instanceof FormData) {
        for (const [field, file] of init.body.entries()) {
          if (typeof file === 'string') continue
          const bytes = Buffer.from(await file.arrayBuffer())
          expect(field).toMatch(/^image(?:\[\])?$/u)
          expect(bytes).toEqual(f.bytes.image)
          expect(bytes).not.toEqual(generatedBytes)
          images.push({ field, sha256: hash(bytes), sizeBytes: bytes.length })
        }
      }
      nativeRequests.push({ path: url.pathname, images })
      return transport.fetchImpl(input, init)
    }
    const model: MediaImageModelConfig = {
      id: imageConfiguration.modelConfigId,
      providerId: imageConfiguration.providerProfileId,
      mediaKind: 'image',
      protocol: 'openai-images',
      label: 'Isolated pinned image model',
      upstreamModel: imageRuntimeBinding.upstreamModel,
      enabled: true,
      capabilities: capabilityValues,
      supportedSizes: ['1024x1024'],
      supportedQualities: ['auto'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
      maxReferenceImages: 4,
    }
    const dataStore = new VideoToolDataStore(join(f.root, 'image-tasks.json'))
    const staging = new ImageReferenceStagingService({
      directory: join(f.root, 'staging'),
      now: () => Date.parse(now),
      readTasks: async () => (await dataStore.read()).imageTasks,
    })
    const staged = vi.fn(async (input: { bytes: Uint8Array; name: string; mimeType: string }) => {
      expect(Buffer.from(input.bytes)).toEqual(f.bytes.image)
      return staging.stageBytes(input)
    })
    const providerService = new ImageProviderService({
      readData: () => dataStore.read(),
      resolveMediaModel: async (modelConfigId) => {
        expect(modelConfigId).toBe(model.id)
        return {
          model,
          adapterId: imageRuntimeBinding.adapterId,
          provider: {
            id: imageConfiguration.providerProfileId,
            name: 'Isolated pinned provider',
            enabled: true,
            baseUrl: `https://${providerHost}/v1`,
            credentialId: 'synthetic-pinned-credential',
            modelConfigs: [model],
          },
        }
      },
      credentialStore: {
        get: async (credentialId) => {
          expect(credentialId).toBe('synthetic-pinned-credential')
          return 'provider-chain-synthetic-pinned-downstream'
        },
      },
      gateway: defaultImageProviderGateway,
      providerFetch,
    })
    const artifactDirectory = join(f.root, 'image-artifacts')
    const artifactStore = new ImageArtifactStore({ directory: artifactDirectory })
    const createCoordinator = () =>
      new ImageTaskCoordinator({
        dataStore,
        stagingService: staging,
        providerService,
        artifactStore,
        eventBus: new ImageTaskEventBus(),
      })
    let coordinator = createCoordinator()
    cleanup.push(() => coordinator.dispose())
    let currentWorkflow = f.workflow
    let currentHost = f.host
    const createComposition = () =>
      createImageGenerationComposition({
        dataDirectory: f.root,
        getHost: () => currentHost,
        getWorkflow: async () => currentWorkflow,
        legacyRuns: { getRun: f.forbidden },
        resolveAsset: f.forbidden,
        resolveActiveText: async () => undefined,
        runtimeV2Enabled: true,
        resolveRuntimeBinding: async () => imageRuntimeBinding,
        getRegistration: () => ({
          coordinator,
          dataStore,
          readArtifact: async (artifact) => {
            expect(artifact.filePath.startsWith(`${artifactDirectory}${sep}`)).toBe(true)
            return readFile(artifact.filePath)
          },
          staging: { stageArtifact: f.forbidden, stageBytes: staged, release: (ids) => staging.release(ids) },
        }),
        getReferenceResolverOptions: (): never => {
          throw new Error('No legacy reference resolver is allowed.')
        },
      })
    let composition = createComposition()
    composition.registerRuntime()
    const createCanvasApplication = () => {
      // Match registerCanvasNodeGenerationComposition: Main resolves durable
      // edge bindings and the V5 catalog, then creates the entire command. The
      // test supplies identity only, never an active-output-derived snapshot.
      const preflight = new CanvasGenerationPreflightService({
        getWorkflow: async () => currentWorkflow,
        bindings: new CanvasGenerationBindingResolver({ queries: currentHost.queries }),
        resolveCatalogCapability: async (node) => {
          const catalog = await f.hostOptions.getRuntimeCatalog?.()
          if (!catalog) throw new Error('Actual Main catalog projection is required.')
          const capability = resolveGenerationCatalogCapability(node, catalog)
          expect(capability?.imageSizing?.supportedSizes).toEqual(['1024x1024'])
          return capability
        },
      })
      return {
        preflight,
        application: new CanvasGenerationApplicationService({ preflight, generationHost: currentHost }),
      }
    }
    let canvas = createCanvasApplication()
    const startDownstream = async (nodeId: string, commandId: string) => {
      const node = currentWorkflow.nodes.find((candidate) => candidate.id === nodeId)
      if (node?.type !== 'image_generation') throw new Error('Persisted downstream image node is required.')
      const compiled = await new ImageGenerationInputCompiler({
        generation: currentHost.queries,
        legacyRuns: { getRun: f.forbidden },
        resolveAsset: f.forbidden,
        resolveActiveText: async () => undefined,
      }).compile(currentWorkflow, nodeId)
      // The real composition compiles again inside ImageGenerationRuntime.
      // Never fabricate a StartGenerationCommand or copy global active output.
      return composition.getRuntime().start({
        commandId,
        nodeId,
        workflowId: currentWorkflow.id,
        expectedNodeRevision: currentWorkflow.revision,
        prompt: compiled.prompt,
        mode: compiled.mode,
        providerProfileId: node.data.providerProfileId,
        modelConfigId: node.data.modelConfigId,
        size: node.data.size,
        quality: node.data.quality,
        outputFormat: node.data.outputFormat,
        count: node.data.count,
      })
    }
    const v1 = f.versions.image
    const persistedV1Run = await currentHost.queries.requireRun(v1.runId)
    const persistedV1Artifact = await currentHost.getArtifact(currentWorkflow.id, v1.runId, v1.artifactId)
    const expectedInput = {
      kind: 'generation_artifact',
      origin: 'transferred_generation',
      runId: v1.runId,
      artifactId: v1.artifactId,
      contentHash: f.originals.image.sha256,
      contentIdentity: `sha256:${f.originals.image.sha256}`,
    }
    let phase = 'source-independent-V2'
    try {
      expect(await currentHost.queries.getSelection(currentWorkflow.id, 'source-image')).toMatchObject({
        runId: v1.runId,
        artifactId: v1.artifactId,
      })
      const sourceV2 = await canvas.application.start({
        commandId: 'pinned-combination-source-V2',
        workflowId: currentWorkflow.id,
        nodeId: 'source-image',
        expectedWorkflowRevision: currentWorkflow.revision,
      })
      await currentHost.waitForIdle()
      expect(await currentHost.queries.requireRun(sourceV2.id)).toMatchObject({
        status: 'succeeded',
        purpose: 'generation',
      })
      const [v2Artifact] = await currentHost.queries.getArtifacts(sourceV2.id)
      if (!v2Artifact) throw new Error('Real native source generation did not materialize V2.')
      expect(v2Artifact.contentIdentity).toBe(`sha256:${hash(generatedBytes)}`)
      expect(
        await composition.resolveNativeContent(hash(generatedBytes)).then((row) => readFile(row.filePath)),
      ).toEqual(generatedBytes)
      const requireSourceActiveV2 = async () => {
        expect(await currentHost.queries.getSelection(currentWorkflow.id, 'source-image')).toMatchObject({
          runId: sourceV2.id,
          artifactId: v2Artifact.id,
          availability: 'available',
        })
      }
      await requireSourceActiveV2()
      currentWorkflow.edges.push({
        id: 'explicit-pinned-V1-input',
        sourceNodeId: 'source-image',
        sourceHandle: 'image',
        targetNodeId: 'target-image',
        targetHandle: 'referenceImages',
        order: 0,
        binding: {
          mode: 'pinned',
          sourceNodeId: 'source-image',
          runId: v1.runId,
          artifactId: v1.artifactId,
          contentIdentity: expectedInput.contentIdentity,
        },
      })
      currentWorkflow.revision += 1
      const persistedWorkflow = join(f.root, 'pinned-workflow.json')
      await writeFile(persistedWorkflow, JSON.stringify(currentWorkflow))
      evidence.sourceV2 = {
        run: await currentHost.queries.requireRun(sourceV2.id),
        artifact: v2Artifact,
        selection: await currentHost.queries.getSelection(currentWorkflow.id, 'source-image'),
      }
      evidence.pinnedInput = expectedInput
      if (evidenceDirectory) {
        await writeFile(join(evidenceDirectory, 'exact-transferred-V1.png'), f.bytes.image)
        await writeFile(join(evidenceDirectory, 'independent-source-V2.png'), generatedBytes)
      }
      const runDownstream = async (label: string) => {
        phase = label
        await requireSourceActiveV2()
        const preflight = await canvas.preflight.preflight({
          workflowId: currentWorkflow.id,
          nodeId: 'target-image',
          expectedWorkflowRevision: currentWorkflow.revision,
        })
        ;(evidence.preflights as unknown[]).push({
          label,
          ok: preflight.ok,
          diagnostics: preflight.diagnostics,
          snapshot: preflight.snapshot,
          sourceSelection: await currentHost.queries.getSelection(currentWorkflow.id, 'source-image'),
        })
        await saveEvidence()
        expect(preflight.ok, JSON.stringify(preflight.diagnostics)).toBe(true)
        expect(preflight.snapshot?.references).toEqual([
          expect.objectContaining({
            source: { kind: 'generation_artifact', runId: v1.runId, artifactId: v1.artifactId },
            origin: 'transferred_generation',
            contentHash: f.originals.image.sha256,
            contentIdentity: expectedInput.contentIdentity,
          }),
        ])
        const accepted = await startDownstream('target-image', `pinned-combination-${label}`)
        expect(accepted.inputSnapshot.mode).toMatchObject({ type: 'image_to_image', input: expectedInput })
        expect(accepted.graphSnapshot?.references).toEqual([
          expect.objectContaining({
            source: { kind: 'generation_artifact', runId: v1.runId, artifactId: v1.artifactId },
            contentIdentity: expectedInput.contentIdentity,
          }),
        ])
        await currentHost.waitForIdle()
        const run = await currentHost.queries.requireRun(accepted.id)
        expect(run).toMatchObject({ status: 'succeeded', purpose: 'generation' })
        expect(nativeRequests.at(-1)).toEqual({
          path: '/v1/images/edits',
          images: [expect.objectContaining({ sha256: f.originals.image.sha256, sizeBytes: f.bytes.image.length })],
        })
        await requireSourceActiveV2()
        ;(evidence.phases as unknown[]).push({
          status: 'Passed',
          label,
          runId: run.id,
          sourceActiveRunId: sourceV2.id,
          sourceActiveArtifactId: v2Artifact.id,
          input: expectedInput,
          native: nativeRequests.at(-1),
        })
        await saveEvidence()
      }
      await runDownstream('active-V2-edge-pinned-V1')
      const selection = await currentHost.queries.getSelection(currentWorkflow.id, 'source-image')
      if (!selection) throw new Error('Source selection disappeared.')
      const switchedV1 = await composition.getRuntime().pinArtifact({
        commandId: 'source-selection-switch-V1',
        workflowId: currentWorkflow.id,
        nodeId: 'source-image',
        runId: v1.runId,
        artifactId: v1.artifactId,
        expectedSelectionRevision: selection.revision,
      })
      await composition.getRuntime().pinArtifact({
        commandId: 'source-selection-switch-back-V2',
        workflowId: currentWorkflow.id,
        nodeId: 'source-image',
        runId: sourceV2.id,
        artifactId: v2Artifact.id,
        expectedSelectionRevision: switchedV1.revision,
      })
      // Both downstream calls occur with V2 active. Selecting V1 on the source
      // is not used as a substitute for the explicit downstream edge binding.
      await runDownstream('source-switched-back-to-V2-edge-still-V1')
      phase = 'real-SQLite-and-host-reopen'
      const beforeReopen = await currentHost.queries.getSelection(currentWorkflow.id, 'source-image')
      await currentHost.dispose()
      await coordinator.dispose()
      await f.store.close()
      const reopenedStore = new SqliteGenerationRepository(join(f.root, 'generation.sqlite'))
      cleanup.push(() => reopenedStore.close())
      currentWorkflow = JSON.parse(await readFile(persistedWorkflow, 'utf8')) as WorkflowDocument
      currentHost = new GenerationRuntimeHost({
        ...f.hostOptions,
        store: reopenedStore,
        getWorkflow: async () => currentWorkflow,
      })
      cleanup.push(async () => {
        await currentHost.dispose()
      })
      coordinator = createCoordinator()
      composition = createComposition()
      composition.registerRuntime()
      canvas = createCanvasApplication()
      expect(await currentHost.queries.getSelection(currentWorkflow.id, 'source-image')).toEqual(beforeReopen)
      expect(await currentHost.queries.requireRun(v1.runId)).toEqual(persistedV1Run)
      expect(await currentHost.getArtifact(currentWorkflow.id, v1.runId, v1.artifactId)).toEqual(persistedV1Artifact)
      expect(currentWorkflow.edges[0]?.binding).toMatchObject({
        mode: 'pinned',
        runId: v1.runId,
        artifactId: v1.artifactId,
      })
      await runDownstream('reopened-SQLite-host-active-V2-edge-pinned-V1')
      expect(staged).toHaveBeenCalledTimes(3)
      expect(nativeRequests).toHaveLength(4)
      expect((await dataStore.read()).imageTasks).toHaveLength(4)
      expect((await dataStore.read()).imageTasks.every((task) => task.status === 'succeeded')).toBe(true)
      expect(f.forbidden).not.toHaveBeenCalled()
      expect(externalFetch).not.toHaveBeenCalled()
      evidence.status = 'Passed'
      evidence.actualSQLiteHostReopens = 1
    } catch (error) {
      evidence.status = 'Failed'
      evidence.failedPhase = phase
      evidence.error = {
        message: error instanceof Error ? error.message : String(error),
        code: (error as { code?: unknown }).code,
      }
      evidence.sourceSelectionAtFailure = await currentHost.queries
        .getSelection(currentWorkflow.id, 'source-image')
        .catch((reason) => ({ error: String(reason) }))
      evidence.compilerAtFailure = await new ImageGenerationInputCompiler({
        generation: currentHost.queries,
        legacyRuns: { getRun: f.forbidden },
        resolveAsset: f.forbidden,
        resolveActiveText: async () => undefined,
      })
        .compile(currentWorkflow, 'target-image')
        .catch((reason) => ({ error: String(reason) }))
      throw error
    } finally {
      evidence.nativeRequests = nativeRequests
      await saveEvidence()
    }
  }, 15_000)

  it('compiles and executes downstream image generation through the real composition/preparer/materializer using V1 bytes', async () => {
    const f = await fixture(true)
    f.workflow.edges.push({
      id: 'image-input',
      sourceNodeId: 'source-image',
      sourceHandle: 'image',
      targetNodeId: 'target-image',
      targetHandle: 'referenceImages',
      order: 0,
    })
    const generatedBytes = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: 'blue' } })
      .png()
      .toBuffer()
    let submitted: ImageTask | undefined
    const output: ImageArtifact = {
      id: 'synthetic-downstream-output',
      taskId: 'synthetic-task',
      outputId: 'output-0',
      outputIndex: 0,
      filePath: join(f.root, 'synthetic-output.png'),
      fileUrl: 'hoodmagic-image://artifact/synthetic-downstream-output',
      mimeType: 'image/png',
      width: 1024,
      height: 1024,
      sizeBytes: generatedBytes.length,
      source: 'provider_url',
      contentHash: hash(generatedBytes),
      contentIdentity: `sha256:${hash(generatedBytes)}`,
      promotions: [],
      createdAt: now,
    }
    const staged = vi.fn(async (input: { bytes: Uint8Array; name: string; mimeType: string }) => {
      expect(Buffer.from(input.bytes)).toEqual(f.bytes.image)
      return {
        source: 'staged_file' as const,
        referenceId: 'exact-V1-bytes',
        name: input.name,
        mimeType: 'image/png' as const,
        size: input.bytes.length,
        width: 16,
        height: 12,
        expiresAt: now,
      }
    })
    const create = vi.fn(async (request: CreateImageTaskRequest): Promise<ImageTask> => {
      expect(request.referenceImages).toEqual([{ source: 'staged_file', referenceId: 'exact-V1-bytes' }])
      submitted = {
        id: 'synthetic-task',
        type: 'image_generation',
        status: 'succeeded',
        request: {
          providerProfileId: request.providerProfileId,
          modelConfigId: request.modelConfigId,
          upstreamModelSnapshot: 'synthetic-model',
          configurationFingerprint: 'synthetic-fingerprint',
          prompt: request.prompt,
          size: request.size,
          quality: request.quality,
          outputFormat: request.outputFormat,
          count: request.count,
          origin: request.origin,
        },
        result: { artifactIds: [output.id] },
        createdAt: now,
        updatedAt: now,
      }
      return submitted
    })
    const composition = createImageGenerationComposition({
      dataDirectory: f.root,
      getHost: () => f.host,
      getWorkflow: async () => f.workflow,
      legacyRuns: { getRun: f.forbidden },
      resolveAsset: f.forbidden,
      resolveActiveText: async () => undefined,
      runtimeV2Enabled: true,
      resolveRuntimeBinding: async () => imageRuntimeBinding,
      getRegistration: () => ({
        coordinator: { create, list: async () => (submitted ? [submitted] : []), cancel: f.forbidden },
        dataStore: { read: async () => ({ imageArtifacts: [output] }) },
        readArtifact: async (artifact) => {
          expect(artifact.id).toBe(output.id)
          return generatedBytes
        },
        staging: { stageArtifact: f.forbidden, stageBytes: staged, release: vi.fn(async () => {}) },
      }),
      getReferenceResolverOptions: (): never => {
        throw new Error('The legacy reference resolver must not be used.')
      },
    })
    composition.registerRuntime()
    const accepted = await composition.getRuntime().start({
      commandId: 'downstream-image',
      workflowId: f.workflow.id,
      nodeId: 'target-image',
      expectedNodeRevision: f.workflow.revision,
      prompt: 'Use the exact historical original',
      mode: { type: 'text_to_image' },
      ...imageConfiguration,
    })
    await f.host.waitForIdle()
    expect(await f.host.queries.requireRun(accepted.id)).toMatchObject({ status: 'succeeded', purpose: 'generation' })
    expect(staged).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledTimes(1)
    const v1 = await f.host.queries.requireRun(f.versions.image.runId)
    expect(v1.purpose).toBe('result_transfer')
    expect((await f.host.queries.getArtifacts(accepted.id))[0]?.contentIdentity).toBe(output.contentIdentity)
    expect(f.forbidden).not.toHaveBeenCalled()
  })

  it('canonicalizes the exact selected transferred V1 as an editor invocation without converting it into an uploaded input', async () => {
    const f = await fixture()
    const source = f.versions.image
    const editor = imageNode('target-image')
    const managedInputs = new ManagedImageInputStore(f.root)
    const mask = await managedInputs.put(
      await sharp({ create: { width: 16, height: 12, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .png()
        .toBuffer(),
    )
    editor.data.imageEditorSource = { sourceNodeId: 'source-image', runId: source.runId, artifactId: source.artifactId }
    editor.data.invocationInputs = [
      {
        kind: 'generation_artifact',
        runId: source.runId,
        artifactId: source.artifactId,
        contentHash: f.originals.image.sha256,
        contentIdentity: `sha256:${f.originals.image.sha256}`,
        role: 'image',
        order: 0,
      },
      { kind: 'managed_input', ...mask, role: 'mask', order: 1 },
    ]
    const resolver = new CanvasImageInvocationBindingResolver({
      queries: f.host.queries,
      resolveAsset: f.forbidden,
      resolveManagedInput: (inputId) => managedInputs.resolve(inputId),
      getLegacyArtifact: f.forbidden,
      getLegacyRun: f.forbidden,
    })
    await expect(resolver.resolve(f.workflow, editor)).resolves.toEqual({
      ok: true,
      inputs: [
        expect.objectContaining({
          kind: 'generation_artifact',
          origin: 'transferred_generation',
          runId: source.runId,
          artifactId: source.artifactId,
          role: 'image',
          order: 0,
        }),
        { kind: 'managed_input', ...mask, role: 'mask', order: 1 },
      ],
    })
    expect(f.forbidden).not.toHaveBeenCalled()
  })

  it('prepares transferred V1 image bindings from authoritative bytes and rejects provider-origin spoofing', async () => {
    const f = await fixture()
    const binding = {
      kind: 'generation_artifact',
      origin: 'transferred_generation',
      artifactId: f.versions.image.artifactId,
      runId: f.versions.image.runId,
      contentIdentity: `sha256:${f.originals.image.sha256}`,
      contentHash: f.originals.image.sha256,
    }
    const path = createControlledGenerationArtifactPathResolver(f.root)
    const staged = vi.fn(async (input: { bytes: Uint8Array }) => {
      expect(Buffer.from(input.bytes)).toEqual(f.bytes.image)
      return {
        source: 'staged_file' as const,
        referenceId: 'exact-V1',
        name: 'input.png',
        mimeType: 'image/png' as const,
        size: input.bytes.length,
        width: 16,
        height: 12,
        expiresAt: now,
      }
    })
    const preparer = new ImageGenerationRequestPreparer({
      generationArtifacts: f.host.queries,
      legacyArtifacts: { getArtifact: f.forbidden },
      nativeArtifacts: {
        readArtifact: async (artifact) => {
          const filePath = await path(artifact)
          if (!filePath) throw new Error('Unavailable')
          return readFile(filePath)
        },
      },
      staging: { stageArtifact: f.forbidden, stageBytes: staged, release: vi.fn(async () => {}) },
    })
    const target = createAcceptedGenerationRun(
      {
        type: 'start_generation',
        commandId: 'prepare-image',
        workflowId: f.workflow.id,
        nodeId: 'target-image',
        mediaKind: 'image',
        inputSnapshot: immutableJsonSnapshot({
          prompt: 'Use original',
          mode: { type: 'image_to_image', input: binding },
        }),
        configurationSnapshot: { ...imageConfiguration, capabilities },
        submittedBy: 'user',
        expectedNodeRevision: f.workflow.revision,
      },
      0,
      { clock: { now: () => now }, ids: { nextId: () => 'prepare-run' } },
    )
    const context = {
      run: target,
      clock: { now: () => now },
      ids: { nextId: () => 'unused' },
      cancellation: { aborted: false, throwIfAborted: () => {} },
    }
    await expect(preparer.prepare(target, context)).resolves.toMatchObject({
      request: { referenceImages: [{ source: 'staged_file', referenceId: 'exact-V1' }] },
    })
    const spoofed = {
      ...target,
      inputSnapshot: immutableJsonSnapshot({
        prompt: 'Use original',
        mode: { type: 'image_to_image', input: { ...binding, origin: 'provider_generation' } },
      }),
    }
    await expect(preparer.prepare(spoofed, { ...context, run: spoofed })).rejects.toMatchObject({
      code: 'image_input_unavailable',
    })
    expect(staged).toHaveBeenCalledTimes(1)
  })

  it('rejects a foreign run identity returned for the selected transferred image in both compiler and editor resolver', async () => {
    const f = await fixture()
    f.workflow.edges.push({
      id: 'image-input',
      sourceNodeId: 'source-image',
      sourceHandle: 'image',
      targetNodeId: 'target-image',
      targetHandle: 'referenceImages',
      order: 0,
    })
    const generation = {
      getRun: async () => ({ ...f.versions.image.run, id: 'foreign-run' }),
      getArtifacts: (runId: string) => f.host.queries.getArtifacts(runId),
      getSelection: (workflowId: string, nodeId: string) => f.host.queries.getSelection(workflowId, nodeId),
    }
    const compiler = new ImageGenerationInputCompiler({
      generation,
      legacyRuns: { getRun: f.forbidden },
      resolveAsset: f.forbidden,
      resolveActiveText: async () => undefined,
    })
    await expect(compiler.compile(f.workflow, 'target-image')).rejects.toThrow('stale or unavailable')
    const editor = imageNode('target-image')
    const managedInputs = new ManagedImageInputStore(f.root)
    const mask = await managedInputs.put(
      await sharp({ create: { width: 16, height: 12, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .png()
        .toBuffer(),
    )
    editor.data.imageEditorSource = {
      sourceNodeId: 'source-image',
      runId: f.versions.image.runId,
      artifactId: f.versions.image.artifactId,
    }
    editor.data.invocationInputs = [
      {
        kind: 'generation_artifact',
        runId: f.versions.image.runId,
        artifactId: f.versions.image.artifactId,
        contentHash: f.originals.image.sha256,
        contentIdentity: `sha256:${f.originals.image.sha256}`,
        role: 'image',
        order: 0,
      },
      { kind: 'managed_input', ...mask, role: 'mask', order: 1 },
    ]
    const resolver = new CanvasImageInvocationBindingResolver({
      queries: generation,
      resolveAsset: f.forbidden,
      resolveManagedInput: (inputId) => managedInputs.resolve(inputId),
      getLegacyArtifact: f.forbidden,
      getLegacyRun: f.forbidden,
    })
    await expect(resolver.resolve(f.workflow, editor)).resolves.toMatchObject({
      ok: false,
      diagnostic: { code: 'image_editor_source_stale' },
    })
    expect(f.forbidden).not.toHaveBeenCalled()
  })

  it.each(['contentId', 'hash', 'mime', 'size', 'locator', 'legacy', 'bytes'] as const)(
    'fails closed before image staging for transferred V1 %s drift without legacy fallback',
    async (drift) => {
      const f = await fixture()
      const artifact = { ...f.versions.image.artifact, metadata: { ...f.versions.image.artifact.metadata } }
      if (drift === 'contentId') artifact.metadata.contentId = `${'b'.repeat(64)}.png`
      if (drift === 'hash') artifact.metadata.sha256 = 'b'.repeat(64)
      if (drift === 'mime') artifact.metadata.mimeType = 'image/jpeg'
      if (drift === 'size') artifact.metadata.sizeBytes = f.bytes.image.byteLength + 1
      if (drift === 'locator')
        artifact.locator = {
          kind: 'controlled_local',
          url: `${managedContentPreviewUrl(f.originals.image.id)}?untrusted=1`,
        }
      if (drift === 'legacy') artifact.legacyProjection = true
      if (drift === 'bytes')
        await writeFile(
          join(f.root, 'workbench', 'blobs', f.originals.image.id),
          await sharp({ create: { width: 16, height: 12, channels: 3, background: 'blue' } })
            .png()
            .toBuffer(),
        )
      const path = createControlledGenerationArtifactPathResolver(f.root)
      const stageBytes = vi.fn(f.forbidden)
      const preparer = new ImageGenerationRequestPreparer({
        generationArtifacts: { getRun: (runId) => f.host.queries.getRun(runId), getArtifacts: async () => [artifact] },
        legacyArtifacts: { getArtifact: f.forbidden },
        nativeArtifacts: {
          readArtifact: async (candidate) => {
            const filePath = await path(candidate)
            if (!filePath) throw new Error('Unavailable controlled original.')
            return readFile(filePath)
          },
        },
        staging: { stageArtifact: f.forbidden, stageBytes, release: vi.fn(async () => {}) },
      })
      const binding = {
        kind: 'generation_artifact',
        origin: 'transferred_generation',
        artifactId: artifact.id,
        runId: artifact.runId,
        contentIdentity: `sha256:${f.originals.image.sha256}`,
        contentHash: f.originals.image.sha256,
      }
      const target = createAcceptedGenerationRun(
        {
          type: 'start_generation',
          commandId: `prepare-${drift}`,
          workflowId: f.workflow.id,
          nodeId: 'target-image',
          mediaKind: 'image',
          inputSnapshot: immutableJsonSnapshot({
            prompt: 'Use original',
            mode: { type: 'image_to_image', input: binding },
          }),
          configurationSnapshot: { ...imageConfiguration, capabilities },
          submittedBy: 'user',
          expectedNodeRevision: f.workflow.revision,
        },
        0,
        { clock: { now: () => now }, ids: { nextId: () => 'prepare-run' } },
      )
      await expect(
        preparer.prepare(target, {
          run: target,
          clock: { now: () => now },
          ids: { nextId: () => 'unused' },
          cancellation: { aborted: false, throwIfAborted: () => {} },
        }),
      ).rejects.toMatchObject({ code: 'image_input_unavailable' })
      expect(stageBytes).not.toHaveBeenCalled()
      expect(f.forbidden).not.toHaveBeenCalled()
    },
  )

  it.each(['audio', 'image'] as const)(
    'executes downstream audio simulation from actual transferred %s bytes with no legacy locator fallback',
    async (kind) => {
      const f = await fixture()
      f.workflow.edges.push({
        id: 'audio-input',
        sourceNodeId: `source-${kind}`,
        sourceHandle: kind,
        targetNodeId: 'target-audio',
        targetHandle: kind === 'audio' ? 'referenceAudios' : 'referenceImages',
        order: 0,
      })
      const resolver = f.resolveAudio()
      const submit = vi.fn(async () => {})
      const executor: GenerationExecutor<unknown> = {
        mediaKind: 'audio',
        capabilities: {
          mediaKind: 'audio',
          asynchronous: false,
          supportsCancellation: true,
          supportsReconciliation: false,
          supportsMultipleOutputs: false,
          supportsIdempotencyKey: false,
          maxOutputs: 1,
          acceptedInputMedia: ['audio', 'image'],
        },
        prepare: async (context) =>
          resolver({
            workflowId: context.run.workflowId,
            references: context.run.graphSnapshot?.references as Array<Record<string, unknown>>,
            signal: new AbortController().signal,
          }),
        submit: async (prepared, context) => {
          const inputs = prepared as Array<{ transport: { kind: string; data: string } }>
          const input = inputs[0]
          if (!input) throw new Error('The downstream simulation received no original.')
          expect(Buffer.from(input.transport.data, 'base64')).toEqual(f.bytes[kind])
          expect(input.transport.kind).toBe('base64')
          await submit()
          return {
            disposition: 'completed',
            artifacts: [
              createGenerationArtifact(
                {
                  run: context.run,
                  origin: 'provider_generation',
                  role: 'audio',
                  outputIndex: 0,
                  isPrimary: true,
                  locator: { kind: 'controlled_local', url: managedContentPreviewUrl(f.originals.audio.id) },
                  contentIdentity: `sha256:${f.originals.audio.sha256}`,
                  metadata: {
                    sha256: f.originals.audio.sha256,
                    mimeType: 'audio/wav',
                    sizeBytes: f.bytes.audio.length,
                  },
                },
                context,
              ),
            ],
          }
        },
        materialize: async () => [],
        cancel: async () => ({ disposition: 'cancelled' }),
        reconcile: async () => ({ status: 'unknown' }),
      }
      f.host.registerExecutor(executor)
      const identity = {
        modelConfigId: 'synthetic-audio-model',
        providerConnectionId: 'synthetic-connection',
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
        upstreamModel: 'seed-audio-1.0',
        capabilityFingerprint: 'a'.repeat(64),
      }
      const parameterState = { schemaId: 'volcengine_seed_audio_v1', values: {} }
      const accepted = await f.host.start({
        type: 'start_generation',
        commandId: `downstream-audio-${kind}`,
        workflowId: f.workflow.id,
        nodeId: 'target-audio',
        mediaKind: 'audio',
        inputSnapshot: immutableJsonSnapshot({
          version: 2,
          prompt: 'Use the exact historical original',
          ...identity,
          parameterState,
          references: f
            .references(kind)
            .map(({ source, origin, mediaKind, order }) => ({ source, origin, mediaKind, order })),
        }),
        configurationSnapshot: {
          ...identity,
          parameterSchemaId: parameterState.schemaId,
          parameterState,
          capabilities: {},
        },
        submittedBy: 'user',
        expectedNodeRevision: f.workflow.revision,
      })
      await f.host.waitForIdle()
      expect(await f.host.queries.requireRun(accepted.id)).toMatchObject({ status: 'succeeded', purpose: 'generation' })
      expect(submit).toHaveBeenCalledTimes(1)
      expect(f.forbidden).not.toHaveBeenCalled()
    },
  )

  it.each(['audio', 'image'] as const)(
    'rejects transferred %s origin spoofing, foreign identity and tampered managed bytes without fallback',
    async (kind) => {
      const f = await fixture()
      const invoke = (resolver: ReturnType<typeof createAudioReferenceResolver>, origin = 'transferred_generation') =>
        resolver({
          workflowId: f.workflow.id,
          references: f.references(kind, origin),
          signal: new AbortController().signal,
        })
      await expect(invoke(f.resolveAudio(), 'provider_generation')).rejects.toMatchObject({
        code: 'audio_reference_unavailable',
      })
      const original = f.versions[kind].artifact
      for (const changed of [
        { ...original, workflowId: 'foreign-workflow' },
        { ...original, runId: 'foreign-run' },
        { ...original, id: 'foreign-artifact' },
      ]) {
        await expect(invoke(f.resolveAudio({ resolveGenerationArtifact: async () => changed }))).rejects.toMatchObject({
          code: 'audio_reference_unavailable',
        })
      }
      await writeFile(join(f.root, 'workbench', 'blobs', f.originals[kind].id), Buffer.from('tampered'))
      await expect(invoke(f.resolveAudio())).rejects.toMatchObject({ code: 'audio_reference_unavailable' })
      expect(f.forbidden).not.toHaveBeenCalled()
    },
  )
})
