'use strict'

// Run-local, non-sensitive provider fixtures. The actual App retains its Main,
// preload and SQLite implementations; only the explicit .invalid route is local.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { createRequire } = require('node:module')
const crypto = require('node:crypto')
const root = path.resolve(__dirname, '../..')
const appRoot = path.join(root, 'apps/video-tool')
const host = 'text-repair-app.invalid'
const key = 'provider-chain-synthetic-text-repair'
const modelId = 'gpt-5.5'
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function prepareSession(label = 'current', options = {}) {
  const selectedModelId = options.modelId ?? modelId
  if (typeof selectedModelId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/u.test(selectedModelId)) throw Error('Invalid run-local fixture model identity')
  if (options.responseText !== undefined &&
      (typeof options.responseText !== 'string' || !options.responseText.trim() || options.responseText.length > 100000))
    throw Error('The run-local text response must contain 1 to 100000 characters.')
  const parent = path.join(root, 'tmp/text-generation-app')
  fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, label + '-'))
  const output = path.join(root, 'output/text-generation-app', path.basename(temporary))
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(output, { recursive: true }); fs.mkdirSync(profile)
  const requests = [], sockets = new Set(), responseGates = new Map()
  const server = http.createServer(async (incoming, response) => {
    try {
      let body = ''
      for await (const chunk of incoming) { body += chunk; if (body.length > 1024 * 1024) throw Error('fixture_request_limit') }
      const payload = body ? JSON.parse(body) : {}
      const prompt = JSON.stringify(payload.input ?? payload.messages ?? '')
      const scenario = ['http-reject', 'incomplete-partial', 'reasoning-only', 'hang', 'disconnect', 'terminal-open', 'reasoning', 'incomplete', 'delayed', 'gated-success', 'gated-disconnect'].find(x => prompt.includes('CASE:' + x)) || 'success'
      const messages = payload.input ?? payload.messages ?? []
      const imageHashes = (Array.isArray(messages) ? messages : []).flatMap(message => Array.isArray(message.content) ? message.content : [])
        .filter(part => part.type === 'input_image' || part.type === 'image_url')
        .map(part => typeof part.image_url === 'string' ? part.image_url : part.image_url?.url)
        .filter(url => typeof url === 'string' && /^data:image\/[a-z+.-]+;base64,/iu.test(url))
        .map(url => crypto.createHash('sha256').update(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')).digest('hex'))
      const record = { index: requests.length + 1, method: incoming.method, path: incoming.url, model: payload.model, scenario,
        inputTypes: [...new Set([...prompt.matchAll(/"type":"([^"]+)"/g)].map(match => match[1]))], imageHashes, at: Date.now() }
      record.maxOutputTokens = payload.max_output_tokens ?? payload.max_completion_tokens ?? payload.max_tokens
      if (payload.temperature !== undefined) record.temperature = payload.temperature
      requests.push(record)
      fs.appendFileSync(path.join(output, 'provider-requests.ndjson'), JSON.stringify(record) + '\n')
      response.on('close', () => { record.closedAt = Date.now() })
      if (scenario === 'http-reject') {
        response.writeHead(400, { 'content-type': 'application/json', 'x-request-id': 'local-rejected-' + record.index })
        response.end(JSON.stringify({ error: { message: 'Fixture rejects the selected output budget.', type: 'invalid_request_error', param: 'max_output_tokens', code: 'invalid_value' } }))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'local-text-repair-' + record.index })
      response.flushHeaders()
      const event = value => response.write('data: ' + JSON.stringify(value) + '\n\n')
      if (scenario === 'hang') return
      if (scenario === 'incomplete-partial') {
        event({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'Retained incomplete body fixture' })
        event({ type: 'response.incomplete', response: { id: 'local-incomplete-partial', status: 'incomplete', output: [], incomplete_details: { reason: 'max_output_tokens' } } })
        return
      }
      if (scenario === 'reasoning-only') {
        event({ type: 'response.reasoning_summary_text.delta', output_index: 0, summary_index: 0, delta: 'PRIVATE_REASONING_ONLY_FIXTURE' })
        event({ type: 'response.completed', response: { id: 'local-reasoning-only', status: 'completed', model: selectedModelId, output: [], usage: { input_tokens: 3, output_tokens: 12, total_tokens: 15, output_tokens_details: { reasoning_tokens: 12 } } } })
        return
      }
      if (scenario.startsWith('gated-')) {
        await new Promise(resolve => {
          const release = () => { responseGates.delete(record.index); resolve() }
          responseGates.set(record.index, { scenario, release })
          response.once('close', release)
        })
        if (response.destroyed) return
      }
      if (scenario === 'delayed') { await new Promise(resolve => setTimeout(resolve, 1600)); if (response.destroyed) return }
      if (scenario === 'disconnect' || scenario === 'gated-disconnect') {
        event({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'Partial fixture' })
        setTimeout(() => response.destroy(), 80); return
      }
      if (scenario === 'reasoning') {
        event({ type: 'response.reasoning_summary_part.added', output_index: 0, summary_index: 0, part: { type: 'summary_text', text: '' } })
        event({ type: 'response.reasoning_summary_text.delta', output_index: 0, summary_index: 0, delta: 'PRIVATE_REASONING_FIXTURE' })
        event({ type: 'response.code_interpreter_call.interpreting', output_index: 1, item_id: 'PRIVATE_AUXILIARY_CODE_INTERPRETER' })
        event({ type: 'response.code_interpreter_call.completed', output_index: 1, item_id: 'PRIVATE_AUXILIARY_CODE_INTERPRETER' })
        event({ type: 'response.output_text.annotation.added', output_index: 0, content_index: 0, annotation_index: 0,
          annotation: { type: 'url_citation', title: 'PRIVATE_AUXILIARY_ANNOTATION', url: 'https://auxiliary-fixture.invalid/PRIVATE_AUXILIARY' } })
      }
      if (scenario === 'incomplete') {
        event({ type: 'response.incomplete', response: { id: 'local-incomplete', status: 'incomplete', output: [], incomplete_details: { reason: 'max_output_tokens' } } })
        return
      }
      const text = options.responseText ?? 'Fixture result ' + scenario
      event({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text })
      event({ type: 'response.completed', response: { id: 'local-response-' + record.index, status: 'completed', model: selectedModelId,
        output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }],
        usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7 } } })
      if (scenario !== 'terminal-open') response.end()
    } catch { response.destroy() }
  })
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const fixtureFile = path.join(temporary, 'provider.json')
  const routes = [{ host, path: '/v1/responses', method: 'POST', model: selectedModelId }]
  let syntheticMedia, syntheticInputs
  if (options.media) {
    const req = createRequire(path.join(appRoot, 'package.json'))
    const png = await req('sharp')({ create: { width: 1920, height: 1920, channels: 3, background: '#18a999' } }).png().toBuffer()
    const audioFile = path.join(temporary, 'non-sensitive-sine.mp3')
    const encoded = require('node:child_process').spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),
      ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libmp3lame', '-n', audioFile],
      { windowsHide: true, timeout: 30000 })
    if (encoded.status !== 0) throw Error('Run-local synthetic audio encoding failed')
    const audio = fs.readFileSync(audioFile)
    routes.push({ host: 'api.openai.com', method: 'POST', path: '/v1/images/generations', json: { data: [{ b64_json: png.toString('base64') }] } },
      { host: 'api.minimax.cn', method: 'POST', path: '/v1/t2a_v2', json: { base_resp: { status_code: 0 }, data: { status: 2, audio: audio.toString('hex') },
        extra_info: { audio_length: 2000 }, trace_id: 'synthetic-text-repair-speech' } })
    syntheticMedia = { imageSha256: crypto.createHash('sha256').update(png).digest('hex'), audioSha256: hash(audioFile) }
    if (options.audioModes) {
      const videoFile = path.join(temporary, 'non-sensitive-blue.mp4')
      const videoEncoded = require('node:child_process').spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),
        ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:d=5', '-pix_fmt', 'yuv420p', '-n', videoFile],
        { windowsHide: true, timeout: 30000 })
      if (videoEncoded.status !== 0) throw Error('Run-local synthetic video encoding failed')
      const video = fs.readFileSync(videoFile)
      syntheticMedia.videoSha256 = hash(videoFile)
      syntheticInputs = { videoBase64: video.toString('base64') }
      routes.push({ host: 'api.minimax.cn', method: 'POST', path: '/v1/music_generation', json: {
        base_resp: { status_code: 0 }, data: { status: 2, audio: audio.toString('hex') }, extra_info: { music_duration: 2000 }, trace_id: 'synthetic-text-repair-music' } })
      for (const kind of ['text', 'video']) {
        const taskId = 'text-repair-cells-' + kind + '-sound'
        routes.push({ host: 'api-beijing.klingai.com', method: 'POST', path: '/v1/audio/' + kind + '-to-audio',
          json: { code: 0, data: { task_id: taskId, task_status: 'submitted' } } },
        { host: 'api-beijing.klingai.com', method: 'GET', path: '/v1/audio/' + kind + '-to-audio/' + taskId,
          json: { code: 0, data: { task_id: taskId, task_status: 'succeed', task_result: { audios: [{ id: taskId + '-output', url_mp3: 'https://text-repair-media.invalid/' + kind + '.mp3', duration_mp3: '2' }] } } } },
        { host: 'text-repair-media.invalid', method: 'GET', path: '/' + kind + '.mp3', base64: audio.toString('base64'), contentType: 'audio/mpeg' })
      }
    }
    const completed = { type: 'response.completed', response: { id: 'local-cell-result', status: 'completed', model: selectedModelId,
      output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Fixture result success' }] }],
      usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7 } } }
    Object.assign(routes[0], { contentType: 'text/event-stream', base64: Buffer.from('data: ' + JSON.stringify(completed) + '\n\n').toString('base64') })
  }
  fs.writeFileSync(fixtureFile, JSON.stringify({ logPath: path.join(output, 'transport.ndjson'),
    ...(options.audioModes ? { localObjectStorage: true, captureNativeRequests: true } : {}),
    ...(!options.media ? { loopbackReceiverPort: server.address().port } : {}), routes }))
  const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixtureFile }
  delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
  const builtFiles = []
  const scanBuild = directory => { for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) scanBuild(file)
    else if (entry.isFile()) builtFiles.push({ name: path.relative(path.join(appRoot, 'out'), file), sha256: hash(file) })
  } }
  scanBuild(path.join(appRoot, 'out'))
  return { root, appRoot, temporary, output, profile, requests, modelId: selectedModelId, syntheticMedia, syntheticInputs,
    build: { mainSha256: hash(path.join(appRoot, 'out/main/index.js')), files: builtFiles },
    launch: { executablePath: createRequire(path.join(appRoot, 'package.json'))('electron'), cwd: root, env,
      args: [appRoot, '--user-data-dir=' + profile, '--provider-chain-test', '--use-angle=d3d11-warp'] },
    releaseScenario(scenario) {
      const pending = [...responseGates.values()].filter(gate => gate.scenario === scenario)
      for (const gate of pending) gate.release()
      return pending.length
    },
    async close() { for (const gate of [...responseGates.values()]) gate.release(); for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)) },
  }
}

async function stageCanvas(page) {
  return page.evaluate(async ({ host, key, modelId }) => {
    const api = window.videoTool
    const { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible',
      connectionKind: 'custom', displayName: 'Local text repair fixture', url: 'https://' + host + '/v1', apiKey: key })
    await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id,
      endpointValues: { baseUrl: 'https://' + host + '/v1', textProtocol: 'responses' } })
    const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: modelId })
    await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'text' })
    await api.createWorkspaceItem({ kind: 'canvas', title: 'Text repair interactions' })
    const session = await api.getSessionState()
    const item = session.workspaceItems.find(item => item.title === 'Text repair interactions')
    const graph = await api.getWorkflowForCanvasItem(item.id)
    const receipt = await api.applyCanvasCommand({ commandId: 'text-repair-add-nodes', workflowId: graph.id, expectedGraphRevision: graph.revision,
      operations: [{ type: 'add_nodes', nodes: [
        { id: 'waiting', type: 'text_generation', position: { x: 100, y: 150 }, data: { label: 'Waiting model', prompt: 'CASE:hang', generationPrompt: 'CASE:hang',
          modelConfigId: model.id, model: modelId, temperature: 0.3, maxTokens: 32, documentText: 'Original waiting body' } },
        { id: 'unrelated', type: 'text_generation', position: { x: 540, y: 150 }, data: { label: 'Unrelated document', prompt: 'CASE:success', generationPrompt: 'CASE:success',
          modelConfigId: model.id, model: modelId, temperature: 0.3, maxTokens: 32, documentText: 'Editable unrelated body' } },
      ] }] })
    if (!receipt.ok) throw Error(JSON.stringify(receipt))
    const current = await api.getWorkflowForCanvasItem(item.id)
    await api.setActiveWorkspaceItem(item.id)
    return { itemId: item.id, workflowId: current.id,
      waiting: current.nodes.find(n => n.data.label === 'Waiting model').id,
      unrelated: current.nodes.find(n => n.data.label === 'Unrelated document').id, modelId: model.id }
  }, { host, key, modelId })
}

module.exports = { prepareSession, stageCanvas }
