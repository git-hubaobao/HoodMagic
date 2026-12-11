'use strict'

const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const { createHash } = require('node:crypto')
const { createRequire } = require('node:module')

/** Run-local media is generated here, never imported from previous tmp/output runs. */
async function fixtures(config) {
  const requireApp = createRequire(path.join(config.applicationRoot, 'package.json'))
  const sharp = requireApp('sharp')
  const image = await sharp({ create: { width: 768, height: 1024, channels: 3, background: '#587faf' } })
    .composite([{ input: Buffer.from('<svg width="768" height="1024"><circle cx="384" cy="430" r="220" fill="#dfa54d"/><path d="M40 800 L728 800" stroke="white" stroke-width="24"/></svg>') }])
    .png().toBuffer()
  const images = await Promise.all([0, 1, 2].map(async i =>
    sharp(image).modulate({ hue: i * 70 }).png().toBuffer()))
  const ffmpeg = requireApp.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const videoFile = path.join(config.temporary, 'portrait.mp4')
  const encode = cp.spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'testsrc2=size=540x960:rate=24:duration=5',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=5',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-n', videoFile],
    { windowsHide: true, timeout: 30000, encoding: 'utf8' })
  if (encode.status !== 0) throw Error(`ffmpeg: ${encode.stderr}`)
  const video = fs.readFileSync(videoFile).toString('base64')
  const taskPath = '/api/v3/contents/generations/tasks'
  const transport = { localObjectStorage: true, captureNativeRequests: true, logPath: config.requestLog, routes: [
    { host: 'media-in-app-fixture.invalid', method: 'POST', path: '/v1/images/generations',
      json: { data: images.map(bytes => ({ b64_json: bytes.toString('base64') })) } },
    { host: 'media-in-app-fixture.invalid', method: 'POST', path: '/v1/images/edits',
      json: { data: [{ b64_json: images[1].toString('base64') }] } },
    { host: 'ark.cn-beijing.volces.com', method: 'POST', path: taskPath, json: { id: 'media-in-app-video-source' } },
    { host: 'ark.cn-beijing.volces.com', method: 'GET', path: `${taskPath}/media-in-app-video-source`,
      json: { id: 'media-in-app-video-source', status: 'succeeded', model: 'doubao-seedance-2-5-260628',
        content: { video_url: 'https://media-in-app-fixture.invalid/portrait.mp4' } } },
    { host: 'media-in-app-fixture.invalid', method: 'GET', path: '/portrait.mp4', base64: video, contentType: 'video/mp4' },
  ] }
  fs.writeFileSync(config.fixtureFile, JSON.stringify(transport))
  fs.writeFileSync(path.join(config.temporary, 'portrait.png'), image)
  return { image: image.toString('base64'), video }
}

async function seed(driver, media) {
  return driver.evaluate(async media => {
    const api = window.videoTool
    const registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
    const imageInstallation = await api.upsertProviderInstallation({ registryFingerprint,
      providerDefinitionId: 'openai-compatible', url: 'https://media-in-app-fixture.invalid/v1',
      apiKey: 'test-provider-chain-synthetic-media-in-app', displayName: 'Media in-app isolated image fixture' })
    const imageModel = await api.addManagedProviderModel({ registryFingerprint,
      providerInstallationId: imageInstallation.id, upstreamModel: 'gpt-image-2' })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'image', modelConfigId: imageModel.id })
    const videoInstallation = await api.upsertProviderInstallation({ registryFingerprint,
      providerDefinitionId: 'volcengine', connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video',
      url: 'https://ark.cn-beijing.volces.com', apiKey: 'test-provider-chain-synthetic-media-in-app' })
    const videoModel = await api.addManagedProviderModel({ registryFingerprint,
      providerInstallationId: videoInstallation.id, upstreamModel: 'doubao-seedance-2-5-260628' })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'video', modelConfigId: videoModel.id })
    const settings = await api.getSettings()
    await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, vendor: 'aliyun-oss',
      authMode: 'long_term_key', accessKeyId: 'provider-chain-synthetic-access',
      accessKeySecret: 'provider-chain-synthetic-secret', region: 'cn-beijing', bucket: 'synthetic',
      publicDomain: 'https://storage.provider-chain.invalid', generatePublicUrl: true,
      autoCreateSeedanceAsset: false, autoPollAssetActive: false })
    await api.createWorkspaceItem({ kind: 'chat', title: 'Media in-app audit Chat' })
    await api.createWorkspaceItem({ kind: 'canvas', title: 'Media in-app audit Canvas' })
    const state = await api.getSessionState()
    const chat = state.workspaceItems.find(x => x.title === 'Media in-app audit Chat')
    const canvas = state.workspaceItems.find(x => x.title === 'Media in-app audit Canvas')
    const graph = await api.getWorkflowForCanvasItem(canvas.id)
    const assets = {}
    for (const kind of ['image', 'video']) {
      const upload = await api.uploadLocalAssetFile({ targetLibrary: 'local',
        assetType: kind === 'image' ? 'Image' : 'Video', name: `Media in-app ${kind}`,
        fileName: kind === 'image' ? 'portrait.png' : 'portrait.mp4',
        mimeType: kind === 'image' ? 'image/png' : 'video/mp4',
        bytes: Uint8Array.from(atob(media[kind]), c => c.charCodeAt(0)).buffer })
      if (!upload.asset) throw Error(`Fixture ${kind} import failed`)
      assets[kind] = upload.asset
    }
    const receipt = await api.applyCanvasCommand({ commandId: 'media-in-app-source-assets', workflowId: graph.id,
      expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes',
        nodes: ['image', 'video'].map((kind, i) => ({ id: `media-in-app-${kind}`, type: `${kind}_asset`,
          position: { x: 80 + i * 370, y: 60 }, data: { assetId: assets[kind].id, assetUrl: assets[kind].assetUrl,
            name: assets[kind].name, status: assets[kind].status, namespace: 'hoodmagic' } })) }] })
    if (!receipt.ok) throw Error(`Fixture Canvas source failed: ${JSON.stringify(receipt)}`)
    const actual = await api.getWorkflowForCanvasItem(canvas.id)
    const nodeIds = Object.fromEntries(['image', 'video'].map(kind =>
      [kind, actual.nodes.find(n => n.data.assetId === assets[kind].id).id]))
    const editorNodeIds = { image: 'media-in-app-existing-image-editor', video: 'media-in-app-existing-video-editor' }
    const editorReceipt = await api.applyCanvasCommand({ commandId: 'media-in-app-existing-editors',
      workflowId: actual.id, expectedGraphRevision: actual.revision, operations: [
        { type: 'add_nodes', nodes: [
          { id: editorNodeIds.image, type: 'image_generation', position: { x: 80, y: 430 },
            data: { label: 'Existing image editor fixture', functionMode: 'image_editor', prompt: '',
              providerProfileId: '', modelConfigId: imageModel.id, size: '1024x1024', quality: 'auto',
              outputFormat: 'png', count: 1, imageEditorSource: { sourceNodeId: nodeIds.image,
                edgeId: 'media-in-app-image-fixed-input', assetId: assets.image.id } } },
          { id: editorNodeIds.video, type: 'video_generation', position: { x: 450, y: 430 },
            data: { label: 'Existing video editor fixture', functionMode: 'video_editor', generationMode: 'edit',
              prompt: '', modelConfigId: videoModel.id, duration: -1, resolution: '720p', ratio: 'adaptive',
              generateAudio: false, watermark: false, enableWebSearch: false, returnLastFrame: false,
              outputFormat: 'mp4', primarySource: { kind: 'asset', assetId: assets.video.id },
              // Match bindCanvasMaterials(primary_video): the editor owns its
              // embedded local input without a primarySourceNodeId or mirror edge.
              sourceAsset: { assetId: assets.video.id, assetUrl: assets.video.assetUrl,
                ...(assets.video.url ? { publicUrl: assets.video.url, previewUrl: assets.video.url } : {}),
                name: assets.video.name, namespace: 'hoodmagic', status: assets.video.status,
                ...((assets.video.width ?? assets.video.videoInputMediaFacts?.width)
                  ? { width: assets.video.width ?? assets.video.videoInputMediaFacts.width } : {}),
                ...((assets.video.height ?? assets.video.videoInputMediaFacts?.height)
                  ? { height: assets.video.height ?? assets.video.videoInputMediaFacts.height } : {}) } } },
        ] },
        { type: 'connect_edges', edges: [
          { id: 'media-in-app-image-fixed-input', sourceNodeId: nodeIds.image, sourceHandle: 'image',
            targetNodeId: editorNodeIds.image, targetHandle: 'referenceImages', order: 0,
            binding: { mode: 'asset', sourceNodeId: nodeIds.image, assetId: assets.image.id } },
        ] },
      ] })
    if (!editorReceipt.ok) throw Error(`Existing editor fixture setup failed: ${JSON.stringify(editorReceipt)}`)
    const videoTask = await api.createVideoTask({ conversationId: chat.id, modelConfigId: videoModel.id,
      model: '', mode: 'text_only', prompt: 'Synthetic media in-app source',
      content: [{ type: 'text', text: 'Synthetic media in-app source' }], duration: 5, ratio: '9:16',
      resolution: '720p', generateAudio: false, watermark: false, returnLastFrame: false })
    const setupGraph = await api.getWorkflowForCanvasItem(canvas.id)
    const permanentEditorNodeIds = Object.fromEntries(['image', 'video'].map(kind => {
      const node = setupGraph.nodes.find(n => n.data.label === `Existing ${kind} editor fixture`)
      if (!node) throw Error(`Published ${kind} editor fixture missing`)
      return [kind, node.id]
    }))
    return { chat, canvas, assets, workflowId: graph.id, nodeIds, videoTaskId: videoTask.id,
      imageModel, videoModel, editorNodeIds: permanentEditorNodeIds, setupGraph }
  }, media)
}

/**
 * Minimal versioned portable project, following the same public on-disk schema
 * as PortableProjectTestFixture/PortableProjectAssembly. Every blob is generated
 * in this run. Code is never loaded from tmp/output, and production import owns
 * validation, identity remapping and managed persistence.
 */
function importedProjectFixture(config, media) {
  const folder = path.join(config.temporary, 'media-history.hoodproject')
  fs.mkdirSync(folder)
  const documents = { canvas: 'canvas/document.json', results: 'canvas/results.json',
    materials: 'canvas/materials.json', inputs: 'canvas/inputs.json' }
  const files = []
  const write = (relative, bytes, role, mimeType) => {
    const file = path.join(folder, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes, { flag: 'wx' })
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    files.push({ path: relative, role, mimeType, sizeBytes: bytes.length, sha256 })
    return sha256
  }
  const json = (relative, value) => write(relative, Buffer.from(JSON.stringify(value) + '\n'), 'metadata', 'application/json')
  const createdAt = new Date().toISOString()
  const results = [], materials = [], nodes = []
  for (const [i, kind] of ['image', 'video'].entries()) {
    const bytes = Buffer.from(media[kind], 'base64')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const extension = kind === 'image' ? 'png' : 'mp4', mimeType = kind === 'image' ? 'image/png' : 'video/mp4'
    const contentId = `${sha256}.${extension}`, assetId = `history-${kind}-material`
    write(`blobs/${contentId}`, bytes, 'original', mimeType)
    const snapshotId = `history-${kind}`, outputId = `history-${kind}-output`, nodeId = `history-${kind}-node`
    const content = { kind: 'managed', contentId, sha256, mimeType, sizeBytes: bytes.length, assetId,
      width: kind === 'image' ? 768 : 540, height: kind === 'image' ? 1024 : 960,
      ...(kind === 'video' ? { durationMs: 5000 } : {}) }
    nodes.push({ id: nodeId, type: 'imported_result', position: { x: 80 + i * 370, y: 60 },
      data: { name: `Imported ${kind}`, mediaKind: kind, reference: { snapshotId, outputId } } })
    results.push({ id: snapshotId, workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas',
      sourceNodeId: nodeId, mediaKind: kind, name: `Historical ${kind}`,
      selectedOutputId: outputId, sourceSummary: { label: 'Generated local history fixture' }, createdAt,
      outputs: [{ id: outputId, index: 0, role: 'primary', mediaKind: kind, name: `Original ${kind}`, content }] })
    materials.push({ id: assetId, name: `Historical ${kind}`, mediaKind: kind, content,
      fromResult: { snapshotId, outputId } })
  }
  json(documents.canvas, { schema: 'hoodmagic-canvas-intent/1', name: 'Media imported history',
    viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], groups: [] })
  json(documents.results, { version: 1, snapshots: results })
  json(documents.materials, { version: 1, materials })
  json(documents.inputs, { version: 1, inputs: [] })
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({
    format: 'hoodmagic-project', formatVersion: 1, packageId: 'media-in-app-history-fixture',
    title: 'Media imported history', createdAt, producerVersion: 'hoodmagic-test/1',
    canvasSchema: 'hoodmagic-canvas-intent/1', documents, files,
    externalDependencies: [], runtimeBindingHints: [],
  }), { flag: 'wx' })
  return { folder, files, nodes, results }
}

module.exports = { fixtures, seed, importedProjectFixture }
