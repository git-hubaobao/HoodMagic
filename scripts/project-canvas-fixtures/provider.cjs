'use strict'
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { fixtures } = require('../media-in-app-editing/fixtures.cjs')

// Reuse the offline provider transport and freshly encoded media, but not seed():
// it creates an unrelated Chat and board. The shortcut requests exactly one output.
async function prepare(config) {
  await fixtures(config)
  const fixture = JSON.parse(fs.readFileSync(config.fixtureFile, 'utf8'))
  fixture.routes = fixture.routes.filter(route => route.path !== '/v1/images/edits')
  const image = fixture.routes.find(route => route.path === '/v1/images/generations')
  const sharp = require('node:module').createRequire(config.applicationRoot + '/package.json')('sharp')
  const bytes = await sharp(Buffer.from(image.json.data[0].b64_json, 'base64')).resize(2048, 1152, { fit: 'contain' }).png().toBuffer()
  image.json.data = [{ b64_json: bytes.toString('base64') }]
  image.model = 'gpt-image-2'
  fixture.routes.find(route => route.host === 'ark.cn-beijing.volces.com' && route.method === 'POST').model = 'doubao-seedance-2-5-260628'
  fs.writeFileSync(config.fixtureFile, JSON.stringify(fixture))
  return createHash('sha256').update(bytes).digest('hex')
}

// Serialized into the renderer by electron-driver. Only public configuration IPC.
async function install(kind, projectId) {
  const api = window.videoTool
  const { registryFingerprint } = await api.listProviderInstallationDefinitions()
  const installation = await api.upsertProviderInstallation({ registryFingerprint,
    apiKey: 'test-provider-chain-synthetic-project-canvas', displayName: `Offline ${kind}`,
    ...(kind === 'image' ? { providerDefinitionId: 'openai-compatible', connectionKind: 'custom', url: 'https://media-in-app-fixture.invalid/v1' }
      : { providerDefinitionId: 'volcengine', connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com' }) })
  const upstreamModel = kind === 'image' ? 'gpt-image-2' : 'doubao-seedance-2-5-260628'
  const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
  if (model.runtimeReadiness !== 'ready' || model.supportState !== 'supported') throw Error(`${kind} not ready: ${model.runtimeReadiness}/${model.supportState}`)
  await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: kind, modelConfigId: model.id })
  const catalog = await api.listProviderRuntimeCatalog()
  const entry = catalog.models.find(item => item.modelConfigId === model.id)
  if (catalog.defaults[kind] !== model.id || entry?.readiness !== 'ready' || entry.surfaces.canvas !== 'ready') throw Error(`${kind} default not admitted on Canvas`)
  if (kind === 'video') {
    const storage = await api.saveObjectStorageConnection({ name: 'Offline storage', enabled: true, vendor: 'aliyun-oss', authMode: 'long_term_key',
      region: 'oss-cn-beijing', endpoint: 'oss-cn-beijing.aliyuncs.com', bucket: 'project-canvas-synthetic',
      publicDomain: 'https://storage.provider-chain.invalid', keyPrefix: 'project-canvas/', generatePublicUrl: true,
      autoCreateSeedanceAsset: false, autoPollAssetActive: false })
    await api.setDefaultObjectStorageConnection(storage.connectionId)
    if ((await api.getSettings()).defaultObjectStorageConnectionId !== storage.connectionId) throw Error('Storage connection not active')
    const grant = await api.creative({ type: 'cloudUploadPermission', projectId, operationId: crypto.randomUUID(), enabled: true })
    if (grant.result?.enabled !== true) throw Error('Project transfer permission not granted')
  }
  return { upstreamModel, modelConfigId: model.id }
}
module.exports = { prepare, install }
