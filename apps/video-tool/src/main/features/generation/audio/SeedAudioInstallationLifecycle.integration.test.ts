import { createHash } from 'node:crypto'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { MainProviderHttpTransportPolicy } from '../../../media/runtime/ProviderHttpTransportPolicy'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import { encodeWorkflowMaterialMention } from '@hoodmagic/video-core'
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

const referenceWav = (sample: number): Buffer => {
  const rate = 24_000
  const wav = Buffer.alloc(44 + rate * 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(rate * 2, 40)
  for (let offset = 44; offset < wav.length; offset += 2) wav.writeInt16LE(sample, offset)
  return wav
}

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

it.each([
  ['seed', 1],
  ['seed', 3],
  ['qwen', 1],
  ['qwen', 3],
] as const)(
  'freezes %s speech roles through production policy, SQLite, reference resolver and restart (%s references)',
  async (vendor, referenceCount) => {
    const root = join(process.cwd(), '../../tmp')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'speech-reference-production-'))
    const configuration = await buildConfiguration(directory)
    const { registryFingerprint } = await configuration.installations.listProviderDefinitions()
    const installation = await configuration.installations.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: vendor === 'seed' ? 'volcengine' : 'bailian',
      connectionKind: 'official',
      connectionScope: vendor === 'seed' ? 'volcengine.seed-audio' : 'bailian.audio',
      url: vendor === 'seed' ? 'https://openspeech.bytedance.com' : 'https://dashscope.aliyuncs.com/api/v1',
      apiKey: 'synthetic-reference-key',
    })
    const upstream = vendor === 'seed' ? 'seed-audio-1.0' : 'qwen-audio-3.1-tts-next'
    const preview = await configuration.installations.previewProviderModels({ providerInstallationId: installation.id })
    const candidate = preview.items.find((item) => item.upstreamModel === upstream)!
    const added = await configuration.installations.addSelectedProviderModels({
      registryFingerprint,
      providerInstallationId: installation.id,
      previewToken: preview.previewToken,
      selectedModelIds: [candidate.id],
    })
    const model = added.models[0]!
    const binding = await configuration.service.resolveRuntimeBinding(model.id, 'audio')
    const uploaded = referenceWav(33)
    const uploadedPath = join(directory, 'uploaded.wav')
    await writeFile(uploadedPath, uploaded)
    const uploadedHash = createHash('sha256').update(uploaded).digest('hex')
    const nodeData = {
      label: 'Speech',
      prompt: 'Source',
      audioIntent: 'speech' as const,
      providerId: binding.providerProfileId,
      modelConfigId: model.id,
      model: upstream,
      parameterState: {
        schemaId: vendor === 'seed' ? 'volcengine_seed_audio_v1' : 'bailian_qwen_audio_v1',
        values: { format: 'wav' },
      },
    }
    const workflow: WorkflowDocument = {
      ...createPrimaryWorkflow('reference-project', new Date().toISOString()),
      revision: 1,
      nodes: [
        { id: 'source', type: 'audio_generation', position: { x: 0, y: 0 }, data: { ...nodeData } },
        { id: 'target', type: 'audio_generation', position: { x: 400, y: 0 }, data: { ...nodeData } },
        {
          id: 'uploaded',
          type: 'audio_asset',
          position: { x: 0, y: 300 },
          data: {
            assetId: 'uploaded',
            assetUrl: 'hoodmagic-media://asset/uploaded',
            name: 'Uploaded',
            status: 'Active',
            namespace: 'hoodmagic',
          },
        },
      ],
      edges: [],
    }
    const workflowPath = join(directory, 'workflow.json')
    const saveWorkflow = () => writeFile(workflowPath, JSON.stringify(workflow))
    await saveWorkflow()
    const getWorkflow = async () => JSON.parse(await readFile(workflowPath, 'utf8')) as WorkflowDocument
    type Payload = {
      input?: { text_prompt: string; references: { audio_data: string }[]; voice?: string }
      text_prompt?: string
      references?: { audio_data: string }[]
    }
    const requests: Payload[] = []
    const outputs: Buffer[] = []
    const policy = new MainProviderHttpTransportPolicy({
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetchImpl: async (url, init) => {
        if (init?.method === 'GET') {
          expect(new URL(String(url)).hostname).toBe('fixture.oss-cn-beijing.aliyuncs.com')
          expect([...new Headers(init.headers)]).toEqual([])
          return new Response(outputs.at(-1)!, { headers: { 'content-type': 'audio/wav' } })
        }
        expect(init?.method).toBe('POST')
        const payload = JSON.parse(String(init?.body)) as Payload
        requests.push(payload)
        const audio = referenceWav(requests.length)
        outputs.push(audio)
        if (vendor === 'seed') {
          expect(new Headers(init?.headers).get('X-Api-Key')).toBe('synthetic-reference-key')
          expect(String(url)).toBe('https://openspeech.bytedance.com/api/v3/tts/create')
          return new Response(JSON.stringify({ code: 0, audio: audio.toString('base64'), duration: 1 }), {
            headers: { 'content-type': 'application/json' },
          })
        }
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer synthetic-reference-key')
        expect(String(url)).toBe('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer')
        expect(payload.input?.voice).toBeUndefined()
        return new Response(
          JSON.stringify({
            output: {
              finish_reason: 'stop',
              audio: {
                url: 'https://fixture.oss-cn-beijing.aliyuncs.com/result.wav',
                duration: 1,
              },
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        )
      },
    })
    const build = () => {
      const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
      const getRuntimeCatalog = () => configuration.service.listRuntimeCatalog()
      const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow, getRuntimeCatalog })
      const artifacts = new AudioArtifactStore(join(directory, 'audio'))
      registerAudioGenerationRuntime({
        host,
        artifactStore: artifacts,
        httpClient: new FetchProviderHttpClient({ fetch: policy.fetch }),
        downloadHttpClient: new FetchProviderHttpClient({ fetch: policy.fetchBailianAudioResult, maxRedirects: 0 }),
        receiptCipher: {
          isEncryptionAvailable: () => true,
          encryptString: (value) => Buffer.from(value),
          decryptString: (value) => value.toString(),
        },
        resolveRuntimeBinding: (id) => configuration.service.resolveRuntimeBinding(id, 'audio'),
        resolveReferences: createAudioReferenceResolver({
          audioArtifactStore: artifacts,
          resolveLocalAsset: async (id) =>
            id === 'uploaded'
              ? {
                  mediaKind: 'audio',
                  filePath: uploadedPath,
                  mimeType: 'audio/wav',
                  contentHash: uploadedHash,
                  sizeBytes: uploaded.length,
                }
              : undefined,
          resolveGenerationArtifact: async ({ runId, artifactId }) =>
            (await host.queries.getArtifacts(runId)).find((item) => item.id === artifactId),
        }),
      })
      const application = new CanvasGenerationApplicationService({
        generationHost: host,
        preflight: new CanvasGenerationPreflightService({
          getWorkflow,
          bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
          resolveStaticAssetContentIdentity: async () => `sha256:${uploadedHash}`,
          resolveAssetMediaKind: async () => 'audio',
          resolveCatalogCapability: async (node) => resolveGenerationCatalogCapability(node, await getRuntimeCatalog()),
        }),
      })
      return { host, store, artifacts, application }
    }
    let active = build()
    const start = async (nodeId: string, commandId: string) => {
      const run = await active.application.start({
        commandId,
        workflowId: workflow.id,
        nodeId,
        expectedWorkflowRevision: workflow.revision,
      })
      await active.host.waitForRun(run.id)
      const completed = await active.host.queries.requireRun(run.id)
      expect(completed.status, JSON.stringify(completed.error)).toBe('succeeded')
      return run
    }
    try {
      const old = await start('source', 'source-old')
      const [oldArtifact] = await active.host.queries.getArtifacts(old.id)
      const current = await start('source', 'source-current')
      const [currentArtifact] = await active.host.queries.getArtifacts(current.id)
      for (let order = 0; order < referenceCount; order++) {
        const pinned = referenceCount === 3 && order === 0
        const upload = order === 1
        workflow.edges.push({
          id: `role-${order}`,
          sourceNodeId: upload ? 'uploaded' : 'source',
          sourceHandle: 'audio',
          targetNodeId: 'target',
          targetHandle: 'referenceAudios',
          order,
          ...(upload
            ? {}
            : {
                binding: pinned
                  ? { mode: 'pinned' as const, sourceNodeId: 'source', runId: old.id, artifactId: oldArtifact!.id }
                  : { mode: 'follow_active' as const, sourceNodeId: 'source' },
              }),
        })
      }
      const roles = workflow.edges.map((edge) => edge.id).reverse()
      const target = workflow.nodes.find((node) => node.id === 'target')!
      if (target.type !== 'audio_generation') throw new Error('Expected audio target')
      target.data.prompt = roles.map((id) => `${encodeWorkflowMaterialMention(`edge:${id}`)} says hello`).join(' then ')
      workflow.revision++
      await saveWorkflow()
      const run = await start('target', 'target-reference')
      const submitted = requests.at(-1)!
      const body = vendor === 'seed' ? submitted : submitted.input!
      const tag = vendor === 'seed' ? '@音频' : '@voice'
      expect(body.text_prompt).toBe(
        roles.map((id) => `${tag}${Number(id.split('-')[1]) + 1} says hello`).join(' then '),
      )
      const expectedAudio = referenceCount === 1 ? [outputs[1]!] : [outputs[0]!, uploaded, outputs[1]!]
      expect(
        body.references!.map((reference) =>
          Buffer.from(reference.audio_data.replace(/^data:audio\/wav;base64,/, ''), 'base64'),
        ),
      ).toEqual(expectedAudio)
      const frozen = await active.host.queries.requireRun(run.id)
      expect(JSON.stringify(frozen.inputSnapshot)).not.toContain('synthetic-reference-key')
      expect(JSON.stringify(frozen.inputSnapshot)).not.toContain('hoodmagic-media://')
      const [artifact] = await active.host.queries.getArtifacts(run.id)
      expect(await readFile((await active.artifacts.resolve(artifact!.id))!.filePath)).toEqual(outputs[2])
      await active.host.dispose()
      await active.store.close()
      active = build()
      await active.host.recoverOnStartup()
      expect((await active.host.queries.requireRun(run.id)).inputSnapshot).toEqual(frozen.inputSnapshot)
      expect((await active.host.queries.getArtifacts(run.id))[0]!.id).toBe(artifact!.id)
      expect(requests).toHaveLength(3)
      // Reorder connections while retaining role IDs in the prose. Main must
      // recompile ordinal syntax and reference bytes together, never swap voices.
      workflow.edges = workflow.edges.map((edge) => ({ ...edge, order: referenceCount - 1 - edge.order! }))
      workflow.revision++
      await saveWorkflow()
      await start('target', 'reordered-roles')
      const reordered = vendor === 'seed' ? requests.at(-1)! : requests.at(-1)!.input!
      expect(reordered.text_prompt).toBe(
        roles.map((id) => `${tag}${referenceCount - Number(id.split('-')[1])} says hello`).join(' then '),
      )
      expect(
        reordered.references!.map((reference) =>
          Buffer.from(reference.audio_data.replace(/^data:audio\/wav;base64,/, ''), 'base64'),
        ),
      ).toEqual([...expectedAudio].reverse())
      expect((await active.host.queries.requireRun(run.id)).inputSnapshot).toEqual(frozen.inputSnapshot)
      // Missing stable role IDs are rejected before a fresh paid request.
      workflow.edges.pop()
      workflow.revision++
      await saveWorkflow()
      await expect(
        active.application.start({
          commandId: 'deleted-role',
          workflowId: workflow.id,
          nodeId: 'target',
          expectedWorkflowRevision: workflow.revision,
        }),
      ).rejects.toBeDefined()
      expect(requests).toHaveLength(4)
      expect(currentArtifact!.id).not.toBe(oldArtifact!.id)
    } finally {
      await active.host.dispose()
      await active.store.close()
      await policy.dispose()
    }
  },
)

it.each([
  { scenario: 'success', status: 200, code: undefined },
  { scenario: 'image reference', status: 200, code: undefined },
  { scenario: 'audio references', status: 200, code: undefined },
  { scenario: 'invalid key', status: 401, code: 'audio_provider_auth_invalid' },
  // HTTP 403 is forbidden, not evidence of a bad API Key. Main retains
  // MODEL_UNAVAILABLE internally and projects a generic rejection to the run.
  { scenario: 'permission denied', status: 403, code: 'audio_provider_permission_denied' },
  { scenario: 'rate limited', status: 429, code: 'audio_provider_rate_limited' },
  { scenario: 'timeout', status: 408, code: 'audio_provider_timeout' },
  { scenario: 'bad base64', status: 200, code: 'audio_result_invalid' },
  { scenario: 'save failed', status: 200, code: 'audio_result_save_failed' },
])(
  'installs Ark/Seed independently, discovers and selects Seed, executes Canvas and restores $scenario',
  async ({ scenario, status, code }) => {
    const root = join(process.cwd(), '..', '..', 'tmp')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'seed-installation-lifecycle-'))
    let configuration = await buildConfiguration(directory)
    const { registryFingerprint } = await configuration.installations.listProviderDefinitions()
    const ark = await configuration.installations.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'volcengine',
      connectionKind: 'official',
      connectionScope: 'volcengine.ark-language-image-video',
      url: 'https://ark.cn-beijing.volces.com/api/v3',
      apiKey: 'synthetic-ark-only',
    })
    const seed = await configuration.installations.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'volcengine',
      connectionKind: 'official',
      connectionScope: 'volcengine.seed-audio',
      url: 'https://openspeech.bytedance.com',
      apiKey: 'synthetic-seed-only',
    })
    expect(seed.id).not.toBe(ark.id)
    const arkPreview = await configuration.installations.previewProviderModels({ providerInstallationId: ark.id })
    expect(arkPreview.items.some((item) => item.mediaKind === 'audio')).toBe(false)
    const seedPreview = await configuration.installations.previewProviderModels({ providerInstallationId: seed.id })
    expect(seedPreview.items).toHaveLength(1)
    expect(seedPreview.items[0]).toMatchObject({
      upstreamModel: 'seed-audio-1.0',
      mediaKind: 'audio',
      supportState: 'supported',
      alreadyAdded: false,
    })
    expect((await configuration.service.listRuntimeCatalog()).mediaModelConfigs).toHaveLength(0)
    const added = await configuration.installations.addSelectedProviderModels({
      registryFingerprint,
      providerInstallationId: seed.id,
      previewToken: seedPreview.previewToken,
      selectedModelIds: [seedPreview.items[0]!.id],
    })
    expect(added.addedCount).toBe(1)
    const model = added.models[0]!
    await configuration.installations.setDefaultManagedModel({
      registryFingerprint,
      mediaKind: 'audio',
      modelConfigId: model.id,
    })
    const binding = await configuration.service.resolveRuntimeBinding(model.id, 'audio')
    expect(binding).toMatchObject({
      adapterId: 'volcengine.seed-audio',
      endpointSchemaId: 'endpoint.volcengine-seed-audio-url.v1',
      endpointConfig: { baseUrl: 'https://openspeech.bytedance.com' },
      credentials: { apiKey: 'synthetic-seed-only' },
    })
    const stored = await configuration.dataStore.read()
    const seedConnection = stored.providerConfigurationV5.providerConnections.find(
      (item) => item.id === binding.providerConnectionId,
    )!
    expect(seedConnection.credentialSchemaId).toBe('credential.volcengine-seed-audio.v1')
    const arkConnections = stored.providerConfigurationV5.providerConnections.filter(
      (item) => item.id !== binding.providerConnectionId,
    )
    expect(arkConnections).toHaveLength(3)
    expect(arkConnections.every((item) => item.credentialBindingId !== seedConnection.credentialBindingId)).toBe(true)
    const workflowPath = join(directory, 'workflow.json')
    const workflow: WorkflowDocument = {
      ...createPrimaryWorkflow('seed-project', '2026-09-22T00:00:00.000Z'),
      revision: 1,
      nodes: [
        {
          id: 'seed-node',
          type: 'audio_generation',
          position: { x: 0, y: 0 },
          data: {
            label: 'Seed Audio',
            prompt: '清晨的鸟叫声',
            providerId: binding.providerProfileId,
            modelConfigId: model.id,
            model: 'seed-audio-1.0',
            parameterState: { schemaId: 'volcengine_seed_audio_v1', values: {} },
          },
        },
      ],
      edges: [],
    }
    const referenceKind =
      scenario === 'image reference' ? 'image' : scenario === 'audio references' ? 'audio' : undefined
    const referenceBytes =
      referenceKind === 'image'
        ? Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
            'base64',
          )
        : (() => {
            const bytes = Buffer.alloc(8044)
            bytes.write('RIFF')
            bytes.writeUInt32LE(8036, 4)
            bytes.write('WAVEfmt ', 8)
            bytes.writeUInt32LE(16, 16)
            bytes.writeUInt16LE(1, 20)
            bytes.writeUInt16LE(1, 22)
            bytes.writeUInt32LE(8000, 24)
            bytes.writeUInt32LE(8000, 28)
            bytes.writeUInt16LE(1, 32)
            bytes.writeUInt16LE(8, 34)
            bytes.write('data', 36)
            bytes.writeUInt32LE(8000, 40)
            return bytes
          })()
    const referencePath = join(directory, referenceKind === 'image' ? 'reference.png' : 'reference.wav')
    await writeFile(referencePath, referenceBytes)
    const referenceHash = createHash('sha256').update(referenceBytes).digest('hex')
    if (referenceKind) {
      for (let order = 0; order < (referenceKind === 'audio' ? 2 : 1); order++) {
        const id = `reference-${order}`
        workflow.nodes.push({
          id,
          type: referenceKind === 'audio' ? 'audio_asset' : 'image_asset',
          position: { x: 0, y: 200 },
          data: {
            assetId: id,
            assetUrl: `hoodmagic-media://asset/${id}`,
            name: id,
            status: 'Active',
            namespace: 'hoodmagic',
          },
        })
        workflow.edges.push({
          id: `edge-${order}`,
          sourceNodeId: id,
          sourceHandle: referenceKind,
          targetNodeId: 'seed-node',
          targetHandle: referenceKind === 'audio' ? 'referenceAudios' : 'referenceImages',
          order,
        })
      }
    }
    await writeFile(workflowPath, JSON.stringify(workflow))
    const getWorkflow = async () => JSON.parse(await readFile(workflowPath, 'utf8')) as WorkflowDocument
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(413).fill(0)])
    const request = vi.fn<ProviderHttpClient['request']>(async (input) => {
      expect(input.url.toString()).toBe('https://openspeech.bytedance.com/api/v3/tts/create')
      expect(input.headers).toMatchObject({ 'X-Api-Key': 'synthetic-seed-only' })
      expect(Object.keys(input.headers ?? {}).some((key) => key.toLowerCase() === 'authorization')).toBe(false)
      expect(JSON.parse(String(input.body))).toMatchObject({
        model: 'seed-audio-1.0',
        text_prompt: referenceKind === 'audio' ? '清晨的鸟叫声\n@音频1 @音频2' : '清晨的鸟叫声',
        audio_config: { format: 'mp3', sample_rate: 44100 },
      })
      if (referenceKind)
        expect(JSON.parse(String(input.body)).references).toEqual(
          Array(referenceKind === 'audio' ? 2 : 1).fill({
            [referenceKind === 'audio' ? 'audio_data' : 'image_data']: referenceBytes.toString('base64'),
          }),
        )
      if (scenario === 'timeout')
        throw new ProviderTransportError({
          code: 'PROVIDER_TIMEOUT',
          messageKey: 'audio.provider_timeout',
          retryable: true,
          correlationId: 'synthetic-timeout',
        })
      return {
        status,
        headers: { 'content-type': 'application/json' },
        elapsedMs: 1,
        body: Buffer.from(
          JSON.stringify({
            code: 0,
            message: 'OK',
            audio: scenario === 'bad base64' ? 'invalid!' : mp3.toString('base64'),
            duration: 0.026,
            original_duration: 0.026,
          }),
        ),
      }
    })
    const buildRuntime = () => {
      const getRuntimeCatalog = () => configuration.service.listRuntimeCatalog()
      const host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow, getRuntimeCatalog })
      const artifacts = new AudioArtifactStore(join(directory, 'audio'))
      if (scenario === 'save failed')
        vi.spyOn(artifacts, 'createStagedSink').mockRejectedValue(new Error('synthetic storage failure'))
      registerAudioGenerationRuntime({
        host,
        artifactStore: artifacts,
        httpClient: { request },
        resolveReferences: createAudioReferenceResolver({
          audioArtifactStore: artifacts,
          resolveLocalAsset: async () =>
            referenceKind
              ? {
                  mediaKind: referenceKind,
                  filePath: referencePath,
                  mimeType: referenceKind === 'image' ? 'image/png' : 'audio/wav',
                  contentHash: referenceHash,
                  sizeBytes: referenceBytes.length,
                }
              : undefined,
        }),
        resolveRuntimeBinding: (id) => configuration.service.resolveRuntimeBinding(id, 'audio'),
      })
      const application = new CanvasGenerationApplicationService({
        generationHost: host,
        preflight: new CanvasGenerationPreflightService({
          getWorkflow,
          bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
          resolveStaticAssetContentIdentity: async () => `sha256:${referenceHash}`,
          resolveAssetMediaKind: async () => referenceKind,
          resolveCatalogCapability: async (node) => resolveGenerationCatalogCapability(node, await getRuntimeCatalog()),
        }),
      })
      const runtime = new AudioGenerationRuntime({
        host,
        getWorkflow,
        resolveModel: async (id) =>
          audioAdapterModelFromRuntimeBinding(await configuration.service.resolveRuntimeBinding(id, 'audio')),
      })
      runtime.registerCanvasStart((identity) => application.start(identity))
      return { host, artifacts, application, runtime }
    }
    let active = buildRuntime()
    try {
      const identity = {
        commandId: 'seed-installed-start',
        workflowId: workflow.id,
        nodeId: 'seed-node',
        expectedWorkflowRevision: 1,
      }
      expect(
        await active.application.preflight({
          workflowId: workflow.id,
          nodeId: 'seed-node',
          expectedWorkflowRevision: 1,
        }),
      ).toMatchObject({ ok: true, diagnostics: [] })
      const run = await active.application.start(identity)
      await active.host.waitForRun(run.id)
      if (code) {
        const expectedProviderCode =
          scenario === 'invalid key'
            ? 'AUTH_INVALID'
            : scenario === 'permission denied'
              ? 'MODEL_UNAVAILABLE'
              : undefined
        expect(await active.host.queries.getRun(run.id)).toMatchObject(
          scenario === 'timeout'
            ? { status: 'submission_unknown' }
            : {
                status: 'failed',
                error: {
                  code,
                  retryable: false,
                  ...(expectedProviderCode ? { providerCode: expectedProviderCode } : {}),
                },
              },
        )
        expect(await active.host.queries.getArtifacts(run.id)).toEqual([])
        expect(request).toHaveBeenCalledTimes(1)
        await active.host.dispose()
        configuration = await buildConfiguration(directory)
        active = buildRuntime()
        const restored = await active.runtime.getNodeView(workflow.id, 'seed-node')
        expect(restored.runs).toEqual([
          expect.objectContaining(
            scenario === 'timeout'
              ? { status: 'submission_unknown' }
              : {
                  status: 'failed',
                  error: expect.objectContaining({
                    code,
                    ...(expectedProviderCode ? { providerCode: expectedProviderCode } : {}),
                  }),
                },
          ),
        ])
        expect(request).toHaveBeenCalledTimes(1)
        expect(restored.activeArtifact).toBeUndefined()
        expect((await getWorkflow()).nodes[0]?.data).toMatchObject({ prompt: '清晨的鸟叫声' })
        return
      }
      expect(await active.host.queries.getRun(run.id)).toMatchObject({ status: 'succeeded' })
      const view = await active.runtime.getNodeView(workflow.id, 'seed-node')
      expect(view.activeArtifact?.locator.kind).toBe('controlled_local')
      const artifact = await active.artifacts.resolve(view.activeArtifact!.id)
      expect(await readFile(artifact!.filePath)).toEqual(mp3)
      expect(JSON.stringify(view)).not.toContain('synthetic-seed-only')
      expect(request).toHaveBeenCalledTimes(1)
      await active.host.dispose()
      configuration = await buildConfiguration(directory)
      active = buildRuntime()
      const restored = await active.runtime.getNodeView(workflow.id, 'seed-node')
      expect(restored.activeArtifact?.id).toBe(view.activeArtifact?.id)
      expect((await configuration.service.listRuntimeCatalog()).defaults.defaultAudioModelId).toBe(model.id)
      expect((await configuration.service.resolveRuntimeBinding(model.id, 'audio')).credentials.apiKey).toBe(
        'synthetic-seed-only',
      )
      expect(
        (await configuration.dataStore.read()).providerConfigurationV5.providerConnections.filter(
          (item) => item.id !== binding.providerConnectionId,
        ),
      ).toEqual(arkConnections)
    } finally {
      await active.host.dispose()
    }
  },
)

it.each([
  {
    vendor: 'bailian',
    scope: 'bailian.audio',
    url: 'https://dashscope.aliyuncs.com/api/v1',
    upstream: 'qwen-audio-3.0-tts-plus',
    schema: 'bailian_speech_v1',
    voice: 'longanlingxin',
  },
  {
    vendor: 'bailian',
    scope: 'bailian.audio',
    url: 'https://dashscope.aliyuncs.com/api/v1',
    upstream: 'qwen-audio-3.1-tts-flash',
    schema: 'bailian_speech_v1',
    voice: 'longanhuan_v3.1',
  },
  {
    vendor: 'volcengine',
    scope: 'volcengine.seed-tts',
    url: 'https://openspeech.bytedance.com',
    upstream: 'seed-tts-2.0',
    schema: 'volcengine_seed_tts_v1',
    voice: 'zh_female_xiaohe_uranus_bigtts',
  },
] as const)(
  'persists $vendor $upstream Speech installation through production Canvas execution and result recovery',
  async ({ vendor, scope, url, upstream, schema, voice }) => {
    await mkdir(join(process.cwd(), '../../tmp/audio-speech-lifecycle'), { recursive: true })
    const directory = await mkdtemp(join(process.cwd(), '../../tmp/audio-speech-lifecycle/case-'))
    let configuration = await buildConfiguration(directory)
    const { registryFingerprint } = await configuration.installations.listProviderDefinitions()
    const installation = await configuration.installations.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: vendor,
      connectionKind: 'official',
      connectionScope: scope,
      url,
      apiKey: 'synthetic-speech-only',
    })
    const preview = await configuration.installations.previewProviderModels({ providerInstallationId: installation.id })
    const candidate = preview.items.find((item) => item.upstreamModel === upstream)!
    expect(candidate.supportState).toBe('supported')
    const added = await configuration.installations.addSelectedProviderModels({
      registryFingerprint,
      providerInstallationId: installation.id,
      previewToken: preview.previewToken,
      selectedModelIds: [candidate.id],
    })
    const model = added.models[0]!
    await configuration.installations.setDefaultManagedModel({
      registryFingerprint,
      mediaKind: 'audio',
      audioIntent: 'speech',
      modelConfigId: model.id,
    })
    const binding = await configuration.service.resolveRuntimeBinding(model.id, 'audio')
    const workflow: WorkflowDocument = {
      ...createPrimaryWorkflow('speech-project', '2026-09-23T00:00:00.000Z'),
      revision: 1,
      nodes: [
        {
          id: 'speech-node',
          type: 'audio_generation',
          position: { x: 0, y: 0 },
          data: {
            label: 'Speech',
            prompt: 'Hello world',
            providerId: binding.providerProfileId,
            modelConfigId: model.id,
            model: upstream,
            audioIntent: 'speech',
            parameterState: { schemaId: schema, values: { voiceId: voice, format: 'mp3' } },
          },
        },
      ],
      edges: [],
    }
    const path = join(directory, 'workflow.json')
    await writeFile(path, JSON.stringify(workflow))
    const getWorkflow = async () => JSON.parse(await readFile(path, 'utf8')) as WorkflowDocument
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(413).fill(0)])
    const request = vi.fn<ProviderHttpClient['request']>(async (input) => {
      expect(vendor).toBe('bailian')
      expect(input.url.toString()).toBe('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer')
      expect(input.headers).toMatchObject({ Authorization: 'Bearer synthetic-speech-only' })
      expect(JSON.parse(String(input.body))).toEqual({
        model: upstream,
        input: { text: 'Hello world', voice, format: 'mp3' },
      })
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        elapsedMs: 1,
        body: Buffer.from(
          JSON.stringify({
            output: {
              finish_reason: 'stop',
              audio: { url: 'https://fixture.oss-cn-beijing.aliyuncs.com/result.mp3', duration: 0.026 },
            },
          }),
        ),
      }
    })
    const download = vi.fn<ProviderHttpClient['request']>(async (input) => {
      expect(input.method).toBe('GET')
      expect(input.headers).toBeUndefined()
      return { status: 200, headers: { 'content-type': 'audio/mpeg' }, elapsedMs: 1, body: mp3 }
    })
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (input, sink) => {
      expect(vendor).toBe('volcengine')
      expect(input.url.toString()).toBe('https://openspeech.bytedance.com/api/v3/tts/unidirectional')
      expect(input.headers).toMatchObject({ 'X-Api-Key': 'synthetic-speech-only', 'X-Api-Resource-Id': 'seed-tts-2.0' })
      expect(JSON.parse(String(input.body))).toEqual({
        req_params: { text: 'Hello world', speaker: voice, audio_params: { format: 'mp3', sample_rate: 24000 } },
      })
      await sink.start?.({ status: 200, headers: { 'content-type': 'application/json' } })
      await sink.write(Buffer.from(JSON.stringify({ code: 0, data: mp3.toString('base64') }) + '\n'))
      await sink.close()
      return { status: 200, headers: {}, elapsedMs: 1, streamedBytes: mp3.length, body: new Uint8Array() }
    })
    const client: ProviderStreamingHttpClient = { request, stream }
    const create = () => {
      const getRuntimeCatalog = () => configuration.service.listRuntimeCatalog()
      const host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow, getRuntimeCatalog })
      const artifacts = new AudioArtifactStore(join(directory, 'audio'))
      registerAudioGenerationRuntime({
        host,
        artifactStore: artifacts,
        httpClient: client,
        downloadHttpClient: { request: download },
        receiptCipher: {
          isEncryptionAvailable: () => true,
          encryptString: (value) => Buffer.from(value),
          decryptString: (value) => value.toString('utf8'),
        },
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
      return { host, artifacts, application }
    }
    let active = create()
    try {
      const run = await active.application.start({
        commandId: 'speech-installed-start',
        workflowId: workflow.id,
        nodeId: 'speech-node',
        expectedWorkflowRevision: 1,
      })
      await active.host.waitForRun(run.id)
      expect(await active.host.queries.getRun(run.id)).toMatchObject({ status: 'succeeded' })
      const [artifact] = await active.host.queries.getArtifacts(run.id)
      expect(artifact).toBeDefined()
      expect(await readFile((await active.artifacts.resolve(artifact!.id))!.filePath)).toEqual(mp3)
      expect(request).toHaveBeenCalledTimes(vendor === 'bailian' ? 1 : 0)
      expect(download).toHaveBeenCalledTimes(vendor === 'bailian' ? 1 : 0)
      expect(stream).toHaveBeenCalledTimes(vendor === 'volcengine' ? 1 : 0)
      await active.host.dispose()
      configuration = await buildConfiguration(directory)
      active = create()
      expect((await active.host.queries.getArtifacts(run.id))[0]?.id).toBe(artifact!.id)
      expect((await configuration.service.resolveRuntimeBinding(model.id, 'audio')).credentials.apiKey).toBe(
        'synthetic-speech-only',
      )
      expect((await configuration.service.listRuntimeCatalog()).defaults.defaultSpeechModelId).toBe(model.id)
    } finally {
      await active.host.dispose()
    }
  },
)
it.each([
  ['fun-music-v1', 'description', false],
  ['fun-music-v1', 'lyrics', false],
  ['fun-music-v1', 'lyrics', true],
  ['fun-music-preview', 'description', false],
  ['fun-music-preview', 'lyrics', false],
  ['music-3.0', 'auto_lyrics', false],
  ['music-3.0', 'lyrics', false],
  ['music-3.0', 'description', true],
  ['music-2.6', 'auto_lyrics', false],
  ['music-2.6', 'lyrics', false],
  ['music-2.6', 'description', true],
] as const)(
  'materializes %s %s instrumental=%s through production policy and restores its safe access failure',
  async (upstream, mode, instrumental) => {
    const directory = await mkdtemp(join(process.cwd(), '../../tmp/music-production-'))
    const configuration = await buildConfiguration(directory)
    const minimax = upstream.startsWith('music-')
    const { registryFingerprint } = await configuration.installations.listProviderDefinitions()
    const installation = await configuration.installations.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: minimax ? 'minimax' : 'bailian',
      connectionKind: 'official',
      connectionScope: minimax ? 'minimax.music' : 'bailian.music',
      url: minimax ? 'https://api.minimax.cn/v1' : 'https://dashscope.aliyuncs.com/api/v1',
      apiKey: 'synthetic-music-key',
    })
    const preview = await configuration.installations.previewProviderModels({ providerInstallationId: installation.id })
    const candidate = preview.items.find((item) => item.upstreamModel === upstream)!
    const added = await configuration.installations.addSelectedProviderModels({
      registryFingerprint,
      providerInstallationId: installation.id,
      previewToken: preview.previewToken,
      selectedModelIds: [candidate.id],
    })
    const model = added.models[0]!
    const binding = await configuration.service.resolveRuntimeBinding(model.id, 'audio')
    const workflow: WorkflowDocument = {
      ...createPrimaryWorkflow('music-project', new Date().toISOString()),
      revision: 1,
      nodes: [
        {
          id: 'music',
          type: 'audio_generation',
          position: { x: 0, y: 0 },
          data: {
            label: 'Music',
            prompt: 'Quiet acoustic evening',
            audioIntent: 'music',
            providerId: binding.providerProfileId,
            modelConfigId: model.id,
            model: upstream,
            audioContent: { lyrics: 'A quiet evening by the sea', instrumental, musicInputMode: mode },
            parameterState: {
              schemaId: minimax ? 'minimax_music_v1' : 'bailian_fun_music_v1',
              values: { format: 'wav' },
            },
          },
        },
      ],
      edges: [],
    }
    const audio = referenceWav(4)
    const requests: Record<string, unknown>[] = []
    let denied = false,
      gets = 0
    const policy = new MainProviderHttpTransportPolicy({
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetchImpl: async (url, init) => {
        if (init?.method === 'GET') {
          gets++
          expect(new Headers(init.headers).has('authorization')).toBe(false)
          return new Response(audio, { headers: { 'content-type': 'audio/wav' } })
        }
        const body = JSON.parse(String(init?.body))
        requests.push(body)
        expect(String(url)).toBe(
          minimax
            ? 'https://api.minimax.cn/v1/music_generation'
            : 'https://dashscope.aliyuncs.com/api/v1/services/audio/music/generation',
        )
        if (denied)
          return new Response(
            JSON.stringify(
              minimax
                ? { base_resp: { status_code: 2153 }, trace_id: 'music-safe' }
                : { code: 'AccessDenied', request_id: 'music-safe' },
            ),
            { status: minimax ? 410 : 403, headers: { 'content-type': 'application/json' } },
          )
        return new Response(
          JSON.stringify(
            minimax
              ? { base_resp: { status_code: 0 }, data: { status: 2, audio: audio.toString('hex') } }
              : {
                  output: {
                    finish_reason: 'stop',
                    audio: { url: 'https://fixture.oss-cn-beijing.aliyuncs.com/music.wav' },
                  },
                },
          ),
          { headers: { 'content-type': 'application/json' } },
        )
      },
    })
    const build = () => {
      const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
      const getWorkflow = async () => workflow,
        getRuntimeCatalog = () => configuration.service.listRuntimeCatalog()
      const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow, getRuntimeCatalog })
      const artifacts = new AudioArtifactStore(join(directory, 'audio'))
      registerAudioGenerationRuntime({
        host,
        artifactStore: artifacts,
        httpClient: new FetchProviderHttpClient({ fetch: policy.fetch }),
        downloadHttpClient: new FetchProviderHttpClient({ fetch: policy.fetchBailianAudioResult, maxRedirects: 0 }),
        receiptCipher: {
          isEncryptionAvailable: () => true,
          encryptString: (value) => Buffer.from(value),
          decryptString: (value) => value.toString(),
        },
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
      return { host, store, artifacts, application }
    }
    let active = build()
    try {
      const run = await active.application.start({
        commandId: 'music-valid',
        workflowId: workflow.id,
        nodeId: 'music',
        expectedWorkflowRevision: 1,
      })
      await active.host.waitForRun(run.id)
      expect((await active.host.queries.requireRun(run.id)).status).toBe('succeeded')
      const body = minimax ? requests[0]! : (requests[0]!.input as Record<string, unknown>)
      expect(body.is_instrumental).toBe(instrumental)
      expect(body.lyrics).toBe(!instrumental && mode === 'lyrics' ? 'A quiet evening by the sea' : undefined)
      expect(body.lyrics_optimizer).toBe(minimax && !instrumental && mode === 'auto_lyrics' ? true : undefined)
      expect(body).not.toHaveProperty('max_tokens')
      expect(body).not.toHaveProperty('duration')
      const [artifact] = await active.host.queries.getArtifacts(run.id)
      expect(await readFile((await active.artifacts.resolve(artifact!.id))!.filePath)).toEqual(audio)
      denied = true
      const failed = await active.application.start({
        commandId: 'music-denied',
        workflowId: workflow.id,
        nodeId: 'music',
        expectedWorkflowRevision: 1,
      })
      await active.host.waitForRun(failed.id)
      const error = (await active.host.queries.requireRun(failed.id)).error
      expect(error).toMatchObject({
        code: minimax ? 'audio_music_access_restricted' : 'audio_provider_permission_denied',
        audioDiagnostic: { httpStatus: minimax ? 410 : 403, providerBusinessCode: minimax ? 2153 : 'AccessDenied' },
      })
      await active.host.dispose()
      await active.store.close()
      active = build()
      await active.host.recoverOnStartup()
      expect((await active.host.queries.requireRun(failed.id)).error).toEqual(error)
      expect((await active.host.queries.getArtifacts(run.id))[0]!.id).toBe(artifact!.id)
      expect(requests).toHaveLength(2)
      expect(gets).toBe(minimax ? 0 : 1)
    } finally {
      await active.host.dispose()
      await active.store.close()
      await policy.dispose()
    }
  },
)
