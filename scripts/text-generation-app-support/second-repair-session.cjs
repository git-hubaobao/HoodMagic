'use strict'

// Import-safe synthetic provider and isolated profile support. Every source
// request remains inside the production Main transport/decoder/SQLite chain.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '../..')
const appRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(appRoot, 'package.json'))
const host = 'text-repair-app.invalid'
const model = 'gpt-5.5'
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const resultText = scenario => '第二轮文本生成验收：' + scenario + '。画板中的正常移动与无关编辑应被保留，生成结果直接进入原目标正文，历史和重新启动后仍然可读。'

function summarizeRequest(payload, bytes) {
  const parts = (payload.input || []).flatMap(item => Array.isArray(item.content) ? item.content : [])
  return { model: payload.model, fields: Object.keys(payload).sort(), stream: payload.stream, store: payload.store,
    tokenParameters: Object.fromEntries(['max_tokens', 'max_output_tokens', 'max_completion_tokens'].filter(key => key in payload).map(key => [key, payload[key]])),
    temperatureApplied: Object.hasOwn(payload, 'temperature'), bodyBytes: bytes,
    inputParts: parts.map(part => {
      const encoded = typeof part.image_url === 'string' && part.image_url.match(/^data:([^;]+);base64,(.*)$/su)
      const image = encoded && Buffer.from(encoded[2], 'base64')
      return { type: part.type, ...(typeof part.text === 'string' ? { textCharacters: part.text.length } : {}),
        ...(image ? { mimeType: encoded[1], bytes: image.length, sha256: digest(image) } : {}) }
    }) }
}

function buildIdentity(packaged) {
  const files = packaged
    ? ['release/win-unpacked/HoodMagic.exe', 'release/win-unpacked/resources/app.asar']
    : ['out/main/index.js', 'out/preload/index.cjs', 'out/renderer/index.html']
  return { packaged, files: files.map(name => ({ name, bytes: fs.statSync(path.join(appRoot, name)).size, sha256: digest(fs.readFileSync(path.join(appRoot, name))) })) }
}

async function createSession(options = {}) {
  const parent = path.join(root, 'tmp/text-generation-second-repair')
  const outputRoot = path.join(root, 'output/text-generation-second-repair-2026-10-20/app')
  fs.mkdirSync(parent, { recursive: true }); fs.mkdirSync(outputRoot, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, options.packaged ? 'packaged-' : 'built-'))
  const output = path.join(outputRoot, path.basename(temporary)), profile = path.join(temporary, 'profile')
  fs.mkdirSync(output); fs.mkdirSync(profile)
  const requests = [], gates = new Map(), sockets = new Set(), timers = new Set()
  const server = http.createServer(async (incoming, response) => {
    let record
    try {
      const chunks = []; let bytes = 0
      for await (const chunk of incoming) { bytes += chunk.length; if (bytes > 12 * 1024 * 1024) throw Error('fixture_request_limit'); chunks.push(chunk) }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const prompt = JSON.stringify(payload.input || [])
      const scenario = prompt.match(/CASE:([a-z-]+)/u)?.[1] || 'metadata'
      record = { index: requests.length + 1, scenario, at: Date.now(), method: incoming.method, path: incoming.url, ...summarizeRequest(payload, bytes), events: [] }
      requests.push(record)
      response.once('close', () => { record.closedAt = Date.now(); gates.delete(record.index) })
      if (scenario === 'http-error') { record.httpStatus = 503; response.writeHead(503, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: { type: 'api_error', code: 'service_unavailable', message: 'Synthetic unavailable service' } })); return }
      record.httpStatus = 200
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'synthetic-second-repair-' + record.index }); response.flushHeaders()
      let sequence = 0
      const responseId = 'synthetic-second-response-' + record.index
      const event = value => {
        if (response.destroyed) return
        record.events.push(value.type)
        response.write('event: ' + value.type + '\ndata: ' + JSON.stringify({ ...value, sequence_number: sequence++ }) + '\n\n')
      }
      event({ type: 'response.created', response: { id: responseId, status: 'in_progress', model } })
      if (scenario === 'unknown-event') { event({ type: 'response.new_critical_text_event', response_id: responseId }); response.end(); return }
      if (scenario === 'bad-frame') { response.end('data: {broken-json}\n\n'); return }
      if (scenario === 'incomplete') { event({ type: 'response.incomplete', response: { id: responseId, status: 'incomplete', output: [], incomplete_details: { reason: 'max_output_tokens' } } }); response.end(); return }
      if (scenario === 'provider-error') { event({ type: 'response.failed', response: { id: responseId, status: 'failed', output: [], error: { code: 'synthetic_error', message: 'PRIVATE_PROVIDER_ERROR_PAYLOAD' } } }); response.end(); return }
      event({ type: 'response.metadata', response_id: responseId, metadata: { safe_fixture: true, unused: 'PRIVATE_AUXILIARY_PAYLOAD' } })
      const text = resultText(scenario); let sent = 0
      const delta = value => { sent += value.length; event({ type: 'response.output_text.delta', response_id: responseId, output_index: 0, content_index: 0, delta: value }) }
      if (scenario.startsWith('gated-') || scenario === 'long-wait') {
        delta(text.slice(0, 8))
        const timer = setInterval(() => {
          if (response.destroyed) return
          // Real text progress keeps the bounded stream idle timer meaningful;
          // metadata is never relied on to extend it.
          if (sent < text.length - 8) delta(text.slice(sent, sent + 8))
        }, 20000)
        timers.add(timer)
        await new Promise(resolve => { gates.set(record.index, { scenario, release: resolve }); response.once('close', resolve) })
        clearInterval(timer); timers.delete(timer); gates.delete(record.index)
        if (response.destroyed) return
      }
      delta(text.slice(sent, Math.max(sent, text.length >> 1)))
      event({ type: 'response.metadata', response_id: responseId, metadata: { safe_fixture: true } })
      delta(text.slice(sent))
      if (scenario === 'no-terminal') { response.end(); return }
      event({ type: 'response.metadata', response_id: responseId, metadata: { safe_fixture: true } })
      event({ type: 'response.completed', response: { id: responseId, status: 'completed', model,
        output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: scenario === 'inconsistent' ? 'Different completed text' : text }] }],
        usage: { input_tokens: 24, output_tokens: 64, total_tokens: 88 } } })
      response.end()
    } catch { if (record) record.fixtureError = true; response.destroy() }
  })
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const fixture = path.join(temporary, 'provider.json')
  fs.writeFileSync(fixture, JSON.stringify({ logPath: path.join(output, 'transport.ndjson'), loopbackReceiverPort: server.address().port,
    routes: [{ host, path: '/v1/responses', method: 'POST', model }] }))
  const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }
  delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
  const packaged = options.packaged === true
  return { root, appRoot, temporary, output, profile, requests, build: buildIdentity(packaged),
    launch: { executablePath: packaged ? path.join(appRoot, 'release/win-unpacked/HoodMagic.exe') : appRequire('electron'), cwd: root, env, timeout: 60000,
      args: [...(packaged ? [] : [appRoot]), '--user-data-dir=' + profile, '--provider-chain-test', '--use-angle=d3d11-warp'] },
    release(scenario) { const held = [...gates.values()].filter(value => !scenario || value.scenario === scenario); for (const value of held) value.release(); return held.length },
    async close() { for (const timer of timers) clearInterval(timer); for (const gate of gates.values()) gate.release(); for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)) },
  }
}

async function createImage(directory) {
  const width = 1920, height = 1080, channels = 3, raw = Buffer.alloc(width * height * channels)
  let random = 0x19201080
  for (let i = 0; i < raw.length; i++) { random ^= random << 13; random ^= random >>> 17; random ^= random << 5; raw[i] = random & 255 }
  // A broad blue rectangle makes the synthetic reference recognizable.
  for (let y = 300; y < 780; y++) for (let x = 500; x < 1420; x++) { const at = (y * width + x) * 3; raw[at] = 30; raw[at + 1] = 100; raw[at + 2] = 230 }
  const bytes = await appRequire('sharp')(raw, { raw: { width, height, channels } }).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()
  const file = path.join(directory, 'normal-non-sensitive-reference.jpg'); fs.writeFileSync(file, bytes)
  return { file, bytes, facts: { width, height, bytes: bytes.length, sha256: digest(bytes), mimeType: 'image/jpeg' } }
}

module.exports = { createSession, createImage, summarizeRequest, resultText, digest }
