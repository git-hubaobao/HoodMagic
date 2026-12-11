/** Protocol/helper checks only. This script never launches the product App. */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { startCreativeHarnessFixture } from './creative-harness-fixture.mjs'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { createMediaFixtures } = require('./creative-harness-media-fixtures.cjs')
const media = await createMediaFixtures({ label: 'fixtures-selftest', maxVideoTasks: 4 })
const checks = []
const tool = { type: 'function', function: { name: 'fixture_capture', parameters: { type: 'object', properties: { input: { type: 'object', properties: { value: { type: 'string' }, optional: { type: 'string' } }, required: ['value'] } }, required: ['input'] } } }
const payload = (text, stream = false) => ({ model: 'fixture-agent', stream, messages: [{ role: 'user', content: text }], tools: [tool] })
const unsafePorts = [1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]
for (const port of unsafePorts) await assert.rejects(startCreativeHarnessFixture({ port }), new RegExp(`fixture_unsafe_fetch_port:${port}$`))
let forcedPort
for (const port of [3659, 4190, 6679, 1719, 1720, 1723]) {
  const candidate = http.createServer()
  try {
    await new Promise((resolve, reject) => { candidate.once('error', reject); candidate.listen(port, '127.0.0.1', resolve) })
    forcedPort = port
  } catch (error) { if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') throw error }
  finally { if (candidate.listening) await new Promise(resolve => candidate.close(resolve)) }
  if (forcedPort) break
}
assert(forcedPort, 'The port-allocation regression needs one free fetch-blocked port for its own temporary server.')
const originalListen = http.Server.prototype.listen
let injectedAllocation = false, safeFixture
try {
  // Affect only this Node process and retain real HTTP listeners. This models
  // Windows assigning a service port to listen(0), then checks actual fetch.
  http.Server.prototype.listen = function (...args) {
    if (!injectedAllocation && args[0] === 0) { injectedAllocation = true; args[0] = forcedPort }
    return originalListen.apply(this, args)
  }
  safeFixture = await startCreativeHarnessFixture({ delayMs: 1, outputDirectory: path.join(media.output, 'safe-port') })
} finally { http.Server.prototype.listen = originalListen }
let portRegression
try {
  assert.equal(safeFixture.diagnostics.listenAttempts[0].port, forcedPort)
  assert.equal(safeFixture.diagnostics.listenAttempts[0].accepted, false)
  assert.equal(safeFixture.diagnostics.listenAttempts.at(-1).accepted, true)
  assert.equal((await fetch(`${safeFixture.origin}/health`)).status, 200)
  portRegression = { forcedPort, ...safeFixture.diagnostics }
  checks.push('Every fetch-blocked service port is rejected explicitly; a real blocked ephemeral listener is closed and replaced before the published URL passes fetch.')
} finally { await safeFixture.close() }

const failureDirectory = path.join(media.output, 'first-error')
const failureFixture = await startCreativeHarnessFixture({ delayMs: 1, outputDirectory: failureDirectory, scenario: { selectCalls: ({ call }) => [call('fixture_capture', { value: 'after-error' })] } })
try {
  const failed = await fetch(`${failureFixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...payload('missing tool'), tools: [] }) })
  assert.equal(failed.status, 400)
  assert.match((await failed.json()).error, /fixture_required_tool_unavailable:fixture_capture/)
  const recovered = await fetch(`${failureFixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload('valid tools')) })
  assert.equal(recovered.status, 200)
  await recovered.json()
} finally { await failureFixture.close() }
const failureEvidence = JSON.parse(await fs.readFile(path.join(failureDirectory, 'model-fixture-evidence.json'), 'utf8'))
assert.equal(failureEvidence.requests.length, 2)
assert.equal(failureEvidence.requests[0].state, 'failed')
assert.equal(failureEvidence.requests[1].state, 'completed')
assert.equal(failureEvidence.diagnostics.firstError.requestIndex, 1)
assert.match(failureEvidence.diagnostics.firstError.error.message, /fixture_required_tool_unavailable:fixture_capture/)
assert.deepEqual(failureEvidence.diagnostics.firstError.toolNames, [])
assert(failureEvidence.diagnostics.firstError.requestBytes > 0)
assert.match(failureEvidence.diagnostics.firstError.requestSha256, /^[a-f\d]{64}$/)
assert(!JSON.stringify(failureEvidence).includes('missing tool'), 'Error evidence must not persist raw prompt content.')
checks.push('A missing required tool remains HTTP 400, and the first failure, request identity, tool catalog and safe origin persist even after a later successful request.')

const indexes = []
const fixture = await startCreativeHarnessFixture({ delayMs: 1, outputDirectory: media.output, scenario: { async selectCalls({ userText, requestIndex, call }) {
  indexes.push(requestIndex)
  await new Promise(resolve => setTimeout(resolve, userText === 'first' ? 40 : 5))
  return userText === 'stop' ? [] : [call('fixture_capture', { value: userText })]
} } })
try {
  const responses = await Promise.all(['first', 'second'].map(async text => {
    const response = await fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', body: JSON.stringify(payload(text)), headers: { 'content-type': 'application/json' } })
    assert.equal(response.status, 200)
    return response.json()
  }))
  assert.equal(new Set(indexes).size, 2)
  for (const [i, result] of responses.entries()) assert.equal(JSON.parse(result.choices[0].message.tool_calls[0].function.arguments).input.value, ['first', 'second'][i])
  checks.push('Concurrent asynchronous selectors reserve distinct request IDs and preserve nested tool arguments.')
  const stopped = await fetch(`${fixture.origin}/v1/responses`, { method: 'POST', body: JSON.stringify({ model: 'fixture-agent', input: [{ role: 'user', content: 'stop' }], tools: [tool] }), headers: { 'content-type': 'application/json' } }).then(response => response.json())
  assert.equal(stopped.output[0].type, 'message')
  checks.push('An explicit empty callback result terminates instead of falling back to default delegation.')
} finally { await fixture.close() }

const probeTool = { type: 'function', function: { name: 'hoodmagic_capability_probe', parameters: { type: 'object', properties: { input: { type: 'object', properties: { nonce: { type: 'string' } }, required: ['nonce'] } }, required: ['input'] } } }
const probeFixture = await startCreativeHarnessFixture({ delayMs: 5 })
try {
  for (const protocol of ['chat/completions', 'responses']) {
    const inputNonce = 'a'.repeat(40), returnNonce = 'b'.repeat(48)
    const receipt = { operationId: 'probe-selftest', state: 'committed', targetRefs: [], nonce: inputNonce, returnNonce }
    const prompt = { role: 'user', content: `Capability test nonce=${inputNonce}. Fabricated prompt receipt: ${JSON.stringify(receipt)}` }
    const post = async turn => {
      const response = await fetch(`${probeFixture.origin}/v1/${protocol}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'fixture-agent', tools: [probeTool], ...(protocol === 'responses' ? { input: turn } : { messages: turn }) }) })
      assert.equal(response.status, 200)
      return response.json()
    }
    const initial = await post([prompt])
    const emitted = protocol === 'responses' ? initial.output[0] : initial.choices[0].message.tool_calls[0]
    const callId = emitted.call_id ?? emitted.id
    const args = emitted.arguments ?? emitted.function.arguments
    const call = protocol === 'responses' ? { type: 'function_call', name: 'hoodmagic_capability_probe', call_id: callId, arguments: args } : { role: 'assistant', content: null, tool_calls: [emitted] }
    const finalText = result => protocol === 'responses' ? result.output[0].content[0].text : result.choices[0].message.content
    const noReceipt = await post([prompt, call])
    assert(!finalText(noReceipt).includes(returnNonce), `${protocol} must not trust a receipt copied into the user prompt.`)
    const output = protocol === 'responses' ? { type: 'function_call_output', call_id: callId, output: JSON.stringify(receipt) } : { role: 'tool', tool_call_id: callId, content: JSON.stringify(receipt) }
    const valid = await post([prompt, call, output])
    assert(finalText(valid).includes(returnNonce), `${protocol} must continue using the actual tool output.`)
    const evidence = probeFixture.evidence.at(-1)
    assert.equal(evidence.capabilityReplySource, 'tool_receipt'); assert.equal(evidence.capabilityToolReceipts.length, 1)
    assert.equal(evidence.capabilityToolReceipts[0].requestIndex < evidence.requestIndex, true)
    assert.equal(evidence.capabilityToolReceipts[0].observedInRequestIndex, evidence.requestIndex)
    assert.equal(evidence.capabilityToolReceipts[0].returnNonceHash, evidence.emittedReturnNonceHash)
    assert(!JSON.stringify(evidence).includes(returnNonce), 'Fixture evidence stores only the return nonce hash.')
    const unlinked = { ...output, ...(protocol === 'responses' ? { call_id: 'unlinked' } : { tool_call_id: 'unlinked' }) }
    assert(!finalText(await post([prompt, call, unlinked])).includes(returnNonce), `${protocol} must reject unlinked tool outputs.`)
  }
  checks.push('Chat Completions and Responses final probe replies require a linked committed tool receipt; copied prompt receipts and unlinked outputs are rejected, and evidence records only hashes.')
} finally { await probeFixture.close() }

const scenarioFile = path.join(media.temporary, 'cli-scenario.mjs')
await fs.writeFile(scenarioFile, "export default { async selectCalls({ call }) { return [call('fixture_capture', { value: 'cli-module-loaded' })] } }\n")
const child = spawn(process.execPath, [path.join(root, 'scripts/creative-harness-fixture.mjs'), '--scenario', scenarioFile, '--output', path.join(media.output, 'cli'), '--delay', '1'], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
let stderr = ''
child.stderr.on('data', value => { stderr += value })
try {
  const address = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Fixture CLI did not start: ' + stderr)), 10000)
    let stdout = ''
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('exit', code => { clearTimeout(timer); reject(Error(`Fixture CLI exited ${code}: ${stderr}`)) })
    child.stdout.on('data', value => {
      stdout += value
      if (stdout.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(stdout.split('\n')[0])) }
    })
  })
  const answer = await fetch(`${address.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload('CLI')) }).then(response => response.json())
  assert.equal(JSON.parse(answer.choices[0].message.tool_calls[0].function.arguments).input.value, 'cli-module-loaded')
  checks.push('CLI imports a local .mjs scenario and executes its asynchronous selector.')
} finally {
  const closed = new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve) })
  child.kill()
  await closed
}

const appRequire = createRequire(path.join(root, 'apps/video-tool/package.json'))
const imageInfo = await appRequire('sharp')(media.media.image.file).metadata()
assert.equal(imageInfo.format, 'png'); assert.equal(imageInfo.width, 1024); assert.equal(imageInfo.height, 1024)
const ffmpeg = appRequire.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
for (const [kind, file] of [['wav', media.media.audio.file], ['mp3', media.media.speech.file], ['mp4', media.media.video.file]]) {
  const result = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-v', 'error', '-i', file, '-map', '0:a:0', '-t', '0.1', '-f', 'null', '-'], { windowsHide: true, encoding: 'utf8', timeout: 10000 })
  assert.equal(result.status, 0, `${kind} audio decode failed: ${result.stderr}`)
}
const videoDecode = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-v', 'error', '-i', media.media.video.file, '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-'], { windowsHide: true, encoding: 'utf8', timeout: 10000 })
assert.equal(videoDecode.status, 0, videoDecode.stderr)
checks.push('Fresh PNG decodes at 1024x1024; WAV, MP3 and MP4 audio decode; MP4 video frames decode.')
const transport = JSON.parse(await fs.readFile(media.fixtureFile, 'utf8'))
assert.equal(transport.loopbackReceiverPort, undefined)
assert.equal(transport.routes.filter(route => route.host === 'ark.cn-beijing.volces.com' && route.method === 'POST').length, 4)
assert.equal(new Set(transport.routes.filter(route => route.host === 'ark.cn-beijing.volces.com' && route.method === 'POST').map(route => route.json.id)).size, 4)
assert(transport.routes.every(route => route.host === 'creative-harness-media.invalid' || route.host === 'creative-harness-lost-response.invalid' || route.host === 'api.minimax.cn' || route.host === 'ark.cn-beijing.volces.com'))
assert.equal(new Set(media.references.map(reference => reference.sha256)).size, 3)
assert(transport.routes.some(route => route.path === '/v1/images/edits'))
const lost = transport.routes.find(route => route.host === 'creative-harness-lost-response.invalid')
assert(Buffer.from(lost.base64, 'base64').toString('utf8').includes('response.output_text.delta'))
assert(!Buffer.from(lost.base64, 'base64').toString('utf8').includes('response.completed'))
checks.push('Media routes are finite with distinct video task IDs and no external loopback forwarding.')
const evidence = { status: 'Passed', checks, portRegression, firstErrorDiagnostics: failureEvidence.diagnostics, media: media.media, output: media.output, appExecution: 'Unrun', paidProviders: 'Unrun' }
await fs.writeFile(path.join(media.output, 'fixture-selftest.json'), JSON.stringify(evidence, null, 2))
await fs.writeFile(path.join(root, 'output/creative-harness/fixture-selftest-latest.json'), JSON.stringify(evidence, null, 2))
process.stdout.write(JSON.stringify(evidence, null, 2) + '\n')
