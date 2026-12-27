import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
  CancelResult,
  GenerationArtifact,
  GenerationExecutor,
  GenerationModelCapabilities,
  GenerationRun,
  MaterializeContext,
  MediaKind,
  PrepareContext,
  ReconcileContext,
  ReconcileResult,
  SubmitContext,
  SubmitResult,
} from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import { MediaProviderAdmissionCoordinator } from '../../media/mediaProviderAdmission'
import { GenerationRuntimeHost } from './GenerationRuntimeHost'
import { imageCapabilityFingerprint } from './image/ImageGenerationRequestPreparerSnapshot'
import { JsonGenerationStore } from './JsonGenerationStore'
import { SqliteGenerationRepository } from './sqlite/SqliteGenerationRepository'
import { createCreativeProjectAdmissionBarrier } from '../../creative/CreativeProjectAdmissionBarrier'

const temporaryDirectories: string[] = []
const textModelConfigId = 'text-model-config'

const textRuntimeBinding = {
  modelConfigId: textModelConfigId,
  providerProfileId: 'provider-1',
  providerConnectionId: 'text-connection',
  adapterId: 'openai.chat-completions' as const,
  contractVersion: 1,
  upstreamModel: 'text-model',
}
const imageCapabilitySchemaId = 'capability.openai.images.v1'
const imageCapabilityValues = { textToImage: true, referenceImage: true, maskedEdit: true }
const imageRuntimeBinding = {
  providerConnectionId: 'image-connection',
  adapterId: 'openai.images' as const,
  contractVersion: 1,
  upstreamModel: 'image-model',
  capabilityFingerprint: imageCapabilityFingerprint(imageCapabilitySchemaId, imageCapabilityValues),
}

const runtimeCatalog = (
  input: Readonly<{
    providerId: string
    connectionId: string
    model: ProviderConfigurationV5RuntimeCatalogPublicDto['mediaModelConfigs'][number]
  }>[],
): ProviderConfigurationV5RuntimeCatalogPublicDto => ({
  version: 5,
  providerProfiles: input.map(({ providerId, model }) => ({
    id: providerId,
    providerDefinitionId: model.adapterId === 'volcengine.seedance' ? 'volcengine' : 'openai-compatible',
    name: providerId,
    enabled: true,
  })),
  providerConnections: input.map(({ providerId, connectionId }) => ({
    id: connectionId,
    providerProfileId: providerId,
    slotId: 'generation',
    enabled: true,
    endpoint: { status: 'configured' },
    credential: { fields: [], complete: true, usable: true },
    configurationStatus: { state: 'complete' },
  })),
  mediaModelConfigs: input.map(({ model }) => model),
  retiredModelBindings: [],
  defaults: {},
})

const emptyRuntimeCatalog = (): ProviderConfigurationV5RuntimeCatalogPublicDto =>
  Object.freeze({
    version: 5,
    providerProfiles: [],
    providerConnections: [],
    mediaModelConfigs: [],
    retiredModelBindings: [],
    defaults: {},
  })

const canvasReadyModel = (
  input: Readonly<{
    id: string
    providerConnectionId: string
    mediaKind: 'image' | 'text'
    upstreamModel: string
    adapterId: 'openai.images' | 'openai.chat-completions'
    capabilitySchemaId: string
    capabilityValues: ProviderConfigurationV5RuntimeCatalogPublicDto['mediaModelConfigs'][number]['capabilityValues']
  }>,
): ProviderConfigurationV5RuntimeCatalogPublicDto['mediaModelConfigs'][number] => ({
  ...input,
  label: input.upstreamModel,
  contractVersion: 1,
  enabled: true,
  buildStatus: { state: 'supported' },
  configurationStatus: { state: 'complete' },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' },
  runtimeReadiness: { state: 'ready' },
  surfaceAvailability: {
    chat: { state: 'ready' },
    canvas: { state: 'ready' },
  },
})

const defaultRuntimeCatalog = (): ProviderConfigurationV5RuntimeCatalogPublicDto =>
  runtimeCatalog([
    {
      providerId: 'provider-1',
      connectionId: 'image-connection',
      model: canvasReadyModel({
        id: 'image-model',
        providerConnectionId: 'image-connection',
        mediaKind: 'image',
        upstreamModel: 'image-model',
        adapterId: 'openai.images',
        capabilitySchemaId: imageCapabilitySchemaId,
        capabilityValues: imageCapabilityValues,
      }),
    },
    {
      providerId: 'provider-1',
      connectionId: textRuntimeBinding.providerConnectionId,
      model: canvasReadyModel({
        id: textModelConfigId,
        providerConnectionId: textRuntimeBinding.providerConnectionId,
        mediaKind: 'text',
        upstreamModel: 'text-model',
        adapterId: 'openai.chat-completions',
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues: { textToText: true, supportsImageInput: false, supportsTemperature: true },
      }),
    },
  ])

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const workflowFixture = (): WorkflowDocument => {
  const base = createPrimaryWorkflow('host-project', '2026-07-28T00:00:00.000Z')
  return {
    ...base,
    revision: 4,
    nodes: [
      {
        id: 'text-node',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Text',
          prompt: 'generate text',
          documentText: 'generate text',
          providerId: '',
          model: 'Reviewed text model',
          modelConfigId: textModelConfigId,
          temperature: 0.4,
          maxTokens: 100,
        },
      },
      {
        id: 'image-node',
        type: 'image_generation',
        position: { x: 320, y: 0 },
        data: {
          label: 'Image',
          prompt: 'generate image',
          providerProfileId: 'provider-1',
          modelConfigId: 'image-model',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
    ],
    edges: [],
  }
}

const artifactContentHash = 'a'.repeat(64)

const artifactFor = (run: GenerationRun): GenerationArtifact => ({
  id: `artifact:${run.id}`,
  runId: run.id,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  mediaKind: run.mediaKind,
  role: run.mediaKind,
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  origin: 'provider_generation',
  locator:
    run.mediaKind === 'text'
      ? { kind: 'inline_text', text: 'generated text' }
      : { kind: 'controlled_local', url: `hoodmagic-${run.mediaKind}://artifact/${run.id}` },
  contentIdentity: `sha256:${artifactContentHash}`,
  metadata: { contentHash: artifactContentHash },
  createdAt: '2026-07-28T00:00:00.000Z',
})

const remoteLinkFor = (run: GenerationRun) => ({
  targetKey: `public-url:${run.id}`,
  targetKind: 'public_url' as const,
  contentHash: 'a'.repeat(64),
  status: 'ready' as const,
  createState: 'not_started' as const,
  revision: 0,
  storage: {
    vendor: 'test-storage',
    accountScope: 'test-account',
    bucket: 'test-bucket',
    objectKey: `generation/${run.id}.png`,
  },
  publicUrl: `https://cdn.example.test/generation/${run.id}.png`,
  updatedAt: '2026-07-28T00:00:00.000Z',
})

const providerArtifactFor =
  (ready: boolean) =>
  (run: GenerationRun): GenerationArtifact => ({
    ...artifactFor(run),
    locator: { kind: 'provider_asset', assetId: `provider-asset:${run.id}` },
    ...(ready ? { remoteAssetLinks: [remoteLinkFor(run)] } : {}),
  })

class TestExecutor implements GenerationExecutor<Readonly<Record<string, never>>> {
  readonly capabilities: GenerationModelCapabilities
  readonly prepare = vi.fn(async (_context: PrepareContext) => Object.freeze({}))
  readonly discardPrepared = vi.fn(async () => undefined)
  readonly submit = vi.fn(
    async (_prepared: Readonly<Record<string, never>>, context: SubmitContext): Promise<SubmitResult> => ({
      disposition: 'completed',
      artifacts: [this.createArtifact(context.run)],
    }),
  )
  readonly reconcile = vi.fn(
    async (_run: GenerationRun, _context: ReconcileContext): Promise<ReconcileResult> => ({ status: 'unknown' }),
  )
  readonly cancel = vi.fn(async (): Promise<CancelResult> => ({ disposition: 'cancelled' }))
  readonly materialize = vi.fn(
    async (run: GenerationRun, _context: MaterializeContext): Promise<readonly GenerationArtifact[]> => [
      artifactFor(run),
    ],
  )

  constructor(
    readonly mediaKind: MediaKind,
    asynchronous = false,
    acceptedInputMedia: readonly MediaKind[] = [],
    private readonly createArtifact: (run: GenerationRun) => GenerationArtifact = artifactFor,
  ) {
    this.capabilities = {
      mediaKind,
      asynchronous,
      supportsCancellation: true,
      supportsReconciliation: asynchronous,
      supportsMultipleOutputs: mediaKind === 'image',
      supportsIdempotencyKey: asynchronous,
      maxOutputs: mediaKind === 'image' ? 4 : 1,
      acceptedInputMedia,
    }
  }
}

const startCommand = (mediaKind: 'image' | 'text', commandId: string) => ({
  type: 'start_generation' as const,
  commandId,
  workflowId: workflowFixture().id,
  nodeId: mediaKind === 'image' ? 'image-node' : 'text-node',
  mediaKind,
  inputSnapshot:
    mediaKind === 'image' ? { prompt: 'generate image', mode: { type: 'text_to_image' } } : { prompt: 'generate text' },
  configurationSnapshot:
    mediaKind === 'image'
      ? {
          providerProfileId: 'provider-1',
          modelConfigId: 'image-model',
          ...imageRuntimeBinding,
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
          capabilities: {
            text_to_image: true,
            image_to_image: true,
            edit: true,
            variation: false,
          },
        }
      : {
          providerId: 'provider-1',
          model: 'text-model',
          ...textRuntimeBinding,
          temperature: 0.4,
          maxTokens: 100,
        },
  submittedBy: 'user' as const,
  expectedNodeRevision: 4,
})

const canvasImageGraphSnapshot = () => ({
  workflowId: workflowFixture().id,
  workflowRevision: 4,
  targetNodeId: 'image-node',
  outputMediaKind: 'image' as const,
  model: { providerId: 'provider-1', modelId: 'image-model', modelConfigId: 'image-model' },
  prompt: { sourceNodeId: 'image-node', contentIdentity: 'inline:image-node', text: 'generate image' },
  references: [],
  invocationInputs: [],
  configuration: {
    providerProfileId: 'provider-1',
    modelConfigId: 'image-model',
    ...imageRuntimeBinding,
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    capabilities: {
      text_to_image: true,
      image_to_image: true,
      edit: true,
      variation: false,
    },
  },
})

const workflowWithImageReference = (): WorkflowDocument => {
  const workflow = workflowFixture()
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id: 'source-image',
        type: 'image_generation',
        position: { x: 0, y: 240 },
        data: {
          label: 'Source image',
          prompt: 'source image',
          providerProfileId: 'provider-1',
          modelConfigId: 'image-model',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
    ],
    edges: [
      {
        id: 'edge-source-target',
        sourceNodeId: 'source-image',
        sourceHandle: 'image',
        targetNodeId: 'image-node',
        targetHandle: 'referenceImages',
        order: 0,
        binding: { mode: 'follow_active', sourceNodeId: 'source-image' },
      },
    ],
  }
}

const imageNodeCommand = (
  commandId: string,
  nodeId: 'image-node' | 'source-image',
  prompt: string,
  reference?: GenerationArtifact,
) => ({
  ...startCommand('image', commandId),
  nodeId,
  inputSnapshot: {
    prompt,
    mode: reference
      ? {
          type: 'image_to_image',
          input: {
            kind: 'generation_artifact',
            artifactId: reference.id,
            runId: reference.runId,
            origin: 'provider_generation',
            contentIdentity: reference.contentIdentity,
            contentHash: artifactContentHash,
          },
        }
      : { type: 'text_to_image' },
  },
})

const createHost = async (overrides: Partial<ConstructorParameters<typeof GenerationRuntimeHost>[0]> = {}) => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-host-'))
  temporaryDirectories.push(directory)
  return createHostAt(directory, overrides)
}

const createHostAt = (
  directory: string,
  overrides: Partial<ConstructorParameters<typeof GenerationRuntimeHost>[0]> = {},
) =>
  new GenerationRuntimeHost({
    dataDirectory: directory,
    getWorkflow: async () => workflowFixture(),
    getRuntimeCatalog: async () => defaultRuntimeCatalog(),
    reconcileDelayMs: 0,
    ...overrides,
  })

const createAdmissionHost = async () => {
  const directory = await mkdtemp(join(process.cwd(), '../../tmp/creative-generation-admission-'))
  temporaryDirectories.push(directory)
  return createHostAt(directory)
}

const waitForCancellation = async (context: ReconcileContext): Promise<never> => {
  const signal = (context.cancellation as unknown as { readonly signal: AbortSignal }).signal
  if (!signal.aborted) {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
  }
  context.cancellation.throwIfAborted()
  throw new Error('Expected cancellation to throw.')
}

describe('GenerationRuntimeHost', () => {
  it('rejects project-deletion admission at every native start boundary and retry before accepting a new run', async () => {
    const host = await createAdmissionHost(), executor = new TestExecutor('image')
    host.registerExecutor(executor)
    const source = await host.start(startCommand('image', 'admission-retry-source')); await host.waitForRun(source.id)
    const seen: string[] = [], barrier = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: target => { seen.push(target.kind); return ['A'] } })
    const unregister = host.registerAdmissionGuard(barrier.generationGuard)
    let finish!: () => void, entered!: () => void
    const held = new Promise<void>(resolve => { finish = resolve }), deleting = new Promise<void>(resolve => { entered = resolve })
    const deletion = barrier.runDeletion('A', async () => { entered(); await held }); await deleting
    const command = startCommand('image', 'rejected-native-start')
    const chatText = { ...command, nodeId: 'text-A', mediaKind: 'text' as const, owner: { kind: 'chat' as const, workspaceItemId: 'chat-A', messageId: 'text-A' }, inputSnapshot: { nativeChatText: true, version: 1 } }
    const chatAudio = { ...command, nodeId: 'audio-A', mediaKind: 'audio' as const, owner: { kind: 'chat' as const, workspaceItemId: 'chat-A', messageId: 'audio-A' }, inputSnapshot: { version: 4 } }
    const storyboard = { ...command, nodeId: 'cell', owner: { kind: 'storyboard' as const, bookId: 'book-A', rowId: 'row', columnId: 'column', cellId: 'cell' } }
    const rejected = [() => host.start(command), () => host.startCanvas({ ...command, graphSnapshot: canvasImageGraphSnapshot() }), () => host.startChatText(chatText), () => host.startChatAudio(chatAudio), () => host.startStoryboard(storyboard), () => host.retry({ type: 'retry_generation', commandId: 'rejected-retry', sourceRunId: source.id, mode: 'same_snapshot' })]
    for (const start of rejected) await expect(start()).rejects.toMatchObject({ code: 'project_deletion_in_progress' })
    // This contract isolates the identity-only video compiler; no business run
    // or supplier submission is mocked into existence by the fixture.
    const compiler = (host as unknown as { graphSubmissionGuard: { compileMainAuthoredVideoCommand: (...args: unknown[]) => Promise<unknown> } }).graphSubmissionGuard
    const compile = vi.spyOn(compiler, 'compileMainAuthoredVideoCommand').mockResolvedValue({ ...command, mediaKind: 'video' })
    await expect(host.startMainAuthoredVideo({ commandId: 'rejected-main-video', workflowId: command.workflowId, nodeId: 'video-A', expectedNodeRevision: 4 })).rejects.toMatchObject({ code: 'project_deletion_in_progress' }); compile.mockRestore()
    expect(seen.filter(kind => kind === 'start')).toHaveLength(6); expect(seen.filter(kind => kind === 'retry')).toHaveLength(1)
    expect((await host.queries.listNodeRuns(command.workflowId, command.nodeId)).items).toHaveLength(1)
    expect(executor.submit).toHaveBeenCalledTimes(1)
    finish(); await deletion; unregister()
    const accepted = await host.start({ ...command, commandId: 'explicit-after-deletion' }); await host.waitForRun(accepted.id)
    expect(executor.submit).toHaveBeenCalledTimes(2); await host.dispose()
  })

  it('holds project admission until a new run is durable and releases it before a remote result settles', async () => {
    const host = await createAdmissionHost(), executor = new TestExecutor('image'), barrier = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: () => ['A'] })
    let prepared!: () => void, continueAdmission!: () => void, completeRemote!: () => void
    const entered = new Promise<void>(resolve => { prepared = resolve }), admission = new Promise<void>(resolve => { continueAdmission = resolve }), remote = new Promise<void>(resolve => { completeRemote = resolve })
    executor.submit.mockImplementation(async (_prepared, context) => { await remote; return { disposition: 'completed', artifacts: [artifactFor(context.run)] } })
    host.registerExecutor(executor); host.registerAdmissionGuard(barrier.generationGuard)
    host.registerAdmissionGuard(async () => { prepared(); await admission; return () => undefined })
    const command = startCommand('image', 'drained-runtime-admission'), start = host.start(command); await entered
    const check = vi.fn(async () => { expect((await host.queries.listNodeRuns(command.workflowId, command.nodeId)).items).toHaveLength(1) })
    const deletion = barrier.runDeletion('A', check); expect(check).not.toHaveBeenCalled()
    continueAdmission(); const run = await start; await deletion
    expect(check).toHaveBeenCalledTimes(1)
    completeRemote(); await host.waitForRun(run.id); await host.dispose()
  })

  it('releases already acquired project admission if a later guard rejects without running the supplier', async () => {
    const host = await createAdmissionHost(), executor = new TestExecutor('image'), barrier = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: () => ['A'] })
    host.registerExecutor(executor); host.registerAdmissionGuard(barrier.generationGuard)
    const remove = host.registerAdmissionGuard(async () => { throw new Error('second admission explicitly rejected') })
    await expect(host.start(startCommand('image', 'later-guard-rejected'))).rejects.toThrow('second admission explicitly rejected')
    expect(executor.submit).not.toHaveBeenCalled()
    const deletion = vi.fn(); await barrier.runDeletion('A', deletion); expect(deletion).toHaveBeenCalledTimes(1)
    remove(); const run = await host.start(startCommand('image', 'later-guard-removed')); await host.waitForRun(run.id); await host.dispose()
  })

  it('locally stops only the deleted binding and rejects a late success without waiting for provider cancellation', async () => {
    const admission = new MediaProviderAdmissionCoordinator()
    const removed = { ...textRuntimeBinding, removedAt: new Date().toISOString() }
    let removals: readonly typeof removed[] = []
    const host = await createHost({ providerAdmission: admission, getRemovedModelBindings: async () => removals })
    const text = new TestExecutor('text'), image = new TestExecutor('image')
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    text.submit.mockImplementation(async (_prepared, context) => { await pending; return { disposition: 'completed', artifacts: [artifactFor(context.run)] } })
    host.registerExecutor(text); host.registerExecutor(image)
    const target = await host.start(startCommand('text', 'removed-text'))
    await vi.waitFor(() => expect(text.submit).toHaveBeenCalledTimes(1))
    await admission.runExclusive(async () => { removals = [removed]; host.onModelsRemoved([removed]) })
    await vi.waitFor(async () => expect(await host.queries.requireRun(target.id)).toMatchObject({ status: 'interrupted', interruptionReason: 'model_removed' }))
    const unrelated = await host.start(startCommand('image', 'unrelated-same-provider'))
    await host.waitForRun(unrelated.id)
    expect((await host.queries.requireRun(unrelated.id)).status).toBe('succeeded')
    expect(text.cancel).not.toHaveBeenCalled()
    release(); await host.waitForRun(target.id)
    expect(await host.queries.getArtifacts(target.id)).toEqual([])
    expect((await host.queries.getSelection(target.workflowId, target.nodeId))?.artifactId).toBeUndefined()
    expect(await host.executionActionsFor(await host.queries.requireRun(target.id))).toMatchObject({ localActive: false, canCancel: false, canQueryProvider: false })
    const events = await host.queries.readEvents(target.workflowId, 0, 100)
    expect(events.some(event => event.payload.reason === 'model_removed' && event.payload.remoteCancellation === 'not_requested')).toBe(true)
    await host.dispose()
  })

  it('does not submit after deletion wins preparation, and preserves the stopped run through SQLite restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-removed-model-restart-'))
    temporaryDirectories.push(directory)
    const databasePath = join(directory, 'generation.sqlite')
    const removed = { ...textRuntimeBinding, removedAt: new Date().toISOString() }
    let removals: readonly typeof removed[] = []
    const host = createHostAt(directory, { store: new SqliteGenerationRepository(databasePath), getRemovedModelBindings: async () => removals })
    const executor = new TestExecutor('text')
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    executor.prepare.mockImplementation(async () => { await pending; return {} })
    host.registerExecutor(executor)
    const accepted = await host.start(startCommand('text', 'delete-during-prepare'))
    await vi.waitFor(() => expect(executor.prepare).toHaveBeenCalledTimes(1))
    // Simulate a crash window: the durable catalog tombstone exists but no
    // deletion observer has cleaned the independent generation database yet.
    removals = [removed]
    release(); await host.waitForRun(accepted.id)
    expect(executor.submit).not.toHaveBeenCalled()
    expect(await host.queries.requireRun(accepted.id)).toMatchObject({ status: 'interrupted', interruptionReason: 'model_removed' })
    await host.dispose()
    const restarted = createHostAt(directory, { store: new SqliteGenerationRepository(databasePath), getRemovedModelBindings: async () => removals })
    const restartedExecutor = new TestExecutor('text'); restarted.registerExecutor(restartedExecutor)
    await restarted.recoverOnStartup(); await restarted.waitForIdle()
    expect(restartedExecutor.prepare).not.toHaveBeenCalled(); expect(restartedExecutor.submit).not.toHaveBeenCalled()
    expect(await restarted.queries.requireRun(accepted.id)).toMatchObject({ status: 'interrupted', interruptionReason: 'model_removed' })
    await restarted.dispose()
  })

  it('orders local adoption against model deletion without admitting a late callback', async () => {
    const admission = new MediaProviderAdmissionCoordinator()
    const host = await createHost({ providerAdmission: admission })
    const executor = new TestExecutor('text'); host.registerExecutor(executor)
    const accepted = await host.start(startCommand('text', 'adoption-before-delete')); await host.waitForRun(accepted.id)
    const run = await host.queries.requireRun(accepted.id)
    let release!: () => void, entered!: () => void
    const inside = new Promise<void>(resolve => { entered = resolve }), wait = new Promise<void>(resolve => { release = resolve })
    const first = host.withModelResultAdoption(run, async () => { entered(); await wait; return 'committed' })
    await inside
    const removing = admission.runExclusive(async () => host.onModelsRemoved([{ ...textRuntimeBinding, removedAt: new Date().toISOString() }]))
    release(); expect(await first).toBe('committed'); await removing
    const late = vi.fn(async () => 'late')
    expect(await host.withModelResultAdoption(run, late)).toBeUndefined(); expect(late).not.toHaveBeenCalled()
    expect((await host.queries.requireRun(run.id)).status).toBe('succeeded')
    expect(await host.queries.getArtifacts(run.id)).toHaveLength(1)
    await host.dispose()
  })

  it('stops persisted active runs from a deletion tombstone before cold-start recovery dispatches anything', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-model-delete-crash-window-'))
    temporaryDirectories.push(directory)
    const databasePath = join(directory, 'generation.sqlite')
    const first = createHostAt(directory, { store: new SqliteGenerationRepository(databasePath) })
    const executor = new TestExecutor('text')
    executor.prepare.mockImplementation(async context => waitForCancellation(context))
    first.registerExecutor(executor)
    const accepted = await first.start(startCommand('text', 'crash-window-run'))
    await vi.waitFor(() => expect(executor.prepare).toHaveBeenCalledTimes(1))
    await first.dispose()
    const removed = { ...textRuntimeBinding, removedAt: new Date().toISOString() }
    const restarted = createHostAt(directory, { store: new SqliteGenerationRepository(databasePath), getRemovedModelBindings: async () => [removed] })
    const newExecutor = new TestExecutor('text'); restarted.registerExecutor(newExecutor)
    await restarted.recoverOnStartup(); await restarted.waitForIdle()
    expect(await restarted.queries.requireRun(accepted.id)).toMatchObject({ status: 'interrupted', interruptionReason: 'model_removed' })
    expect(newExecutor.prepare).not.toHaveBeenCalled(); expect(newExecutor.submit).not.toHaveBeenCalled(); expect(newExecutor.reconcile).not.toHaveBeenCalled()
    await restarted.dispose()
  })

  it('persists the Main-resolved Canvas workspace owner in SQLite and replays without another submission', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-canvas-owner-'))
    temporaryDirectories.push(directory)
    const databasePath = join(directory, 'owner.sqlite')
    const owner = { kind: 'canvas' as const, workspaceItemId: 'distinct-workspace-item', workflowId: workflowFixture().id, nodeId: 'image-node' }
    expect(owner.workspaceItemId).not.toBe(workflowFixture().projectId)
    const resolveCanvasOwner = vi.fn(async () => owner)
    const host = createHostAt(directory, { store: new SqliteGenerationRepository(databasePath), resolveCanvasOwner })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)
    const command = { ...startCommand('image', 'canvas-owned-command'), graphSnapshot: canvasImageGraphSnapshot() }
    const run = await host.startCanvas(command)
    await host.waitForRun(run.id)
    expect(resolveCanvasOwner).toHaveBeenCalledWith(workflowFixture(), 'image-node')
    expect((await host.queries.requireRun(run.id)).owner).toEqual(owner)
    expect((await host.startCanvas(command)).id).toBe(run.id)
    expect(executor.submit).toHaveBeenCalledTimes(1)
    expect(command).not.toHaveProperty('owner')
    await host.dispose()
    const reopened = createHostAt(directory, { store: new SqliteGenerationRepository(databasePath), resolveCanvasOwner })
    expect((await reopened.queries.requireRun(run.id)).owner).toEqual(owner)
    await reopened.dispose()
  })

  it.each(['workspaceItemId', 'workflowId', 'nodeId'] as const)('rejects a caller-supplied foreign Canvas %s before execution', async key => {
    const owner = { kind: 'canvas' as const, workspaceItemId: 'workspace-item', workflowId: workflowFixture().id, nodeId: 'image-node' }
    const host = await createHost({ resolveCanvasOwner: async () => owner })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)
    await expect(host.startCanvas({ ...startCommand('image', 'foreign-' + key), graphSnapshot: canvasImageGraphSnapshot(), owner: { ...owner, [key]: 'foreign' } }))
      .rejects.toMatchObject({ code: 'generation_owner_invalid' })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
    await host.dispose()
  })

  it('does not accept a Canvas command if its authoritative workspace owner is unavailable', async () => {
    const host = await createHost({ resolveCanvasOwner: async () => { throw new Error('Canvas workspace owner unavailable') } })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)
    await expect(host.startCanvas({ ...startCommand('image', 'missing-canvas-owner'), graphSnapshot: canvasImageGraphSnapshot() }))
      .rejects.toThrow('Canvas workspace owner unavailable')
    expect(executor.submit).not.toHaveBeenCalled()
    await host.dispose()
  })

  it('keeps an explicit cancellation operation in occupancy until its executor settles', async () => {
    const host = await createHost()
    const executor = new TestExecutor('image')
    executor.submit.mockResolvedValueOnce({ disposition: 'submission_unknown' })
    host.registerExecutor(executor)
    const run = await host.start(startCommand('image', 'cancel-occupancy'))
    await host.waitForIdle()
    let release!: () => void
    executor.cancel.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return { disposition: 'cancelled' }
    })
    const cancellation = host.cancel({
      type: 'cancel_generation',
      commandId: 'cancel-occupancy-request',
      runId: run.id,
      reason: 'user',
    })
    expect(host.getActiveExecutionRunIds()).toContain(run.id)
    await vi.waitFor(() => expect(executor.cancel).toHaveBeenCalledTimes(1))
    expect(host.getActiveExecutionRunIds()).toContain(run.id)
    release()
    await cancellation
    expect(host.getActiveExecutionRunIds()).not.toContain(run.id)
    await host.dispose()
  })

  it('rechecks Canvas model identity after an overlapping configuration deletion before accepting a run', async () => {
    const admission = new MediaProviderAdmissionCoordinator()
    let catalog = defaultRuntimeCatalog()
    const host = await createHost({ providerAdmission: admission, getRuntimeCatalog: async () => catalog })
    host.registerExecutor(new TestExecutor('image'))
    let release!: () => void
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    const deletion = admission.runExclusive(async () => {
      await barrier
      catalog = { ...catalog, mediaModelConfigs: [] }
    })
    const accepted = host.startCanvas({
      ...startCommand('image', 'removed-before-admission'),
      graphSnapshot: canvasImageGraphSnapshot(),
    })
    release()
    await deletion
    await expect(accepted).rejects.toThrow('provider_configuration_changed')
    await host.dispose()
  })

  it('checks the new configuration for an explicit current-configuration retry instead of the deleted source connection', async () => {
    const admission = new MediaProviderAdmissionCoordinator()
    let catalog = defaultRuntimeCatalog()
    const host = await createHost({ providerAdmission: admission, getRuntimeCatalog: async () => catalog })
    host.registerExecutor(new TestExecutor('image'))
    const source = await host.start(startCommand('image', 'old-source'))
    await host.waitForRun(source.id)
    const replacement = {
      ...source.configurationSnapshot,
      providerProfileId: 'replacement-provider',
      modelConfigId: 'replacement-model',
      providerConnectionId: 'replacement-connection',
    }
    catalog = {
      ...catalog,
      providerProfiles: catalog.providerProfiles.map((profile) => ({ ...profile, id: 'replacement-provider' })),
      providerConnections: catalog.providerConnections.map((connection) => ({
        ...connection,
        id: 'replacement-connection',
        providerProfileId: 'replacement-provider',
      })),
      mediaModelConfigs: catalog.mediaModelConfigs.map((model) => ({
        ...model,
        id: 'replacement-model',
        providerConnectionId: 'replacement-connection',
      })),
    }
    const application = (host as unknown as { application: { retry: (command: unknown) => Promise<unknown> } })
      .application
    const retry = vi.spyOn(application, 'retry').mockResolvedValue(source)
    const command = {
      type: 'retry_generation' as const,
      commandId: 'new-current',
      sourceRunId: source.id,
      mode: 'current_node_configuration' as const,
      expectedNodeRevision: 4,
      inputSnapshot: source.inputSnapshot,
      configurationSnapshot: replacement,
    }
    await expect(host.retry(command)).resolves.toBe(source)
    expect(retry).toHaveBeenCalledOnce()
    catalog = { ...catalog, mediaModelConfigs: [] }
    await expect(host.retry({ ...command, commandId: 'new-current-after-delete' })).rejects.toThrow(
      'provider_configuration_changed',
    )
    expect(retry).toHaveBeenCalledOnce()
    await host.dispose()
  })

  it('accepts a Main-compiled Canvas snapshot without entering the historical graph projection', async () => {
    const host = await createHost()
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)
    const internal = host as unknown as {
      graphSubmissionGuard: { compileAcceptedCommand: (command: never, workflow: never) => Promise<unknown> }
    }
    const legacyCompiler = vi.spyOn(internal.graphSubmissionGuard, 'compileAcceptedCommand')

    const accepted = await host.startCanvas({
      ...startCommand('image', 'canvas-command-no-history-scan'),
      graphSnapshot: canvasImageGraphSnapshot(),
    })
    await host.waitForRun(accepted.id)

    expect(legacyCompiler).not.toHaveBeenCalled()
    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: canvasImageGraphSnapshot(),
    })
  })

  it('owns and closes an injected durable store exactly once', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-host-store-'))
    temporaryDirectories.push(directory)
    const close = vi.fn(async () => undefined)
    const store = Object.assign(new JsonGenerationStore(directory), { close })
    const host = createHostAt(directory, { store })

    const firstDispose = host.dispose()
    const secondDispose = host.dispose()
    await Promise.all([firstDispose, secondDispose])

    expect(firstDispose).toBe(secondDispose)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('uses the injected SQLite write-ahead journal for production artifact finalization', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-host-sqlite-journal-'))
    temporaryDirectories.push(directory)
    const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'), {
      now: () => '2026-07-31T00:00:00.000Z',
    })
    const host = createHostAt(directory, { store })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)

    const accepted = await host.start(startCommand('image', 'command-sqlite-journal'))
    await host.waitForRun(accepted.id)

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'succeeded' })
    await expect(
      store.recordMaterializationStart({
        operationId: `generation-output:${accepted.id}`,
        workflowId: accepted.workflowId,
        runId: accepted.id,
        nodeId: accepted.nodeId,
        operation: 'generation_output',
        occurredAt: '2026-07-31T00:01:00.000Z',
      }),
    ).resolves.toMatchObject({
      state: 'completed',
      artifacts: [expect.objectContaining({ runId: accepted.id })],
    })
    expect(executor.submit).toHaveBeenCalledTimes(1)
    await expect(host.dispose()).resolves.toEqual({ drained: true })
  })

  it('rejects stale renderer input before accepting or preparing a paid request', async () => {
    const host = await createHost()
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)

    await expect(
      host.start({
        ...startCommand('image', 'command-stale-input'),
        inputSnapshot: { prompt: 'stale renderer prompt', mode: { type: 'text_to_image' } },
      }),
    ).rejects.toMatchObject({ code: 'snapshot_mismatch' })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it.each([
    ['maxTokens', { maxTokens: 101 }],
    ['temperature', { temperature: 0.5 }],
  ])('rejects a text %s mismatch before accepting or preparing a paid request', async (_field, patch) => {
    const host = await createHost()
    const executor = new TestExecutor('text')
    host.registerExecutor(executor)
    const command = startCommand('text', `command-stale-text-${_field}`)

    await expect(
      host.start({
        ...command,
        configurationSnapshot: { ...command.configurationSnapshot, ...patch },
      }),
    ).rejects.toMatchObject({ code: 'snapshot_mismatch' })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it('accepts a masked edit with strict durable managed-input identities', async () => {
    const workflow = workflowFixture()
    const editorWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === 'image-node' && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, count: 4, functionMode: 'image_editor' as const } }
          : node,
      ),
    }
    const host = await createHost({ getWorkflow: async () => editorWorkflow })
    const executor = new TestExecutor('image', false, ['image'])
    host.registerExecutor(executor)
    const imageId = 'a'.repeat(64)
    const maskId = 'b'.repeat(64)
    const managedInput = (inputId: string) => ({
      kind: 'managed_input' as const,
      inputId,
      contentHash: inputId,
      contentIdentity: `sha256:${inputId}`,
      mimeType: 'image/png' as const,
      width: 128,
      height: 96,
      sizeBytes: 4_096,
    })

    const accepted = await host.start({
      ...startCommand('image', 'command-managed-edit'),
      configurationSnapshot: {
        ...startCommand('image', 'command-managed-edit-configuration').configurationSnapshot,
        editSizeOverride: '1536x1024',
      },
      inputSnapshot: {
        prompt: 'generate image',
        mode: {
          type: 'edit',
          image: managedInput(imageId),
          mask: managedInput(maskId),
        },
      },
    })
    await host.waitForRun(accepted.id)

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: {
        references: [],
        invocationInputs: [
          { kind: 'managed_input', role: 'image', inputId: imageId, contentIdentity: `sha256:${imageId}` },
          { kind: 'managed_input', role: 'mask', inputId: maskId, contentIdentity: `sha256:${maskId}` },
        ],
        configuration: { count: 1, editSizeOverride: '1536x1024' },
      },
    })
    expect(executor.prepare).toHaveBeenCalledTimes(1)
    expect(executor.submit).toHaveBeenCalledTimes(1)
  })

  it('rejects a tampered managed edit identity before prepare', async () => {
    const workflow = workflowFixture()
    const editorWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === 'image-node' && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, functionMode: 'image_editor' as const } }
          : node,
      ),
    }
    const host = await createHost({ getWorkflow: async () => editorWorkflow })
    const executor = new TestExecutor('image', false, ['image'])
    host.registerExecutor(executor)
    const inputId = 'a'.repeat(64)

    await expect(
      host.start({
        ...startCommand('image', 'command-tampered-managed-edit'),
        inputSnapshot: {
          prompt: 'generate image',
          mode: {
            type: 'edit',
            image: {
              kind: 'managed_input',
              inputId,
              contentHash: inputId,
              contentIdentity: 'sha256:tampered',
              mimeType: 'image/png',
              width: 128,
              height: 96,
              sizeBytes: 4_096,
            },
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'snapshot_mismatch' })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it('rejects a masked edit count other than one before prepare', async () => {
    const workflow = workflowFixture()
    const editorWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === 'image-node' && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, count: 4, functionMode: 'image_editor' as const } }
          : node,
      ),
    }
    const host = await createHost({ getWorkflow: async () => editorWorkflow })
    const executor = new TestExecutor('image', false, ['image'])
    host.registerExecutor(executor)
    const imageId = 'a'.repeat(64)
    const maskId = 'b'.repeat(64)
    const binding = (inputId: string) => ({
      kind: 'managed_input' as const,
      inputId,
      contentHash: inputId,
      contentIdentity: `sha256:${inputId}`,
      mimeType: 'image/png' as const,
      width: 128,
      height: 96,
      sizeBytes: 4_096,
    })
    const command = startCommand('image', 'command-invalid-masked-count')

    await expect(
      host.start({
        ...command,
        configurationSnapshot: { ...command.configurationSnapshot, count: 2 },
        inputSnapshot: {
          prompt: 'generate image',
          mode: { type: 'edit', image: binding(imageId), mask: binding(maskId) },
        },
      }),
    ).rejects.toMatchObject({ code: 'snapshot_mismatch' })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it('binds an embedded sourceAsset through its exact durable Main asset identity', async () => {
    const workflow = workflowFixture()
    const sourceWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === 'image-node' && node.type === 'image_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                sourceAsset: {
                  assetId: 'asset-source',
                  assetUrl: 'hoodmagic-asset://asset-source',
                  publicUrl: 'https://cdn.example.test/asset-source.png',
                  name: 'Source',
                  status: 'Active' as const,
                  namespace: 'hoodmagic' as const,
                },
              },
            }
          : node,
      ),
    }
    const host = await createHost({ getWorkflow: async () => sourceWorkflow })
    const executor = new TestExecutor('image', false, ['image'])
    host.registerExecutor(executor)

    const contentHash = 'b'.repeat(64)
    const directMaterial = {
      sourceNodeId: 'image-node',
      sourcePortId: 'image' as const,
      targetPortId: 'referenceImages' as const,
      source: { kind: 'asset' as const, assetId: 'asset-source' },
      origin: 'uploaded_asset' as const,
      mediaKind: 'image' as const,
      contentIdentity: `sha256:${contentHash}`,
      contentHash,
      role: 'source_asset',
      order: 0,
      assetId: 'asset-source',
    }
    const accepted = await host.start({
      ...startCommand('image', 'command-source-asset'),
      inputSnapshot: {
        prompt: 'generate image',
        mode: {
          type: 'image_to_image',
          input: {
            kind: 'asset',
            assetId: directMaterial.assetId,
            origin: directMaterial.origin,
            contentIdentity: directMaterial.contentIdentity,
            contentHash: directMaterial.contentHash,
          },
        },
      },
      graphSnapshot: { ...canvasImageGraphSnapshot(), references: [directMaterial] },
    })
    await host.waitForRun(accepted.id)

    const run = await host.queries.getRun(accepted.id)
    expect(run).toMatchObject({
      status: 'succeeded',
      graphSnapshot: {
        references: [
          {
            source: { kind: 'asset', assetId: 'asset-source' },
            origin: 'uploaded_asset',
            role: 'source_asset',
            order: 0,
            assetId: 'asset-source',
            contentIdentity: `sha256:${contentHash}`,
            contentHash,
          },
        ],
        invocationInputs: [],
      },
    })
    expect(run?.graphSnapshot).not.toHaveProperty('configuration.sourceAsset')
    expect(JSON.stringify(run?.graphSnapshot)).not.toContain('hoodmagic-asset://')
  })

  it('expresses a legacy image_result as a durable invocation binding without fabricating transport', async () => {
    const workflow = workflowFixture()
    const contentHash = 'c'.repeat(64)
    const resultNode: WorkflowDocument['nodes'][number] = {
      id: 'legacy-result',
      type: 'image_result',
      position: { x: 0, y: 240 },
      data: {
        name: 'Legacy result',
        source: { kind: 'image_artifact', artifactId: 'legacy-artifact' },
        snapshot: {
          id: 'legacy-artifact',
          taskId: 'legacy-task',
          outputId: 'legacy-output',
          outputIndex: 0,
          fileUrl: 'hoodmagic-image://artifact/legacy-artifact',
          mimeType: 'image/png',
          sizeBytes: 512,
          source: 'provider_base64',
          contentHash,
          contentIdentity: `sha256:${contentHash}`,
          promotions: [],
          createdAt: '2026-07-28T00:00:00.000Z',
        },
      },
    }
    const resultWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [...workflow.nodes, resultNode],
      edges: [
        {
          id: 'edge-legacy-result',
          sourceNodeId: resultNode.id,
          sourceHandle: 'image',
          targetNodeId: 'image-node',
          targetHandle: 'referenceImages',
          order: 0,
        },
      ],
    }
    const host = await createHost({ getWorkflow: async () => resultWorkflow })
    const executor = new TestExecutor('image', false, ['image'])
    host.registerExecutor(executor)

    const accepted = await host.start({
      ...startCommand('image', 'command-legacy-result'),
      inputSnapshot: {
        prompt: 'generate image',
        mode: {
          type: 'image_to_image',
          input: {
            kind: 'asset',
            origin: 'legacy_static_asset',
            assetId: 'legacy-artifact',
            contentIdentity: `sha256:${contentHash}`,
            contentHash,
          },
        },
      },
    })
    await host.waitForRun(accepted.id)

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: {
        references: [
          {
            source: { kind: 'asset', assetId: 'legacy-artifact' },
            origin: 'legacy_static_asset',
            role: 'legacy_result',
            order: 0,
            contentIdentity: `sha256:${contentHash}`,
            contentHash,
          },
        ],
        invocationInputs: [],
      },
    })
  })

  it('rejects a missing catalog model before entering the paid submit window', async () => {
    const host = await createHost({ getRuntimeCatalog: async () => emptyRuntimeCatalog() })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)

    await expect(host.start(startCommand('image', 'command-missing-model'))).rejects.toMatchObject({
      code: 'model_unconfigured',
    })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it('starts a graph-authored video through a UUID catalog provider while retaining the legacy provider field', async () => {
    const providerId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    const modelConfigId = '11111111-2222-4333-8444-555555555555'
    const workflow = createPrimaryWorkflow('dynamic-video-provider', '2026-08-04T00:00:00.000Z')
    const configuredWorkflow: WorkflowDocument = {
      ...workflow,
      revision: 13,
      nodes: workflow.nodes.map((node) =>
        node.type === 'prompt'
          ? { ...node, data: { ...node.data, text: 'A black Shiba Inu runs across the desert.' } }
          : node.type === 'video_generation'
            ? {
                ...node,
                data: {
                  ...node.data,
                  provider: 'hoodmagic' as const,
                  model: 'doubao-seedance-2-0-fast-260128',
                  modelConfigId,
                  resolution: '480p' as const,
                },
              }
            : node,
      ),
    }
    const host = await createHost({
      getWorkflow: async () => configuredWorkflow,
      getRuntimeCatalog: async () =>
        runtimeCatalog([
          {
            providerId,
            connectionId: 'video-connection',
            model: {
              id: modelConfigId,
              providerConnectionId: 'video-connection',
              mediaKind: 'video',
              label: 'Seedance 2.0 Fast',
              upstreamModel: 'doubao-seedance-2-0-fast-260128',
              adapterId: 'volcengine.seedance',
              contractVersion: 1,
              capabilitySchemaId: 'capability.volcengine.seedance.v1',
              capabilityValues: {
                supportedResolutions: ['480p', '720p'],
                supportedRatios: ['16:9'],
                durationMin: 4,
                durationMax: 15,
                supportsAudio: true,
                supportsWebSearch: true,
                supportsLastFrame: true,
              },
              enabled: true,
              buildStatus: { state: 'supported' },
              configurationStatus: { state: 'complete' },
              connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' },
              runtimeReadiness: { state: 'ready' },
            },
          },
        ]),
    })
    const executor = new TestExecutor('video', false, ['image', 'video', 'audio'])
    host.registerExecutor(executor)

    const captureIdentity = { commandId: 'auxiliary-capture-only', workflowId: configuredWorkflow.id, nodeId: 'video-1', expectedNodeRevision: configuredWorkflow.revision }
    const captured = await host.captureMainAuthoredVideoCommand(captureIdentity)
    expect(captured.inputSnapshot.prompt).toBe('A black Shiba Inu runs across the desert.')
    expect(captured.configurationSnapshot.modelConfigId).toBe(modelConfigId)
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
    expect(host.getActiveExecutionRunIds()).toHaveLength(0)
    await expect(host.captureMainAuthoredVideoCommand({ ...captureIdentity, expectedNodeRevision: 12 })).rejects.toThrow('stale')

    const accepted = await host.startMainAuthoredVideo({
      commandId: 'command-dynamic-video-provider',
      workflowId: configuredWorkflow.id,
      nodeId: 'video-1',
      expectedNodeRevision: configuredWorkflow.revision,
    })
    await host.waitForRun(accepted.id)

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'succeeded',
      mediaKind: 'video',
      graphSnapshot: {
        model: {
          providerId,
          modelId: 'doubao-seedance-2-0-fast-260128',
          modelConfigId,
        },
      },
    })
    expect(executor.prepare).toHaveBeenCalledTimes(1)
    expect(executor.submit).toHaveBeenCalledTimes(1)
  })

  it('never compiles ordinary auxiliary context from live or retained storyboard recipes', async () => {
    const base = createPrimaryWorkflow('context-shot')
    for (const kind of ['live', 'retained'] as const) {
      const workflow: WorkflowDocument = {
        ...base,
        nodes: base.nodes.map(node => node.type === 'video_generation' && kind === 'retained' ? { ...node, data: { ...node.data, storyboardInput: { overrides: {}, retainedSnapshotId: 'snapshot-one' } } } : node),
        edges: kind === 'live' ? [{ id: 'shot-edge', sourceNodeId: 'board', sourceHandle: 'shot:one', targetNodeId: 'video-1', targetHandle: 'shotInput', order: 0 }] : [],
      }
      const host = await createHost({ getWorkflow: async () => workflow })
      await expect(host.captureMainAuthoredVideoCommand({ commandId: 'context-' + kind, workflowId: workflow.id, nodeId: 'video-1', expectedNodeRevision: workflow.revision })).rejects.toThrow('storyboard-bound')
      expect(host.getActiveExecutionRunIds()).toHaveLength(0)
      await host.dispose()
    }
  })

  it('rejects renderer capability flags that differ from the exact configured catalog model', async () => {
    const host = await createHost({
      getRuntimeCatalog: async () =>
        runtimeCatalog([
          {
            providerId: 'provider-1',
            connectionId: 'image-connection',
            model: {
              id: 'image-model',
              providerConnectionId: 'image-connection',
              mediaKind: 'image',
              label: 'Image',
              upstreamModel: 'image-model',
              adapterId: 'openai.images',
              contractVersion: 1,
              capabilitySchemaId: 'capability.openai.images.v1',
              capabilityValues: {
                textToImage: true,
                referenceImage: true,
                maskedEdit: false,
              },
              enabled: true,
              buildStatus: { state: 'supported' },
              configurationStatus: { state: 'complete' },
              connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' },
              runtimeReadiness: { state: 'ready' },
            },
          },
        ]),
    })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)

    await expect(host.start(startCommand('image', 'command-capability-tamper'))).rejects.toMatchObject({
      code: 'snapshot_mismatch',
    })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it('reports an unexpected acceptance-time catalog failure without accepting or submitting', async () => {
    const catalogFailure = Object.assign(new Error('Catalog unavailable.'), {
      code: 'catalog_unavailable',
    })
    const host = await createHost({
      getRuntimeCatalog: async () => Promise.reject(catalogFailure),
    })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)

    await expect(host.start(startCommand('image', 'command-catalog-error'))).rejects.toBe(catalogFailure)
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it('rejects a missing upstream artifact before acceptance', async () => {
    const workflow = workflowFixture()
    const source = {
      id: 'source-image',
      type: 'image_generation' as const,
      position: { x: 0, y: 240 },
      data: {
        label: 'Source image',
        prompt: 'source prompt',
        providerProfileId: 'provider-1',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'auto' as const,
        outputFormat: 'png' as const,
        count: 1,
      },
    }
    const host = await createHost({
      getWorkflow: async () => ({
        ...workflow,
        nodes: [...workflow.nodes, source],
        edges: [
          {
            id: 'edge-missing-artifact',
            sourceNodeId: source.id,
            sourceHandle: 'image',
            targetNodeId: 'image-node',
            targetHandle: 'referenceImages',
            order: 0,
            binding: { mode: 'follow_active', sourceNodeId: source.id },
          },
        ],
      }),
    })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)

    await expect(host.start(startCommand('image', 'command-missing-artifact'))).rejects.toMatchObject({
      code: 'upstream_selection_missing',
    })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it('rejects a persisted graph cycle before acceptance', async () => {
    const workflow = workflowFixture()
    const source = {
      id: 'source-text',
      type: 'text_generation' as const,
      position: { x: 0, y: 240 },
      data: {
        label: 'Source text',
        prompt: 'source prompt',
        providerId: 'provider-1',
        model: 'text-model',
        temperature: 0.4,
        maxTokens: 100,
      },
    }
    const host = await createHost({
      getWorkflow: async () => ({
        ...workflow,
        nodes: [...workflow.nodes, source],
        edges: [
          {
            id: 'edge-source-target',
            sourceNodeId: source.id,
            sourceHandle: 'text',
            targetNodeId: 'text-node',
            targetHandle: 'prompt',
            order: 0,
            binding: { mode: 'follow_active', sourceNodeId: source.id },
          },
          {
            id: 'edge-target-source',
            sourceNodeId: 'text-node',
            sourceHandle: 'text',
            targetNodeId: source.id,
            targetHandle: 'prompt',
            order: 0,
            binding: { mode: 'follow_active', sourceNodeId: 'text-node' },
          },
        ],
      }),
    })
    const executor = new TestExecutor('text')
    host.registerExecutor(executor)

    await expect(host.start(startCommand('text', 'command-cycle'))).rejects.toMatchObject({ code: 'cycle' })
    expect(executor.prepare).not.toHaveBeenCalled()
    expect(executor.submit).not.toHaveBeenCalled()
  })

  it('submits a valid persisted graph exactly once', async () => {
    const host = await createHost()
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)

    const accepted = await host.start(startCommand('image', 'command-valid-once'))
    await host.waitForRun(accepted.id)

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: {
        workflowRevision: 4,
        targetNodeId: 'image-node',
        outputMediaKind: 'image',
      },
    })
    expect(executor.prepare).toHaveBeenCalledTimes(1)
    expect(executor.submit).toHaveBeenCalledTimes(1)
  })

  it('uses the exact selected text artifact instead of mutable document text for a connected prompt edge', async () => {
    const base = workflowFixture()
    const documentText = 'This mutable document text must not become the generated prompt.'
    const workflow: WorkflowDocument = {
      ...base,
      nodes: base.nodes.map((node) =>
        node.id === 'text-node' && node.type === 'text_generation'
          ? { ...node, data: { ...node.data, documentText } }
          : node,
      ),
      edges: [
        {
          id: 'edge-text-image-prompt',
          sourceNodeId: 'text-node',
          sourceHandle: 'text',
          targetNodeId: 'image-node',
          targetHandle: 'prompt',
          order: 0,
          binding: { mode: 'follow_active', sourceNodeId: 'text-node' },
        },
      ],
    }
    const host = await createHost({ getWorkflow: async () => workflow })
    const textExecutor = new TestExecutor('text')
    const imageExecutor = new TestExecutor('image')
    host.registerExecutor(textExecutor)
    host.registerExecutor(imageExecutor)

    const text = await host.start(startCommand('text', 'command-connected-text-source'))
    await host.waitForRun(text.id)
    const selectedTextArtifact = (await host.queries.getArtifacts(text.id))[0]
    expect(selectedTextArtifact).toBeDefined()
    if (!selectedTextArtifact || selectedTextArtifact.locator.kind !== 'inline_text') return
    const image = await host.start({
      ...startCommand('image', 'command-connected-text-target'),
      inputSnapshot: { prompt: 'generated text', mode: { type: 'text_to_image' } },
    })
    await host.waitForRun(image.id)

    await expect(host.queries.getRun(image.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: {
        prompt: {
          sourceNodeId: 'text-node',
          runId: text.id,
          artifactId: selectedTextArtifact.id,
          contentIdentity: selectedTextArtifact.contentIdentity,
          text: selectedTextArtifact.locator.text,
        },
      },
    })
    expect(textExecutor.submit).toHaveBeenCalledTimes(1)
    expect(imageExecutor.submit).toHaveBeenCalledTimes(1)
  })

  it('does not let an unrelated workflow edit invalidate an already accepted graph snapshot', async () => {
    let workflow = workflowFixture()
    let releasePrepare: () => void = () => undefined
    const prepareBarrier = new Promise<void>((resolve) => {
      releasePrepare = resolve
    })
    const host = await createHost({ getWorkflow: async () => workflow })
    const executor = new TestExecutor('image')
    executor.prepare.mockImplementationOnce(async () => {
      await prepareBarrier
      return Object.freeze({})
    })
    host.registerExecutor(executor)

    const accepted = await host.start(startCommand('image', 'command-workflow-edit'))
    workflow = { ...workflow, revision: 5, name: 'Edited after acceptance' }
    releasePrepare()
    await host.waitForRun(accepted.id)

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: { workflowRevision: 4 },
    })
    expect(executor.submit).toHaveBeenCalledTimes(1)
  })

  it('retries the accepted immutable graph snapshot after later graph edits', async () => {
    let workflow = workflowFixture()
    const host = await createHost({ getWorkflow: async () => workflow })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)
    const source = await host.start(startCommand('image', 'command-retry-source'))
    await host.waitForRun(source.id)
    workflow = {
      ...workflow,
      revision: 5,
      nodes: workflow.nodes.map((node) =>
        node.id === 'image-node' && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, prompt: 'new graph prompt' } }
          : node,
      ),
    }

    const retry = await host.retry({
      type: 'retry_generation',
      commandId: 'command-retry-same-snapshot',
      sourceRunId: source.id,
      mode: 'same_snapshot',
    })
    await host.waitForRun(retry.id)

    await expect(host.queries.getRun(retry.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: { workflowRevision: 4, prompt: { text: 'generate image' } },
    })
    expect(retry.graphSnapshot).toEqual(source.graphSnapshot)
    expect(executor.submit).toHaveBeenCalledTimes(2)
  })

  it('compiles a new graph snapshot for an explicit current-configuration retry', async () => {
    let workflow = workflowFixture()
    const host = await createHost({ getWorkflow: async () => workflow })
    const executor = new TestExecutor('image')
    host.registerExecutor(executor)
    const source = await host.start(startCommand('image', 'command-current-source'))
    await host.waitForRun(source.id)
    workflow = {
      ...workflow,
      revision: 5,
      nodes: workflow.nodes.map((node) =>
        node.id === 'image-node' && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, prompt: 'current graph prompt' } }
          : node,
      ),
    }

    const retry = await host.retry({
      type: 'retry_generation',
      commandId: 'command-retry-current',
      sourceRunId: source.id,
      mode: 'current_node_configuration',
      inputSnapshot: { prompt: 'current graph prompt', mode: { type: 'text_to_image' } },
      configurationSnapshot: {
        providerProfileId: 'provider-1',
        modelConfigId: 'image-model',
        ...imageRuntimeBinding,
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        capabilities: {
          text_to_image: true,
          image_to_image: true,
          edit: true,
          variation: false,
        },
      },
      expectedNodeRevision: 5,
    })
    await host.waitForRun(retry.id)

    await expect(host.queries.getRun(retry.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: { workflowRevision: 5, prompt: { text: 'current graph prompt' } },
    })
    expect(executor.submit).toHaveBeenCalledTimes(2)
  })

  it('keeps accepted reference A when the active selection changes to B during preparation', async () => {
    const workflow = workflowWithImageReference()
    let releaseTargetPrepare: () => void = () => undefined
    const targetPrepareBarrier = new Promise<void>((resolve) => {
      releaseTargetPrepare = resolve
    })
    const host = await createHost({ getWorkflow: async () => workflow })
    const executor = new TestExecutor('image', false, ['image'])
    executor.prepare.mockImplementation(async (context) => {
      if (context.run.nodeId === 'image-node') await targetPrepareBarrier
      return Object.freeze({})
    })
    host.registerExecutor(executor)

    const sourceA = await host.start(imageNodeCommand('command-source-a', 'source-image', 'source image'))
    await host.waitForRun(sourceA.id)
    const artifactA = (await host.queries.getArtifacts(sourceA.id))[0]
    expect(artifactA).toBeDefined()
    if (!artifactA) return
    const target = await host.start(imageNodeCommand('command-target-a', 'image-node', 'generate image', artifactA))
    const sourceB = await host.start(imageNodeCommand('command-source-b', 'source-image', 'source image'))
    await host.waitForRun(sourceB.id)
    releaseTargetPrepare()
    await host.waitForRun(target.id)

    await expect(host.queries.getRun(target.id)).resolves.toMatchObject({
      status: 'succeeded',
      graphSnapshot: {
        references: [
          {
            artifactId: artifactA.id,
            runId: sourceA.id,
            contentIdentity: artifactA.contentIdentity,
          },
        ],
      },
    })
    await expect(host.queries.getSelection(workflow.id, 'source-image')).resolves.toMatchObject({
      runId: sourceB.id,
    })
    expect(executor.submit).toHaveBeenCalledTimes(3)
  })

  it('fails closed when an accepted generated artifact loses its ready public link before submit', async () => {
    const workflow = workflowWithImageReference()
    let releaseTargetPrepare: () => void = () => undefined
    const targetPrepareBarrier = new Promise<void>((resolve) => {
      releaseTargetPrepare = resolve
    })
    const host = await createHost({ getWorkflow: async () => workflow })
    const executor = new TestExecutor('image', false, ['image'], providerArtifactFor(true))
    executor.prepare.mockImplementation(async (context) => {
      if (context.run.nodeId === 'image-node') await targetPrepareBarrier
      return Object.freeze({})
    })
    host.registerExecutor(executor)

    const source = await host.start(imageNodeCommand('command-provider-source', 'source-image', 'source image'))
    await host.waitForRun(source.id)
    const artifact = (await host.queries.getArtifacts(source.id))[0]
    expect(artifact?.remoteAssetLinks?.[0]).toBeDefined()
    if (!artifact?.remoteAssetLinks?.[0]) return
    const target = await host.start(
      imageNodeCommand('command-provider-target', 'image-node', 'generate image', artifact),
    )
    const readyLink = artifact.remoteAssetLinks[0]
    await host.upsertRemoteAssetLink(
      artifact.workflowId,
      artifact.runId,
      artifact.id,
      artifact.contentIdentity,
      readyLink.revision,
      {
        ...readyLink,
        status: 'failed',
        revision: readyLink.revision + 1,
        errorCode: 'public_link_expired',
        retryable: false,
        updatedAt: '2026-07-28T00:00:01.000Z',
      },
    )
    releaseTargetPrepare()
    await host.waitForRun(target.id)

    await expect(host.queries.getRun(target.id)).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'graph_validation_failed', providerCode: 'missing_artifact', retryable: false },
    })
    expect(executor.submit).toHaveBeenCalledTimes(1)
    expect(executor.discardPrepared).toHaveBeenCalledTimes(1)
  })

  it('rejects provider assets that have no ready public URL', async () => {
    const workflow = workflowWithImageReference()
    const host = await createHost({ getWorkflow: async () => workflow })
    const executor = new TestExecutor('image', false, ['image'], providerArtifactFor(false))
    host.registerExecutor(executor)

    const source = await host.start(imageNodeCommand('command-unlinked-source', 'source-image', 'source image'))
    await host.waitForRun(source.id)
    const artifact = (await host.queries.getArtifacts(source.id))[0]
    expect(artifact).toBeDefined()
    if (!artifact) return

    await expect(
      host.start(imageNodeCommand('command-unlinked-target', 'image-node', 'generate image', artifact)),
    ).rejects.toMatchObject({ code: 'stale_artifact' })
    expect(executor.submit).toHaveBeenCalledTimes(1)
  })

  it('runs text and image through one durable store and one ordered event stream', async () => {
    const host = await createHost()
    host.registerExecutor(new TestExecutor('text'))
    host.registerExecutor(new TestExecutor('image'))

    const text = await host.start(startCommand('text', 'command-text'))
    const image = await host.start(startCommand('image', 'command-image'))
    await host.waitForIdle()

    await expect(host.queries.getRun(text.id)).resolves.toMatchObject({ status: 'succeeded', mediaKind: 'text' })
    await expect(host.queries.getRun(image.id)).resolves.toMatchObject({ status: 'succeeded', mediaKind: 'image' })
    const events = await host.queries.readEvents(workflowFixture().id, 0, 100)
    expect(events.map((event) => event.workflowSequence)).toEqual(events.map((_event, index) => index + 1))
    expect(new Set(events.map((event) => event.runId))).toEqual(new Set([text.id, image.id]))
    expect(host.inFlightDiagnostics()).toMatchObject({
      activeCount: 0,
      cancellationSignalCount: 0,
      orphanCount: 0,
    })
  })

  it('does not lose nested async reconcile scheduling and never resubmits', async () => {
    const host = await createHost()
    const executor = new TestExecutor('image', true)
    executor.submit.mockImplementationOnce(async () => ({
      disposition: 'provider_accepted',
      provider: 'provider-1',
      accountScope: 'account-1',
      providerTaskId: 'task-1',
    }))
    executor.reconcile
      .mockResolvedValueOnce({ status: 'queued' })
      .mockImplementationOnce(async (run) => ({ status: 'provider_succeeded', artifacts: [artifactFor(run)] }))
    host.registerExecutor(executor)

    const accepted = await host.start(startCommand('image', 'command-async-image'))
    await host.waitForRun(accepted.id)

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'succeeded',
      providerBinding: { providerTaskId: 'task-1' },
    })
    expect(executor.submit).toHaveBeenCalledTimes(1)
    expect(executor.reconcile).toHaveBeenCalledTimes(2)
  })

  it('freezes executor and recovery-hook registration at the single recovery boundary', async () => {
    const host = await createHost()
    const executor = new TestExecutor('text')
    const hook = vi.fn(async () => undefined)
    host.registerExecutor(executor)
    host.registerPreRecoveryHook(hook)
    expect(() => host.registerExecutor(new TestExecutor('text'))).toThrow('already registered')

    const [first, second] = await Promise.all([host.recoverOnStartup(), host.recoverOnStartup()])

    expect(first).toBe(second)
    expect(hook).toHaveBeenCalledTimes(1)
    expect(() => host.registerExecutor(new TestExecutor('image'))).toThrow('registration is closed')
    expect(() => host.registerPreRecoveryHook(async () => undefined)).toThrow('registration is closed')
  })

  it('validates media-specific node ownership before persisting a run', async () => {
    const host = await createHost()
    host.registerExecutor(new TestExecutor('image'))

    await expect(host.start({ ...startCommand('image', 'command-wrong-node'), nodeId: 'text-node' })).rejects.toThrow(
      'image generation node not found',
    )
    expect(await host.queries.listNodeRuns(workflowFixture().id, 'text-node')).toMatchObject({ items: [] })
  })

  it('stops accepting work and drains active runs without issuing remote cancellation', async () => {
    const failures: Array<{ error: unknown; runId: string }> = []
    const host = await createHost({
      onExecutionError: (error, runId) => failures.push({ error, runId }),
    })
    const executor = new TestExecutor('image', true)
    executor.submit.mockImplementationOnce(async () => ({
      disposition: 'provider_accepted',
      provider: 'provider-1',
      accountScope: 'account-1',
      providerTaskId: 'task-active',
    }))
    executor.reconcile.mockImplementation(async (_run, context) => waitForCancellation(context))
    host.registerExecutor(executor)
    const accepted = await host.start(startCommand('image', 'command-active'))
    await vi.waitFor(() => expect(executor.reconcile).toHaveBeenCalledTimes(1))

    const firstDispose = host.dispose()
    const secondDispose = host.dispose()
    expect(firstDispose).toBe(secondDispose)
    await Promise.all([firstDispose, secondDispose])

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'queued',
      providerBinding: { providerTaskId: 'task-active' },
    })
    await expect(host.start(startCommand('image', 'command-after-dispose'))).rejects.toThrow('shutting down')
    await expect(
      host.cancel({
        type: 'cancel_generation',
        commandId: 'cancel-after-dispose',
        runId: accepted.id,
        reason: 'user',
      }),
    ).rejects.toThrow('shutting down')
    expect(executor.cancel).not.toHaveBeenCalled()
    expect(failures).toMatchObject([{ runId: accepted.id, error: { code: 'shutdown' } }])
    expect(host.inFlightDiagnostics()).toMatchObject({
      activeCount: 0,
      cancellationSignalCount: 0,
      orphanCount: 0,
    })
  })

  it('uses provider cancellation only for an explicit user cancel and releases its signal', async () => {
    const updates: GenerationRun[] = []
    const host = await createHost({ onRunUpdated: (run) => updates.push(run) })
    const listenerUpdates: GenerationRun[] = []
    const unsubscribe = host.registerRunUpdatedListener((run) => listenerUpdates.push(run))
    const executor = new TestExecutor('image', true)
    executor.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-1',
      accountScope: 'account-1',
      providerTaskId: 'task-user-cancel',
    })
    executor.reconcile.mockImplementation(async (_run, context) => waitForCancellation(context))
    host.registerExecutor(executor)
    const accepted = await host.start(startCommand('image', 'command-user-cancel'))
    await vi.waitFor(() => expect(executor.reconcile).toHaveBeenCalledTimes(1))

    const cancelled = await host.cancel({
      type: 'cancel_generation',
      commandId: 'cancel-command-1',
      runId: accepted.id,
      reason: 'user',
    })
    await host.waitForIdle()

    expect(cancelled.status).toBe('cancelled')
    expect(executor.cancel).toHaveBeenCalledTimes(1)
    expect(updates).toContainEqual(expect.objectContaining({ id: accepted.id, status: 'cancelled' }))
    expect(listenerUpdates).toContainEqual(expect.objectContaining({ id: accepted.id, status: 'cancelled' }))
    unsubscribe()
    expect(host.inFlightDiagnostics()).toMatchObject({
      activeCount: 0,
      cancellationSignalCount: 0,
      orphanCount: 0,
    })
  })

  it('bounds shutdown drain time and later releases an uncooperative worker', async () => {
    let releaseSubmit = (): void => undefined
    const submitGate = new Promise<void>((resolve) => {
      releaseSubmit = resolve
    })
    const failures: Array<{ error: unknown; runId: string }> = []
    const host = await createHost({
      shutdownDrainMs: 0,
      onExecutionError: (error, runId) => failures.push({ error, runId }),
    })
    const executor = new TestExecutor('image')
    executor.submit.mockImplementationOnce(async (_prepared, context) => {
      await submitGate
      return { disposition: 'completed', artifacts: [artifactFor(context.run)] }
    })
    host.registerExecutor(executor)
    const accepted = await host.start(startCommand('image', 'command-slow-shutdown'))
    await vi.waitFor(() => expect(executor.submit).toHaveBeenCalledTimes(1))

    await expect(host.dispose()).resolves.toEqual({ drained: false })

    expect(failures).toMatchObject([
      { runId: 'shutdown', error: { message: 'Generation runtime shutdown drain timed out.' } },
    ])
    expect(executor.cancel).not.toHaveBeenCalled()
    expect(host.inFlightDiagnostics()).toMatchObject({ activeCount: 1, cancellationSignalCount: 1 })

    releaseSubmit()
    await host.waitForIdle()
    // Revoked work may finish in the provider, but cannot publish success into
    // a disposed host. Recovery will inspect the unknown submission later.
    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'submitting', artifactIds: [] })
    await expect(host.queries.getArtifacts(accepted.id)).resolves.toEqual([])
    expect(failures).toContainEqual(
      expect.objectContaining({ runId: accepted.id, error: expect.objectContaining({ code: 'shutdown' }) }),
    )
    expect(host.inFlightDiagnostics()).toMatchObject({
      activeCount: 0,
      cancellationSignalCount: 0,
      orphanCount: 0,
    })
  })

  it('interrupts the normal reconcile delay within the shutdown drain boundary', async () => {
    const failures: unknown[] = []
    const host = await createHost({
      reconcileDelayMs: 1_000,
      delay: async () => new Promise<void>(() => undefined),
      shutdownDrainMs: 50,
      onExecutionError: (error) => failures.push(error),
    })
    const executor = new TestExecutor('image', true)
    executor.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-1',
      accountScope: 'account-1',
      providerTaskId: 'task-delayed-shutdown',
    })
    host.registerExecutor(executor)
    const accepted = await host.start(startCommand('image', 'command-delayed-shutdown'))
    await vi.waitFor(() => expect(executor.submit).toHaveBeenCalledTimes(1))
    await vi.waitFor(() =>
      expect(host.inFlightDiagnostics()).toMatchObject({
        activeCount: 1,
        queuedCount: 1,
        entries: [expect.objectContaining({ reason: 'reconcile' })],
      }),
    )

    await host.dispose()

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'queued',
      providerBinding: { providerTaskId: 'task-delayed-shutdown' },
    })
    expect(executor.reconcile).not.toHaveBeenCalled()
    expect(executor.cancel).not.toHaveBeenCalled()
    expect(failures).toEqual([])
    expect(host.inFlightDiagnostics()).toMatchObject({
      activeCount: 0,
      cancellationSignalCount: 0,
      orphanCount: 0,
    })
  })

  it('cleans cancellation signals when execution throws', async () => {
    const host = await createHost()
    const executor = new TestExecutor('image')
    executor.prepare.mockRejectedValueOnce(new Error('prepare failed'))
    host.registerExecutor(executor)

    const accepted = await host.start(startCommand('image', 'command-prepare-failure'))
    await host.waitForRun(accepted.id)

    await expect(host.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'failed' })
    expect(host.inFlightDiagnostics()).toMatchObject({
      activeCount: 0,
      cancellationSignalCount: 0,
      orphanCount: 0,
    })
  })

  it('does not resume recovery after dispose wins a blocked pre-recovery hook race', async () => {
    let releaseHook = (): void => undefined
    const hookGate = new Promise<void>((resolve) => {
      releaseHook = resolve
    })
    const host = await createHost()
    const hook = vi.fn(async () => hookGate)
    host.registerPreRecoveryHook(hook)
    const recovery = host.recoverOnStartup()
    await vi.waitFor(() => expect(hook).toHaveBeenCalledTimes(1))

    await host.dispose()
    releaseHook()

    await expect(recovery).rejects.toThrow('shutting down')
    await expect(host.recoverOnStartup()).rejects.toThrow('shutting down')
    expect(host.inFlightDiagnostics()).toMatchObject({
      activeCount: 0,
      cancellationSignalCount: 0,
      orphanCount: 0,
    })
  })

  it('allows an explicit recovery retry after a transient hook failure', async () => {
    const host = await createHost()
    const hook = vi
      .fn()
      .mockRejectedValueOnce(new Error('migration temporarily unavailable'))
      .mockResolvedValueOnce(undefined)
    host.registerPreRecoveryHook(hook)

    await expect(host.recoverOnStartup()).rejects.toThrow('temporarily unavailable')
    await expect(host.recoverOnStartup()).resolves.toEqual([])

    expect(hook).toHaveBeenCalledTimes(2)
  })

  it('recovers a provider-bound queued run after a shutdown restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-restart-'))
    temporaryDirectories.push(directory)
    const firstHost = createHostAt(directory)
    const firstExecutor = new TestExecutor('image', true)
    firstExecutor.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-1',
      accountScope: 'account-1',
      providerTaskId: 'task-restart',
    })
    firstExecutor.reconcile.mockImplementation(async (_run, context) => waitForCancellation(context))
    firstHost.registerExecutor(firstExecutor)
    const accepted = await firstHost.start(startCommand('image', 'command-restart'))
    await vi.waitFor(() => expect(firstExecutor.reconcile).toHaveBeenCalledTimes(1))
    await firstHost.dispose()

    const secondHost = createHostAt(directory)
    const secondExecutor = new TestExecutor('image', true)
    secondExecutor.reconcile.mockImplementationOnce(async (run) => ({
      status: 'provider_succeeded',
      artifacts: [artifactFor(run)],
    }))
    secondHost.registerExecutor(secondExecutor)

    const recovery = await secondHost.recoverOnStartup()
    expect(recovery).toMatchObject([
      {
        run: { id: accepted.id, status: 'queued', providerBinding: { providerTaskId: 'task-restart' } },
        action: 'reconcile_provider',
        scheduled: true,
      },
    ])
    await secondHost.waitForIdle()
    await expect(secondHost.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'succeeded' })
    expect(secondHost.inFlightDiagnostics()).toMatchObject({
      activeCount: 0,
      cancellationSignalCount: 0,
      orphanCount: 0,
    })
  })

  it('allows only one of two runtime owners to reconcile an unexpired leased run', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-lease-race-'))
    temporaryDirectories.push(directory)
    const now = () => '2026-07-28T00:00:00.000Z'
    let releaseFirst = (): void => undefined
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const firstHost = createHostAt(directory, {
      now,
      executionLeaseOwnerId: 'host-a',
      executionLeaseDurationMs: 1_000,
      executionLeaseRenewIntervalMs: 500,
    })
    const firstExecutor = new TestExecutor('image', true)
    firstExecutor.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-1',
      accountScope: 'account-1',
      providerTaskId: 'task-lease-race',
    })
    firstExecutor.reconcile.mockImplementationOnce(async (run) => {
      await firstGate
      return { status: 'provider_succeeded', artifacts: [artifactFor(run)] }
    })
    firstHost.registerExecutor(firstExecutor)
    const accepted = await firstHost.start(startCommand('image', 'command-lease-race'))
    await vi.waitFor(() => expect(firstExecutor.reconcile).toHaveBeenCalledTimes(1))

    let releaseLeaseRetry = (): void => undefined
    const leaseRetryGate = new Promise<void>((resolve) => {
      releaseLeaseRetry = resolve
    })
    const secondHost = createHostAt(directory, {
      now,
      executionLeaseOwnerId: 'host-b',
      executionLeaseDurationMs: 1_000,
      executionLeaseRenewIntervalMs: 500,
      delay: async () => leaseRetryGate,
    })
    const secondExecutor = new TestExecutor('image', true)
    secondHost.registerExecutor(secondExecutor)
    await secondHost.recoverOnStartup()
    await vi.waitFor(() => expect(secondHost.inFlightDiagnostics()).toMatchObject({ activeCount: 1, queuedCount: 1 }))

    expect(secondExecutor.reconcile).not.toHaveBeenCalled()
    expect(firstHost.inFlightDiagnostics().entries).toEqual([
      expect.objectContaining({ runId: accepted.id, leaseOwnerId: 'host-a' }),
    ])

    releaseFirst()
    await firstHost.waitForIdle()
    releaseLeaseRetry()
    await secondHost.waitForIdle()
    await expect(firstHost.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'succeeded' })
    expect(secondExecutor.reconcile).not.toHaveBeenCalled()
    await Promise.all([firstHost.dispose(), secondHost.dispose()])
  })

  it('takes over an expired crashed-owner lease and fences the stale owner release', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-lease-takeover-'))
    temporaryDirectories.push(directory)
    let currentTime = Date.parse('2026-07-28T00:00:00.000Z')
    const now = () => new Date(currentTime).toISOString()
    let releaseStale = (): void => undefined
    const staleGate = new Promise<void>((resolve) => {
      releaseStale = resolve
    })
    const staleFailures: Array<{ error: unknown; runId: string }> = []
    const firstHost = createHostAt(directory, {
      now,
      executionLeaseOwnerId: 'crashed-host',
      executionLeaseDurationMs: 1_000,
      executionLeaseRenewIntervalMs: 500,
      onExecutionError: (error, runId) => staleFailures.push({ error, runId }),
    })
    const firstExecutor = new TestExecutor('image', true)
    firstExecutor.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-1',
      accountScope: 'account-1',
      providerTaskId: 'task-lease-takeover',
    })
    firstExecutor.reconcile.mockImplementationOnce(async () => {
      await staleGate
      return { status: 'unknown' }
    })
    firstHost.registerExecutor(firstExecutor)
    const accepted = await firstHost.start(startCommand('image', 'command-lease-takeover'))
    await vi.waitFor(() => expect(firstExecutor.reconcile).toHaveBeenCalledTimes(1))

    currentTime += 1_000
    const takeoverHost = createHostAt(directory, {
      now,
      executionLeaseOwnerId: 'takeover-host',
      executionLeaseDurationMs: 1_000,
      executionLeaseRenewIntervalMs: 500,
    })
    const takeoverExecutor = new TestExecutor('image', true)
    takeoverExecutor.reconcile.mockImplementationOnce(async (run) => ({
      status: 'provider_succeeded',
      artifacts: [artifactFor(run)],
    }))
    takeoverHost.registerExecutor(takeoverExecutor)
    await takeoverHost.recoverOnStartup()
    await takeoverHost.waitForIdle()

    expect(takeoverExecutor.reconcile).toHaveBeenCalledTimes(1)
    await expect(takeoverHost.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'succeeded' })

    releaseStale()
    await firstHost.waitForIdle()
    // A real renewal tick can observe the fencing before the stale worker reaches its final release.
    expect(staleFailures).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          runId: accepted.id,
          error: expect.objectContaining({ message: expect.stringContaining('lost before release') }),
        }),
      ]),
    )
    expect(firstExecutor.reconcile).toHaveBeenCalledTimes(1)
    await Promise.all([firstHost.dispose(), takeoverHost.dispose()])
  })
})
