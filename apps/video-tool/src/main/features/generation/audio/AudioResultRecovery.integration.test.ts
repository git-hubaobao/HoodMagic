import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { BAILIAN_SYSTEM_VOICES } from './BailianSystemVoices'
import { AudioResultReceiptStore } from './AudioResultReceiptStore'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { MainProviderHttpTransportPolicy } from '../../../media/runtime/ProviderHttpTransportPolicy'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createDefaultProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import {
  createPrimaryWorkflow,
  type ProviderHttpClient,
  type ProviderStreamingHttpClient,
  ProviderTransportError,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { createMainProviderModelDiscoveryService } from '../../../bootstrap/MainProviderModelDiscoveryComposition'
import {
  createBuiltInModelSupportDescriptors,
  ModelSupportRegistry,
} from '../../../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../../../media/installations/ProviderInstallationService'
import {
  type CredentialBindingStore,
  MediaConfigurationV5Service,
  type ProviderConfigurationV5Catalog,
} from '../../../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistry } from '../../../media/registry/builtInProviderCapabilityRegistry'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { resolveGenerationCatalogCapability } from '../GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { AudioArtifactStore } from './AudioArtifactStore'
import { AudioGenerationRuntime } from './AudioGenerationRuntime'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { createAudioReferenceResolver } from './AudioReferenceResolver'
import { registerAudioGenerationRuntime } from './registerAudioGenerationRuntime'

const emptyCatalog = (): ProviderConfigurationV5Catalog => ({
  version: 5,
  providerProfiles: [],
  providerConnections: [],
  mediaModelConfigs: [],
  retiredModelBindings: [],
  defaults: {},
})

// Only the credential vault and HTTP boundary are synthetic. Installation, discovery,
// catalog compilation, Canvas commands, execution, artifact saving and restart are production services.
const buildConfiguration = async (directory: string) => {
  const path = join(directory, 'configuration.json')
  let data = (await readFile(path, 'utf8')
    .then(JSON.parse)
    .catch(() => ({
      providerConfigurationV5: emptyCatalog(),
      providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1(),
    }))) as {
    providerConfigurationV5: ProviderConfigurationV5Catalog
    providerModelDiscoveryV1: ReturnType<typeof createDefaultProviderModelDiscoveryV1>
  }
  const dataStore = {
    read: async () => structuredClone(data),
    transact: async (mutator: (current: typeof data) => typeof data | Promise<typeof data>) => {
      data = await mutator(structuredClone(data))
      await writeFile(path, JSON.stringify(data))
      return structuredClone(data)
    },
  }
  const credentialsPath = join(directory, 'synthetic-credentials.json')
  const credentials = (await readFile(credentialsPath, 'utf8')
    .then(JSON.parse)
    .catch(() => ({}))) as Record<string, { schema: string; values: Record<string, string> }>
  const credentialStore: CredentialBindingStore = {
    replaceBinding: async (id, schema, values) => {
      credentials[id] = {
        schema: schema.id,
        values: Object.fromEntries(
          Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
        ),
      }
      await writeFile(credentialsPath, JSON.stringify(credentials))
    },
    getBinding: async (id, schema) => {
      if (credentials[id]?.schema !== schema.id) throw new Error('credential schema mismatch')
      return credentials[id]?.values
    },
    bindingStatus: async (id, schema) => {
      const fields = schema.fields.map((field) => ({
        fieldKey: field.key,
        configured: credentials[id]?.schema === schema.id && Boolean(credentials[id]?.values[field.key]),
      }))
      const complete = schema.fields.every(
        (field) => !field.required || fields.find((item) => item.fieldKey === field.key)?.configured,
      )
      return { schemaId: schema.id, fields, complete, usable: complete }
    },
    deleteBinding: async (id) => {
      delete credentials[id]
      await writeFile(credentialsPath, JSON.stringify(credentials))
    },
  }
  const registry = createBuiltInProviderCapabilityRegistry()
  const service = new MediaConfigurationV5Service({
    registry,
    credentialStore,
    catalogStore: {
      read: async () => (await dataStore.read()).providerConfigurationV5,
      transact: async (mutator) =>
        (
          await dataStore.transact(async (current) => ({
            ...current,
            providerConfigurationV5: await mutator(current.providerConfigurationV5),
          }))
        ).providerConfigurationV5,
    },
  })
  const discovery = createMainProviderModelDiscoveryService({
    getDataStore: () => dataStore as never,
    getMediaConfigurationV5Service: () => service,
    registry,
    modelSupportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(registry.modelPresets.list())),
    createDefaultCatalog: emptyCatalog,
  })
  const installations = new ProviderInstallationService({
    mediaConfigurationV5Service: service,
    providerModelDiscoveryService: discovery,
  })
  return { service, installations, dataStore }
}

it.each([false, true])('durably recovers an OSS result after restart with one POST (placeholder WAV: %s)', async (placeholderWav) => {
  const root = join(process.cwd(), '..', '..', 'tmp')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'audio-result-recovery-'))
  const configuration = await buildConfiguration(directory)
  const { registryFingerprint } = await configuration.installations.listProviderDefinitions()
  const installation = await configuration.installations.upsertProviderInstallation({
    registryFingerprint,
    providerDefinitionId: 'bailian',
    connectionKind: 'official',
    connectionScope: 'bailian.audio',
    url: 'https://dashscope.aliyuncs.com/api/v1',
    apiKey: 'test-audio-only',
  })
  const preview = await configuration.installations.previewProviderModels({ providerInstallationId: installation.id })
  const selected = preview.items.find((item) => item.upstreamModel === 'qwen-audio-3.0-tts-flash')!
  const added = await configuration.installations.addSelectedProviderModels({
    registryFingerprint,
    providerInstallationId: installation.id,
    previewToken: preview.previewToken,
    selectedModelIds: [selected.id],
  })
  const model = added.models[0]!
  const binding = await configuration.service.resolveRuntimeBinding(model.id, 'audio')
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('audio-project', '2026-09-23T00:00:00.000Z'),
    revision: 1,
    nodes: [
      {
        id: 'audio-node',
        type: 'audio_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Audio',
          prompt: 'Hello',
          providerId: binding.providerProfileId,
          modelConfigId: model.id,
          model: model.upstreamModel,
          parameterState: { schemaId: 'bailian_speech_v1', values: { format: 'wav', voiceId: BAILIAN_SYSTEM_VOICES['qwen-audio-3.0-tts-flash']![0]!.value } },
        },
      },
    ],
    edges: [],
  }
  const wav = Buffer.alloc(30764)
  wav.write('RIFF')
  wav.writeUInt32LE(30756, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(24000, 24)
  wav.writeUInt32LE(48000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(30720, 40)
  for (let i = 0; i < 15360; i++)
    wav.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * 440) / 24000) * 8000), 44 + i * 2)
  const downloadedWav = Buffer.from(wav)
  if (placeholderWav) {
    downloadedWav.writeUInt32LE(2147483583, 4)
    downloadedWav.writeUInt32LE(2147483547, 40)
  }
  let posts = 0,
    downloads = 0,
    failing = true
  let blockDownload = false,
    downloadStarted = () => {},
    businessFailure = false
  let corruptWav = false
  const policy = new MainProviderHttpTransportPolicy({
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    fetchImpl: async (_url, init) => {
      if (init?.method === 'POST') {
        posts++
        if (businessFailure)
          return new Response(
            JSON.stringify({
              code: 'AccessDenied',
              message: 'private payload must not persist',
              request_id: 'safe-request-42',
            }),
            { status: 403, headers: { 'content-type': 'application/json' } },
          )
        return new Response(
          JSON.stringify({
            request_id: 'provider-safe-1',
            output: {
              finish_reason: 'stop',
              audio: {
                url: 'http://fixture.oss-cn-beijing.aliyuncs.com/result.wav?signature=private',
                expires_at: 4102444800,
              },
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        )
      }
      downloads++
      if (blockDownload) {
        downloadStarted()
        await new Promise<void>((_resolve, reject) => {
          if (init?.signal?.aborted) reject(new Error('aborted'))
          else init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
      }
      const audio = Buffer.from(downloadedWav)
      if (corruptWav) audio.writeUInt32LE(17, 4)
      return failing
        ? new Response('', { status: 503 })
        : new Response(audio, { headers: { 'content-type': 'audio/wav' } })
    },
  })
  const http = new FetchProviderHttpClient({ fetch: policy.fetch })
  const download = new FetchProviderHttpClient({ fetch: policy.fetchBailianAudioResult, maxRedirects: 0 })
  const key = randomBytes(32)
  const receiptCipher = {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
    },
    decryptString: (value: Buffer) => {
      const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
      cipher.setAuthTag(value.subarray(12, 28))
      return Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString('utf8')
    },
  }
  const build = () => {
    const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    const getWorkflow = async () => workflow
    const getRuntimeCatalog = () => configuration.service.listRuntimeCatalog()
    const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow, getRuntimeCatalog })
    const artifacts = new AudioArtifactStore(join(directory, 'audio'))
    const executor = registerAudioGenerationRuntime({
      host,
      artifactStore: artifacts,
      httpClient: http,
      downloadHttpClient: download,
      receiptCipher,
      resolveRuntimeBinding: (id) => configuration.service.resolveRuntimeBinding(id, 'audio'),
    })
    const application = new CanvasGenerationApplicationService({
      generationHost: host,
      preflight: new CanvasGenerationPreflightService({
        getWorkflow,
        bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
        resolveCatalogCapability: async (node) => resolveGenerationCatalogCapability(node, await getRuntimeCatalog()),
      }),
    })
    const runtime = new AudioGenerationRuntime({
      host,
      getWorkflow,
      resolveModel: async (id) =>
        audioAdapterModelFromRuntimeBinding(await configuration.service.resolveRuntimeBinding(id, 'audio')),
    })
    return { host, store, artifacts, application, runtime, executor }
  }
  let active = build()
  try {
    const source = await active.application.start({
      commandId: 'source',
      workflowId: workflow.id,
      nodeId: 'audio-node',
      expectedWorkflowRevision: 1,
    })
    await active.host.waitForRun(source.id)
    expect(await active.host.queries.requireRun(source.id)).toMatchObject({
      status: 'failed',
      error: { code: 'audio_result_download_failed', recoveryAvailable: true },
    })
    expect(posts).toBe(1)
    expect(downloads).toBe(1)
    await active.host.dispose()
    await active.store.close()
    active = build()
    await active.host.recoverOnStartup()
    failing = false
    const results = await Promise.all([
      active.runtime.recoverResult(source.id, 'recover-1'),
      active.runtime.recoverResult(source.id, 'recover-2'),
    ])
    expect(results[0]!.id).toBe(results[1]!.id)
    await active.host.waitForRun(results[0]!.id)
    const recovered = await active.host.queries.requireRun(results[0]!.id)
    expect(recovered.status).toBe('succeeded')
    expect(posts).toBe(1)
    expect(downloads).toBe(2)
    const artifact = (await active.host.queries.getArtifacts(recovered.id))[0]!
    expect(await readFile((await active.artifacts.resolve(artifact.id))!.filePath)).toEqual(wav)
    expect(JSON.stringify(recovered)).not.toContain('signature=private')
    expect((await active.runtime.recoverResult(source.id, 'recover-3')).id).toBe(recovered.id)
    // A second failed result becomes old while a newer result succeeds.
    failing = true
    const old = await active.application.start({
      commandId: 'old',
      workflowId: workflow.id,
      nodeId: 'audio-node',
      expectedWorkflowRevision: 1,
    })
    await active.host.waitForRun(old.id)
    failing = false
    const newer = await active.application.start({
      commandId: 'new',
      workflowId: workflow.id,
      nodeId: 'audio-node',
      expectedWorkflowRevision: 1,
    })
    await active.host.waitForRun(newer.id)
    const retry = await active.runtime.recoverResult(old.id, 'recover-old')
    await active.host.waitForRun(retry.id)
    expect((await active.host.queries.getSelection(workflow.id, 'audio-node'))?.runId).toBe(newer.id)
    const selectedNewer = (await active.host.queries.getSelection(workflow.id, 'audio-node'))!
    const pinned = await active.runtime.pinArtifact({
      commandId: 'pin-old',
      workflowId: workflow.id,
      nodeId: 'audio-node',
      runId: retry.id,
      artifactId: (await active.host.queries.getArtifacts(retry.id))[0]!.id,
      expectedSelectionRevision: selectedNewer.revision,
    })
    expect(
      (
        await active.runtime.resumeAutoSelection({
          commandId: 'auto-newest',
          workflowId: workflow.id,
          nodeId: 'audio-node',
          expectedSelectionRevision: pinned.revision,
        })
      ).runId,
    ).toBe(newer.id)
    expect(posts).toBe(3)
    // Download is durably cached before local save, so save recovery requires no new GET.
    const failSink = vi
      .spyOn(active.artifacts, 'createStagedSink')
      .mockRejectedValueOnce(new Error('private filesystem failure'))
    const saveFailed = await active.application.start({
      commandId: 'save-failed',
      workflowId: workflow.id,
      nodeId: 'audio-node',
      expectedWorkflowRevision: 1,
    })
    await active.host.waitForRun(saveFailed.id)
    failSink.mockRestore()
    expect(await active.host.queries.requireRun(saveFailed.id)).toMatchObject({
      status: 'failed',
      error: { code: 'audio_result_save_failed', recoveryAvailable: true },
    })
    const getsBeforeSaveRecovery = downloads
    await active.host.dispose()
    await active.store.close()
    active = build()
    await active.host.recoverOnStartup()
    failing = true
    const saveRecovered = await active.runtime.recoverResult(saveFailed.id, 'recover-save')
    await active.host.waitForRun(saveRecovered.id)
    expect(await active.host.queries.requireRun(saveRecovered.id)).toMatchObject({ status: 'succeeded' })
    expect(downloads).toBe(getsBeforeSaveRecovery)
    expect(posts).toBe(4)
    // Persist the exact crash boundary through reducers: result receipt exists,
    // run is still submitting, then restart schedules reconciliation only.
    const sourceSnapshot = await active.host.queries.requireRun(source.id)
    const now = new Date().toISOString()
    const crashed = createAcceptedGenerationRun(
      {
        type: 'start_generation',
        commandId: 'crash-command',
        workflowId: workflow.id,
        nodeId: 'audio-node',
        mediaKind: 'audio',
        inputSnapshot: sourceSnapshot.inputSnapshot,
        configurationSnapshot: sourceSnapshot.configurationSnapshot,
        graphSnapshot: sourceSnapshot.graphSnapshot!,
        submittedBy: 'user',
        expectedNodeRevision: 1,
      },
      100,
      { clock: { now: () => now }, ids: { nextId: () => 'crash-run' } },
    )
    await active.store.transact(workflow.id, async (uow) => {
      await uow.insertRun(crashed)
      let current = crashed
      for (const status of ['preparing', 'prepared', 'submitting'] as const)
        current = await uow.transitionRun(current.id, current.revision, { type: 'advance', status, at: now })
    })
    new AudioResultReceiptStore(join(directory, 'audio', 'private-results'), { cipher: receiptCipher }).put({
      runId: crashed.id,
      receivedAt: now,
      result: { mode: 'immediate', audio: downloadedWav, contentType: 'audio/wav', format: 'wav', subtitleAvailable: false },
    })
    await active.host.dispose()
    await active.store.close()
    active = build()
    await active.host.recoverOnStartup()
    await active.host.waitForRun(crashed.id)
    expect(await active.host.queries.requireRun(crashed.id)).toMatchObject({ status: 'succeeded' })
    expect(posts).toBe(4)
    expect(downloads).toBe(getsBeforeSaveRecovery)
    // Re-materializing after publication and receipt cleanup reuses the same manifest.
    const completed = await active.host.queries.requireRun(crashed.id)
    const materialized = await active.executor.materialize(completed, {
      clock: { now: () => now },
      ids: { nextId: () => 'never' },
      cancellation: { aborted: false, throwIfAborted() {} },
    })
    expect(materialized.map((item) => item.id)).toEqual(completed.artifactIds)
    const cancelSource = await active.application.start({
      commandId: 'cancel-source',
      workflowId: workflow.id,
      nodeId: 'audio-node',
      expectedWorkflowRevision: 1,
    })
    await active.host.waitForRun(cancelSource.id)
    blockDownload = true
    const started = new Promise<void>((resolve) => {
      downloadStarted = resolve
    })
    const cancelling = await active.runtime.recoverResult(cancelSource.id, 'cancel-recovery')
    await started
    await active.runtime.cancel(cancelling.id, 'cancel-click')
    await active.host.waitForRun(cancelling.id)
    expect(await active.host.queries.requireRun(cancelling.id)).toMatchObject({ status: 'cancelled' })
    blockDownload = false
    failing = false
    const afterCancel = await active.runtime.recoverResult(cancelling.id, 'resume-after-cancel')
    await active.host.waitForRun(afterCancel.id)
    expect(await active.host.queries.requireRun(afterCancel.id)).toMatchObject({ status: 'succeeded' })
    expect(posts).toBe(5)
    // Failure after the file commit keeps the original run finalizing and reuses its journal/artifact.
    const transact = active.store.transact.bind(active.store)
    let failPublication = true
    const transactionSpy = vi.spyOn(active.store, 'transact').mockImplementation((workflowId, operation) =>
      transact(workflowId, async (uow) =>
        operation({
          ...uow,
          putArtifacts: async (artifacts) => {
            if (failPublication) {
              failPublication = false
              throw new Error('publication interrupted')
            }
            return uow.putArtifacts(artifacts)
          },
        }),
      ),
    )
    const publication = await active.application.start({
      commandId: 'publication',
      workflowId: workflow.id,
      nodeId: 'audio-node',
      expectedWorkflowRevision: 1,
    })
    await active.host.waitForRun(publication.id)
    transactionSpy.mockRestore()
    expect(await active.host.queries.requireRun(publication.id)).toMatchObject({ status: 'succeeded' })
    expect(await active.host.queries.getArtifacts(publication.id)).toHaveLength(1)
    expect(posts).toBe(6)
    businessFailure = true
    const rejected = await active.application.start({
      commandId: 'business-failure',
      workflowId: workflow.id,
      nodeId: 'audio-node',
      expectedWorkflowRevision: 1,
    })
    await active.host.waitForRun(rejected.id)
    await active.host.dispose()
    await active.store.close()
    active = build()
    const rejectedAfterRestart = await active.host.queries.requireRun(rejected.id)
    expect(rejectedAfterRestart).toMatchObject({
      status: 'failed',
      error: {
        code: 'audio_provider_permission_denied',
        audioDiagnostic: {
          stage: 'response',
          providerBusinessCode: 'AccessDenied',
          httpStatus: 403,
          providerRequestId: 'safe-request-42',
        },
      },
    })
    expect(JSON.stringify(rejectedAfterRestart.error)).not.toContain('private payload')
    // Container failures have a closed, safe diagnostic code, distinct from
    // download/authorization errors, and keep that code after SQLite restart.
    businessFailure = false
    corruptWav = true
    const invalidAudio = await active.application.start({
      commandId: 'invalid-container', workflowId: workflow.id, nodeId: 'audio-node', expectedWorkflowRevision: 1,
    })
    await active.host.waitForRun(invalidAudio.id)
    await active.host.dispose()
    await active.store.close()
    active = build()
    const invalidAfterRestart = await active.host.queries.requireRun(invalidAudio.id)
    expect(invalidAfterRestart.error).toMatchObject({
      code: 'audio_result_invalid', recoveryAvailable: false,
      audioDiagnostic: {stage: 'validate_audio', containerCode: 'audio.wav_size_invalid'},
    })
    expect(JSON.stringify(invalidAfterRestart.error)).not.toMatch(/signature|private|fixture\.oss|test-audio-only/u)
    expect(await active.host.queries.getArtifacts(invalidAudio.id)).toEqual([])
    const postCountBeforeDeletedNode = posts
    workflow.nodes.splice(0)
    await expect(active.runtime.recoverResult(source.id, 'deleted-node-recovery')).rejects.toThrow(
      'Audio generation node not found',
    )
    expect(posts).toBe(postCountBeforeDeletedNode)
  } finally {
    await active.host.dispose()
    await active.store.close()
    await policy.dispose()
  }
})
