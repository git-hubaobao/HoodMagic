'use strict'

/**
 * Fresh, local four-media inputs for the packaged Creative Harness audit.
 * This module does not launch Electron, drive an Agent, or write a business
 * database. prepare() only uses the App's public Main/preload installation API.
 * The existing --provider-chain-test transport rejects every unlisted request.
 */
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const process = require('node:process')
const { createHash } = require('node:crypto')
const { createRequire } = require('node:module')

const root = path.resolve(__dirname, '..')
const appRoot = path.join(root, 'apps/video-tool')
const HOST = 'creative-harness-media.invalid'
const LOST_HOST = 'creative-harness-lost-response.invalid'
const KEY = 'test-provider-chain-synthetic-creative-harness'
const UPSTREAM_MODELS = Object.freeze({ text: 'gpt-6.1-sol', image: 'gpt-image-2', audio: 'speech-2.8-hd', video: 'doubao-seedance-2-5-260628' })
const RESPONSE_TEXT = '六镜产品短片：发现产品、展示细节、进入使用场景、突出体验、表达价值、品牌收束。此文本由本地协议夹具返回，保存与版本管理仍由生产 Main 执行。'

function inside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child))
  return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}
function mediaFact(file, extra = {}) {
  const bytes = fs.readFileSync(file)
  return { file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...extra }
}
function encode(ffmpeg, args) {
  const result = cp.spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true, timeout: 60000, encoding: 'utf8' })
  if (result.error || result.status !== 0) throw Error(`Local media encoding failed: ${result.error?.message ?? result.stderr}`)
}

/** Configure formal V5 installations and return exact public DTO input data. */
async function prepare(pageOrApp) {
  const page = typeof pageOrApp?.evaluate === 'function' ? pageOrApp : await pageOrApp.firstWindow()
  return page.evaluate(async ({ host, lostHost, key, upstream }) => {
    const api = window.videoTool
    if (!api) throw Error('The production VideoToolApi is unavailable.')
    const { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom',
      displayName: 'Creative Harness local text and image fixture', url: `https://${host}/v1`, apiKey: key })
    await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id,
      endpointValues: { baseUrl: `https://${host}/v1`, textProtocol: 'responses' } })
    const text = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: upstream.text })
    const image = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: upstream.image })
    const audioInstallation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'minimax', connectionKind: 'official',
      connectionScope: 'minimax.speech', displayName: 'Creative Harness local speech fixture', url: 'https://api.minimax.cn/v1', apiKey: key })
    const audio = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: audioInstallation.id, upstreamModel: upstream.audio })
    const videoInstallation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
      connectionScope: 'volcengine.ark-language-image-video', displayName: 'Creative Harness local video fixture', url: 'https://ark.cn-beijing.volces.com', apiKey: key })
    const video = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: videoInstallation.id, upstreamModel: upstream.video })
    const lostInstallation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom',
      displayName: 'Creative Harness local response-loss fixture', url: `https://${lostHost}/v1`, apiKey: key })
    await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: lostInstallation.id,
      endpointValues: { baseUrl: `https://${lostHost}/v1`, textProtocol: 'responses' } })
    const lostResponseTextModel = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: lostInstallation.id, upstreamModel: upstream.text })
    for (const [kind, model] of Object.entries({ text, image, audio, video })) {
      if (model.runtimeReadiness !== 'ready' || model.supportState !== 'supported') throw Error(`Fixture ${kind} model is not ready: ${JSON.stringify(model)}`)
      await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: kind, modelConfigId: model.id, ...(kind === 'audio' ? { audioIntent: 'speech' } : {}) })
    }
    const catalog = await api.listProviderRuntimeCatalog()
    const nativeText = await api.getChatTextConfiguration()
    for (const [kind, model] of Object.entries({ text, image, audio, video })) {
      const projected = catalog.models.find(item => item.modelConfigId === model.id)
      if (!projected || projected.readiness !== 'ready' || projected.surfaces.canvas !== 'ready' || (kind === 'text' ? !nativeText.models.some(item => item.id === model.id) : projected.surfaces.chat !== 'ready')) throw Error(`Fixture ${kind} lacks real Chat/Canvas runtime admission.`)
    }
    const audioConfiguration = await api.getChatAudioConfiguration(), audioModel = audioConfiguration.models.find(item => item.id === audio.id && item.mode === 'speech')
    if (!audioConfiguration.enabled || !audioModel) throw Error('The native Chat speech configuration is unavailable.')
    const parameterState = { schemaId: audioModel.parameters.schemaId, values: Object.fromEntries(audioModel.parameters.controls.map(control => [control.key, control.defaultValue])) }
    const imageParameters = { providerProfileId: image.id, modelConfigId: image.id, size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 }
    // A modelConfigId in the legacy profile field is the existing public
    // selectedByModelConfigId path; Main resolves the real profile privately.
    const videoParameters = { provider: 'volcengine', model: upstream.video, modelConfigId: video.id, resolution: '720p', ratio: '16:9', duration: 5,
      generateAudio: true, watermark: false, enableWebSearch: false, returnLastFrame: false }
    const textParameters = { providerId: '', model: upstream.text, modelConfigId: text.id, temperature: 0.3, maxTokens: 256 }
    const audioParameters = { providerId: '', model: upstream.audio, modelConfigId: audio.id, audioIntent: 'speech', parameterState,
      audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description', speechInstruction: '' } }
    // localObjectStorage installs the isolated transport dependency only. The
    // ordinary Main execution path still requires an explicitly saved default
    // connection, including for managed Director/Storyboard originals.
    const storageDomain = 'https://storage.provider-chain.invalid', storageBucket = 'creative-harness-local-fixture'
    const existingStorage = (await api.listObjectStorageConnections()).find(item => !item.archived && item.vendor === 'aliyun-oss' && item.bucket === storageBucket && item.publicDomain === storageDomain)
    const storage = await api.saveObjectStorageConnection({
      ...(existingStorage ? { connectionId: existingStorage.connectionId } : {}),
      name: 'Creative Harness local object storage fixture', enabled: true, vendor: 'aliyun-oss', authMode: 'long_term_key',
      region: 'oss-cn-beijing', endpoint: 'oss-cn-beijing.aliyuncs.com', bucket: storageBucket,
      publicDomain: storageDomain, keyPrefix: 'creative-harness/', generatePublicUrl: true,
      autoCreateSeedanceAsset: false, autoPollAssetActive: false,
    })
    if (!storage.connectionId) throw Error('Fixture object storage did not return a formal connection identity.')
    await api.setDefaultObjectStorageConnection(storage.connectionId)
    const storageSettings = await api.getSettings()
    if (storageSettings.defaultObjectStorageConnectionId !== storage.connectionId || storageSettings.objectStorage.connectionId !== storage.connectionId || !storageSettings.objectStorage.enabled || storageSettings.objectStorage.publicDomain !== storageDomain || storageSettings.objectStorage.bucket !== storageBucket) throw Error('Fixture object storage was not persisted as the active default connection.')
    const objectStorageSetup = { connectionId: storage.connectionId, publicDomain: storageDomain, bucket: storageBucket, configuredThrough: 'Production saveObjectStorageConnection + setDefaultObjectStorageConnection + getSettings readback; synthetic isolated transport, no cloud credentials or request' }
    return { registryFingerprint, models: { text: text.id, image: image.id, audio: audio.id, video: video.id },
      objectStorageSetup,
      installations: { textAndImage: installation.id, audio: audioInstallation.id, video: videoInstallation.id },
      upstreamModels: upstream, lostResponseTextModelId: lostResponseTextModel.id, canvasNodeData: {
        text: { label: 'Harness product copy', prompt: 'Write six product film shots.', generationPrompt: 'Write six product film shots.', documentText: '', ...textParameters },
        image: { label: 'Harness product image', prompt: 'A studio product still with clear geometric lighting.', ...imageParameters },
        audio: { label: 'Harness product narration', prompt: 'A concise product story with six scenes.', ...audioParameters },
        video: { label: 'Harness product video', prompt: 'A five second product reveal with clear geometric lighting.', generationMode: 'text_only', functionMode: 'generate', ...videoParameters },
      }, imageRequest: { ...imageParameters, prompt: 'A studio product still with clear geometric lighting.' },
      videoRequest: { ...videoParameters, mode: 'text_only', prompt: 'A five second product reveal with clear geometric lighting.', content: [{ type: 'text', text: 'A five second product reveal with clear geometric lighting.' }] },
      audioDraftPatch: { parameterState }, textDraftPatch: textParameters }
  }, { host: HOST, lostHost: LOST_HOST, key: KEY, upstream: UPSTREAM_MODELS })
}

/** Generate media plus a deny-by-default provider-chain JSON fixture. */
async function createMediaFixtures(options = {}) {
  const label = options.label ?? 'media'
  if (!/^[a-z0-9-]{1,50}$/u.test(label)) throw Error('Fixture label must contain only lowercase ASCII letters, digits and hyphens.')
  const maxVideoTasks = options.maxVideoTasks ?? 64
  if (!Number.isSafeInteger(maxVideoTasks) || maxVideoTasks < 1 || maxVideoTasks > 256) throw Error('Invalid fixture video task limit.')
  const parent = path.join(root, 'tmp/creative-runtime')
  fs.mkdirSync(parent, { recursive: true })
  const temporary = options.temporary ? path.resolve(options.temporary) : fs.mkdtempSync(path.join(parent, `${label}-`))
  const output = options.output ? path.resolve(options.output) : path.join(root, 'output/creative-harness', path.basename(temporary))
  const allowedEvidence = ['creative-harness', 'creative-assistant-ux-2026-11-09'].some(directory => inside(path.join(root, 'output', directory), output))
  if (!inside(path.join(root, 'tmp'), temporary) || !allowedEvidence) throw Error('Fixture paths must stay inside workspace tmp and the named creative evidence directories.')
  fs.mkdirSync(temporary, { recursive: true }); fs.mkdirSync(output, { recursive: true })
  const profile = path.join(temporary, 'profile'); fs.mkdirSync(profile, { recursive: true })
  const appRequire = createRequire(path.join(appRoot, 'package.json')), sharp = appRequire('sharp'), ffmpeg = appRequire.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const imageFile = path.join(temporary, 'product.png'), audioFile = path.join(temporary, 'narration.wav'), speechFile = path.join(temporary, 'narration.mp3'), videoFile = path.join(temporary, 'product-with-audio.mp4')
  await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#30566c' } })
    .composite([{ input: Buffer.from('<svg width="1024" height="1024"><rect x="330" y="200" width="364" height="624" rx="48" fill="#e6b65e"/><circle cx="512" cy="420" r="100" fill="#f1ece2"/><path d="M400 650 H624" stroke="#30566c" stroke-width="32"/></svg>') }]).png().toFile(imageFile)
  const referenceDirectory = path.join(temporary, 'product-originals'); fs.mkdirSync(referenceDirectory)
  const referenceFiles = await Promise.all([0, 1, 2].map(async index => {
    const file = path.join(referenceDirectory, `product-${index + 1}.png`)
    await sharp(imageFile).modulate({ hue: index * 70 }).png().toFile(file)
    return file
  }))
  encode(ffmpeg, ['-f', 'lavfi', '-i', 'sine=frequency=523.25:sample_rate=44100:duration=5', '-c:a', 'pcm_s16le', '-n', audioFile])
  encode(ffmpeg, ['-i', audioFile, '-c:a', 'libmp3lame', '-b:a', '128k', '-n', speechFile])
  encode(ffmpeg, ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=5', '-i', audioFile, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-n', videoFile])
  const image = fs.readFileSync(imageFile), speech = fs.readFileSync(speechFile), video = fs.readFileSync(videoFile)
  const events = [
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: RESPONSE_TEXT },
    { type: 'response.completed', response: { id: 'creative-local-text-response', status: 'completed', model: UPSTREAM_MODELS.text,
      output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: RESPONSE_TEXT }] }], usage: { input_tokens: 24, output_tokens: 48, total_tokens: 72 } } },
  ]
  const taskPath = '/api/v3/contents/generations/tasks'
  const routes = [
    { host: HOST, method: 'GET', path: '/v1/models', json: { object: 'list', data: [UPSTREAM_MODELS.text, UPSTREAM_MODELS.image].map(id => ({ id, object: 'model', owned_by: 'local-protocol-fixture' })) } },
    { host: HOST, method: 'POST', path: '/v1/responses', model: UPSTREAM_MODELS.text, contentType: 'text/event-stream', base64: Buffer.from(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')).toString('base64') },
    { host: LOST_HOST, method: 'POST', path: '/v1/responses', model: UPSTREAM_MODELS.text, delayMs: 10000, contentType: 'text/event-stream', base64: Buffer.from(`data: ${JSON.stringify({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'RETAINED_LOCAL_PARTIAL_TEXT' })}\n\n`).toString('base64') },
    { host: HOST, method: 'POST', path: '/v1/images/generations', model: UPSTREAM_MODELS.image, json: { data: [{ b64_json: image.toString('base64') }] } },
    { host: HOST, method: 'POST', path: '/v1/images/edits', json: { data: [{ b64_json: image.toString('base64') }] } },
    { host: 'api.minimax.cn', method: 'POST', path: '/v1/t2a_v2', model: UPSTREAM_MODELS.audio, json: { base_resp: { status_code: 0 }, data: { status: 2, audio: speech.toString('hex') }, extra_info: { audio_length: 5000 }, trace_id: 'synthetic-creative-harness-speech' } },
    { host: HOST, method: 'GET', path: '/generated.mp4', base64: video.toString('base64'), contentType: 'video/mp4' },
  ]
  for (let index = 1; index <= maxVideoTasks; index++) {
    const id = `creative-harness-video-${index}`
    routes.push({ host: 'ark.cn-beijing.volces.com', method: 'POST', path: taskPath, model: UPSTREAM_MODELS.video, requestIndex: index, json: { id } },
      { host: 'ark.cn-beijing.volces.com', method: 'GET', path: `${taskPath}/${id}`, json: { id, status: 'succeeded', model: UPSTREAM_MODELS.video, content: { video_url: `https://${HOST}/generated.mp4` } } })
  }
  const fixtureFile = path.join(temporary, 'provider-chain.json'), requestLog = path.join(output, 'provider-requests.ndjson')
  fs.writeFileSync(fixtureFile, JSON.stringify({ localObjectStorage: true, captureNativeRequests: true, logPath: requestLog, routes }))
  const media = { image: mediaFact(imageFile, { mimeType: 'image/png', width: 1024, height: 1024 }), audio: mediaFact(audioFile, { mimeType: 'audio/wav', durationMs: 5000 }),
    speech: mediaFact(speechFile, { mimeType: 'audio/mpeg', durationMs: 5000 }), video: mediaFact(videoFile, { mimeType: 'video/mp4', width: 1280, height: 720, durationMs: 5000, hasAudio: true }) }
  const report = { evidenceClass: 'Fresh local media and protocol fixture; App execution not performed by this helper', temporary, output, profile, fixtureFile, requestLog, upstreamModels: UPSTREAM_MODELS, maxVideoTasks, media,
    referenceDirectory, references: referenceFiles.map(file => mediaFact(file, { mimeType: 'image/png', width: 1024, height: 1024 })) }
  fs.writeFileSync(path.join(output, 'media-fixture.json'), JSON.stringify(report, null, 2))
  return { ...report, env: { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixtureFile }, args: [`--user-data-dir=${profile}`, '--provider-chain-test'], prepare }
}

module.exports = { createMediaFixtures, prepare, UPSTREAM_MODELS }
if (require.main === module) createMediaFixtures({ label: process.argv[2] ?? 'media' }).then(result => {
  const { prepare: _prepare, ...report } = result
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
}).catch(error => { console.error(error); process.exitCode = 1 })
