'use strict'

// Fixture-admission contract only. Does not start the product or call providers.
const test = require('node:test')
const assert = require('node:assert/strict')
const { prepare, UPSTREAM_MODELS } = require('./creative-harness-media-fixtures.cjs')

function fakePage({ nativeText = true, blockedMedia, persistStorageDefault = true } = {}) {
  const models = [], defaults = [], kinds = new Map(Object.entries(UPSTREAM_MODELS).map(([kind, model]) => [model, kind]))
  const storageConnections = [], storageWrites = [], settings = { objectStorage: { enabled: false, bucket: '', publicDomain: '' } }
  let nextInstallation = 0
  const api = {
    listProviderInstallationDefinitions: async () => ({ registryFingerprint: 'actual-registry' }),
    upsertProviderInstallation: async request => ({ id: request.providerInstallationId ?? 'installation-' + ++nextInstallation }),
    addManagedProviderModel: async request => { const model = { id: 'actual-model-' + models.length, mediaKind: kinds.get(request.upstreamModel), runtimeReadiness: 'ready', supportState: 'supported' }; models.push(model); return model },
    setDefaultManagedProviderModel: async request => { defaults.push(request) },
    listProviderRuntimeCatalog: async () => ({ models: models.map(model => ({ modelConfigId: model.id, readiness: 'ready', surfaces: { canvas: 'ready', chat: model.mediaKind === 'text' ? 'not_applicable' : model.mediaKind === blockedMedia ? 'unavailable' : 'ready' } })) }),
    getChatTextConfiguration: async () => ({ models: nativeText ? models.filter(model => model.mediaKind === 'text').map(model => ({ id: model.id, name: 'Native text' })) : [] }),
    getChatAudioConfiguration: async () => ({ enabled: true, models: models.filter(model => model.mediaKind === 'audio').map(model => ({ id: model.id, mode: 'speech', parameters: { schemaId: 'actual-audio-schema', controls: [{ key: 'speed', defaultValue: 1 }] } })) }),
    listObjectStorageConnections: async () => storageConnections,
    saveObjectStorageConnection: async request => { const config = { ...request, connectionId: request.connectionId ?? 'actual-storage-' + storageConnections.length }; storageWrites.push(config); const index = storageConnections.findIndex(item => item.connectionId === config.connectionId); if (index < 0) storageConnections.push(config); else storageConnections[index] = config; return config },
    setDefaultObjectStorageConnection: async connectionId => { const config = storageConnections.find(item => item.connectionId === connectionId); assert(config); if (persistStorageDefault) { settings.defaultObjectStorageConnectionId = connectionId; settings.objectStorage = config } return config },
    getSettings: async () => settings,
  }
  return { defaults, storageConnections, storageWrites, settings, evaluate: async (action, args) => { const prior = global.window; global.window = { videoTool: api }; try { return await action(args) } finally { if (prior === undefined) delete global.window; else global.window = prior } } }
}

test('admits text through its actual native Chat configuration when the legacy catalog says not_applicable', async () => {
  const page = fakePage(), configuration = await prepare(page)
  assert.equal(configuration.models.text, 'actual-model-0')
  assert.equal(configuration.models.image, 'actual-model-1')
  assert.equal(configuration.models.audio, 'actual-model-2')
  assert.equal(configuration.models.video, 'actual-model-3')
  assert.equal(page.defaults.length, 4)
  assert.equal(configuration.canvasNodeData.video.modelConfigId, configuration.models.video)
  assert.equal(configuration.objectStorageSetup.connectionId, 'actual-storage-0')
  assert.equal(page.settings.objectStorage.publicDomain, 'https://storage.provider-chain.invalid')
  assert.equal(page.settings.objectStorage.enabled, true)
})
test('rejects missing native Chat text admission instead of trusting a model name or Canvas readiness', async () => {
  await assert.rejects(prepare(fakePage({ nativeText: false })), /Fixture text lacks real Chat\/Canvas runtime admission/u)
})
test('keeps the actual Chat and Canvas catalog admission requirement for image, audio and video', async () => {
  for (const kind of ['image', 'audio', 'video']) await assert.rejects(prepare(fakePage({ blockedMedia: kind })), new RegExp(`Fixture ${kind} lacks real Chat/Canvas runtime admission`, 'u'))
})

test('reuses only the isolated synthetic storage connection and reads back the persisted default', async () => {
  const page = fakePage()
  page.storageConnections.push({ connectionId: 'existing-user-storage', vendor: 'aliyun-oss', bucket: 'unrelated-bucket', publicDomain: 'https://unrelated.invalid', enabled: true })
  const before = structuredClone(page.storageConnections[0]), first = await prepare(page), second = await prepare(page)
  assert.equal(first.objectStorageSetup.connectionId, second.objectStorageSetup.connectionId)
  assert.deepEqual(page.storageConnections[0], before)
  assert.equal(page.storageConnections.length, 2)
  assert.equal(page.settings.defaultObjectStorageConnectionId, first.objectStorageSetup.connectionId)
  await assert.rejects(prepare(fakePage({ persistStorageDefault: false })), /not persisted as the active default/u)
})
