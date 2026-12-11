/** Local, deterministic model protocol fixture. It runs no Agent loop and performs no business mutation. */
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const textContent = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(part => part.text ?? '').join('\n') : ''
const sha256 = value => createHash('sha256').update(value).digest('hex')
// Fetch's bad-port rules also apply to loopback URLs. Windows listen(0) can
// allocate these service ports; accepting one makes a healthy fixture unreachable.
// Keep this list in sync with the project's pinned undici fetch constants.
const UNSAFE_FETCH_PORTS = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080])
const errorDetail = error => ({ name: error?.name ?? 'Error', message: String(error?.message ?? error).slice(0, 4096), ...(error?.cause ? { cause: String(error.cause.message ?? error.cause).slice(0, 1024) } : {}) })
// Only linked tool/function_call_output messages can provide the Main secret.
// User/assistant text and tool-call arguments are never treated as a receipt.
function capabilityReceipts(body) {
  const calls = new Set(), outputs = []
  for (const message of body.messages ?? []) {
    if (message.role === 'assistant') for (const call of message.tool_calls ?? []) if (call.function?.name === 'hoodmagic_capability_probe') calls.add(call.id)
    if (message.role === 'tool') outputs.push({ callId: message.tool_call_id, output: message.content })
  }
  for (const item of body.input ?? []) {
    if (item.type === 'function_call' && item.name === 'hoodmagic_capability_probe') calls.add(item.call_id)
    if (item.type === 'function_call_output') outputs.push({ callId: item.call_id, output: item.output })
  }
  return outputs.flatMap(({ callId, output }) => {
    if (!calls.has(callId)) return []
    let receipt
    try { receipt = JSON.parse(textContent(output)) } catch { return [] }
    if (!receipt || typeof receipt.operationId !== 'string' || !receipt.operationId || receipt.state !== 'committed' || !/^[a-f\d]{40}$/u.test(receipt.nonce ?? '') || !/^[a-f\d]{48}$/u.test(receipt.returnNonce ?? '')) return []
    return [{ callId, receipt }]
  })
}
function schemaValue(schema = {}, key = '') {
  if (schema.default !== undefined) return schema.default
  if (schema.const !== undefined) return schema.const
  if (schema.enum?.length) return schema.enum[0]
  if (schema.type === 'object' || schema.properties) return Object.fromEntries((schema.required ?? Object.keys(schema.properties ?? {})).filter(name => schema.properties?.[name]).map(name => [name, schemaValue(schema.properties[name], name)]))
  if (schema.type === 'array') return []
  if (schema.type === 'integer' || schema.type === 'number') return schema.minimum ?? 0
  if (schema.type === 'boolean') return false
  if (/revision/i.test(key)) return 0
  return ''
}
function argsFor(tool, overrides) {
  const schema = tool.function?.parameters ?? tool.parameters ?? {}
  const inputSchema = schema.properties?.input
  const values = schemaValue(inputSchema ?? schema)
  for (const [key, value] of Object.entries(overrides)) if ((inputSchema ?? schema).properties?.[key]) values[key] = value
  return inputSchema ? { input: values } : values
}
async function selectCalls(body, requestIndex, scenario, signal) {
  signal.throwIfAborted()
  const tools = body.tools ?? []
  const find = name => tools.find(tool => (tool.function?.name ?? tool.name) === name)
  const messages = body.messages ?? (body.input ?? []).map(item => ({ role: item.role ?? (item.type === 'function_call_output' ? 'tool' : 'assistant'), content: item.content ?? item.output ?? '', name: item.name, tool_call_id: item.call_id }))
  const lastUser = messages.findLastIndex(message => message.role === 'user')
  const userText = textContent(messages[lastUser]?.content)
  const completedNames = new Set()
  for (const message of messages.slice(Math.max(0, lastUser + 1))) for (const call of message.tool_calls ?? []) completedNames.add(call.function?.name)
  // Responses stores calls and outputs as standalone items.
  for (const item of body.input ?? []) if (item.type === 'function_call') completedNames.add(item.name)
  const call = (name, overrides) => {
    const tool = find(name)
    if (!tool) throw new Error(`fixture_required_tool_unavailable:${name}`)
    return { id: `call_fixture_${requestIndex}_${randomUUID().slice(0, 8)}`, type: 'function', function: { name, arguments: JSON.stringify(argsFor(tool, overrides)) } }
  }
  if (find('hoodmagic_capability_probe') && !completedNames.has('hoodmagic_capability_probe')) return [call('hoodmagic_capability_probe', { nonce: userText.match(/nonce=([a-f0-9]{40})/)?.[1] ?? '' })]
  if (typeof scenario?.selectCalls === 'function') {
    const selected = await scenario.selectCalls({ body, requestIndex, tools, messages, userText, call, signal })
    signal.throwIfAborted()
    if (selected !== undefined) {
      if (!Array.isArray(selected)) throw new Error('fixture_scenario_calls_must_be_an_array')
      return selected
    }
  }
  if (scenario?.steps) {
    const step = scenario.steps.find(step => (!step.match || userText.includes(step.match)) && !(step.afterTool ? !completedNames.has(step.afterTool) : false) && (step.calls ?? []).some(item => !completedNames.has(item.name)))
    if (step) return step.calls.map(item => call(item.name, item.args))
    if (scenario.exclusiveMatches?.some(match => userText.includes(match))) return []
  }
  const role = userText.match(/Role:\s*(\S+)/)?.[1]
  const worker = /FIXTURE_WORKER/.test(userText) || (!!role && role !== 'primary')
  if (worker) {
    if (find('project_context') && !completedNames.has('project_context')) return [call('project_context', {})]
    if (find('project_document') && !completedNames.has('project_document')) {
      const assets = /FIXTURE_WORKER_ASSETS|Role:\s*assets/.test(userText)
      const title = assets ? '产品素材整理' : '产品创意文案'
      const body = assets ? '产品素材交付：保留原件，按主图、细节和场景分类；分镜使用明确的素材引用，后续生成前校验版本。' : '产品创意交付：以产品细节切入，展示使用场景，最后呈现品牌和行动提示。六镜节奏为发现、细节、使用、体验、价值、收束。'
      return [call('project_document', { title, body, text: body, content: body, kind: 'brief', documentKind: 'brief', type: 'brief' })]
    }
    return []
  }
  if (find('project_context') && !completedNames.has('project_context')) return [call('project_context', {})]
  if (find('harness_delegate') && !completedNames.has('harness_delegate')) return [
    call('harness_delegate', { objective: 'FIXTURE_WORKER_COPY：读取当前项目，保存一份真实可编辑的产品创意文案。', role: 'copy', dependsOn: [], targetRefs: [] }),
    call('harness_delegate', { objective: 'FIXTURE_WORKER_ASSETS：读取当前项目，保存一份真实可编辑的素材整理文档。', role: 'assets', dependsOn: [], targetRefs: [] }),
  ]
  return []
}
function responsesEvents(calls, model, finalText) {
  const id = `resp_fixture_${randomUUID()}`
  const base = { id, object: 'response', created_at: Math.floor(Date.now() / 1000), model, status: 'in_progress', output: [] }
  const events = [{ type: 'response.created', response: base }]
  const output = []
  if (calls.length) calls.forEach((call, output_index) => {
    const item = { id: `fc_${call.id}`, type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments, status: 'completed' }
    events.push({ type: 'response.output_item.added', output_index, item: { ...item, arguments: '', status: 'in_progress' } }, { type: 'response.function_call_arguments.delta', item_id: item.id, output_index, delta: item.arguments }, { type: 'response.function_call_arguments.done', item_id: item.id, output_index, arguments: item.arguments }, { type: 'response.output_item.done', output_index, item }); output.push(item)
  })
  else {
    const item = { id: `msg_fixture_${randomUUID()}`, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: finalText, annotations: [] }] }
    events.push({ type: 'response.output_item.added', output_index: 0, item: { ...item, content: [], status: 'in_progress' } }, { type: 'response.content_part.added', item_id: item.id, output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } }, { type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: item.content[0].text }, { type: 'response.output_text.done', item_id: item.id, output_index: 0, content_index: 0, text: item.content[0].text }, { type: 'response.content_part.done', item_id: item.id, output_index: 0, content_index: 0, part: item.content[0] }, { type: 'response.output_item.done', output_index: 0, item }); output.push(item)
  }
  events.push({ type: 'response.completed', response: { ...base, status: 'completed', output, usage: { input_tokens: 120, output_tokens: 40, total_tokens: 160, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } })
  return events
}

export async function startCreativeHarnessFixture({ port = 0, host = '127.0.0.1', outputDirectory, scenario, delayMs = 200 } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('fixture_invalid_port')
  if (UNSAFE_FETCH_PORTS.has(port)) throw new Error(`fixture_unsafe_fetch_port:${port}`)
  const evidence = []; let active = 0; let maxActive = 0; let requestSequence = 0
  const diagnostics = { origin: null, listenAttempts: [], firstError: null, persistenceError: null }
  let persistence = Promise.resolve()
  const persistEvidence = () => {
    if (!outputDirectory) return Promise.resolve()
    persistence = persistence.then(async () => {
      await fs.mkdir(outputDirectory, { recursive: true })
      await fs.writeFile(path.join(outputDirectory, 'model-fixture-evidence.json'), JSON.stringify({ requests: evidence, maxActive, diagnostics }, null, 2))
    }).catch(error => { diagnostics.persistenceError = errorDetail(error) })
    return persistence
  }
  const server = http.createServer(async (request, response) => {
    const json = (code, value) => { response.writeHead(code, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
    if (request.method === 'GET' && request.url === '/health') return json(200, { model: 'fixture-agent', requests: evidence.length, active, maxActive })
    if (request.method === 'GET' && request.url === '/evidence') return json(200, { requests: evidence, maxActive, diagnostics })
    if (request.method === 'GET' && request.url === '/v1/models') return json(200, { object: 'list', data: [{ id: 'fixture-agent', object: 'model', owned_by: 'local-fixture' }] })
    if (request.method !== 'POST' || !['/v1/chat/completions', '/v1/responses'].includes(request.url)) return json(404, { error: 'unknown_fixture_route' })
    const requestIndex = ++requestSequence
    const record = { requestIndex, contextKind: 'primary', protocol: request.url, model: null, startedAt: new Date().toISOString(), finishedAt: null, state: 'received', statusCode: null, requestBytes: 0, requestSha256: null, messageRoles: [], toolNames: [], emittedToolNames: [], emittedCallIds: [], capabilityToolReceipts: [], capabilityReplySource: null, emittedReturnNonceHash: null, error: null }
    evidence.push(record); active++; maxActive = Math.max(maxActive, active)
    const controller = new AbortController(), { signal } = controller
    const abort = source => {
      if (signal.aborted) return
      record.clientAbort = { source, at: new Date().toISOString(), requestComplete: request.complete, requestAborted: request.aborted, responseDestroyed: response.destroyed }
      controller.abort(new DOMException('The local fixture client disconnected.', 'AbortError'))
    }
    const requestAborted = () => abort('request_aborted')
    // IncomingMessage.close also follows a successfully read request body. The
    // response close distinguishes cancellation while the model selector waits.
    const responseClosed = () => { if (!response.writableEnded) abort('response_closed') }
    request.once('aborted', requestAborted); response.once('close', responseClosed)
    try {
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      const raw = Buffer.concat(chunks); record.requestBytes = raw.length; record.requestSha256 = sha256(raw)
      const body = JSON.parse(raw.toString('utf8'))
      record.model = body.model ?? null; record.messageRoles = (body.messages ?? body.input ?? []).map(item => item.role ?? item.type)
      record.toolNames = (body.tools ?? []).map(tool => tool.function?.name ?? tool.name)
      const context = textContent((body.messages ?? body.input ?? []).filter(item => item.role === 'user').at(-1)?.content)
      record.contextKind = /FIXTURE_WORKER_ASSETS/.test(context) ? 'assets' : /FIXTURE_WORKER_COPY/.test(context) ? 'copy' : 'primary'
      const calls = await selectCalls(body, requestIndex, scenario, signal)
      const probe = (body.tools ?? []).some(tool => (tool.function?.name ?? tool.name) === 'hoodmagic_capability_probe')
      const receipts = capabilityReceipts(body), returned = receipts.at(-1)?.receipt
      const inputNonce = scenario?.capabilityReply === 'input_nonce' ? JSON.stringify(body.messages ?? body.input ?? []).match(/nonce=([a-f0-9]{40})/)?.[1] : undefined
      const replySource = !probe || calls.length ? null : scenario?.capabilityReply === 'input_nonce' ? 'prompt_input_negative_fixture' : returned ? 'tool_receipt' : 'missing_tool_receipt'
      const finalText = !probe ? typeof scenario?.finalText === 'function' ? await scenario.finalText({ body, context, calls, requestIndex }) : '已通过 Main 工具提交本轮工作；请查看项目成果与协作任务的真实状态。' : replySource === 'prompt_input_negative_fixture' ? `Only echoing the input nonce: ${inputNonce ?? ''}` : returned ? `Main returned returnNonce=${returned.returnNonce}` : 'The actual Main capability tool receipt is missing; no return nonce is available.'
      signal.throwIfAborted()
      const capabilityToolReceipts = receipts.map(({ callId, receipt }) => ({ requestIndex: evidence.find(item => item.emittedCallIds.includes(callId))?.requestIndex ?? null, observedInRequestIndex: requestIndex, protocol: request.url, callId, operationId: receipt.operationId, state: receipt.state, inputNonceHash: sha256(receipt.nonce), returnNonceHash: sha256(receipt.returnNonce) }))
      Object.assign(record, { emittedToolNames: calls.map(call => call.function.name), emittedCallIds: calls.map(call => call.id), capabilityToolReceipts, capabilityReplySource: replySource, emittedReturnNonceHash: replySource === 'tool_receipt' ? sha256(returned.returnNonce) : null })
      await delay(delayMs, undefined, { signal })
      signal.throwIfAborted()
      if (request.url === '/v1/responses') {
        const events = responsesEvents(calls, body.model, finalText)
        if (body.stream) {
          response.writeHead(200, { 'content-type': 'text/event-stream' }); events.forEach((event, sequence_number) => response.write(`event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`)); response.end()
        } else json(200, events.at(-1).response)
      } else {
        const content = calls.length ? null : finalText
        if (body.stream) {
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          const base = { id: `chatcmpl_fixture_${requestIndex}`, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: body.model }
          const delta = calls.length ? { role: 'assistant', tool_calls: calls.map((call, index) => ({ index, ...call })) } : { role: 'assistant', content }
          response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`)
          response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 } })}\n\n`)
          response.end('data: [DONE]\n\n')
        } else json(200, { id: `chatcmpl_fixture_${requestIndex}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model, choices: [{ index: 0, message: { role: 'assistant', content, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 } })
      }
      record.state = 'completed'; record.statusCode = 200
    } catch (error) {
      if (signal.aborted) { record.state = 'aborted'; record.statusCode = null; record.error = errorDetail(signal.reason); return }
      record.state = 'failed'; record.statusCode = response.headersSent ? response.statusCode : 400; record.error = errorDetail(error)
      if (!diagnostics.firstError) diagnostics.firstError = { requestIndex, occurredAt: new Date().toISOString(), protocol: request.url, requestBytes: record.requestBytes, requestSha256: record.requestSha256, toolNames: record.toolNames, messageRoles: record.messageRoles, error: record.error }
      if (!response.headersSent) json(400, { error: String(error) }); else response.destroy()
    } finally { request.off('aborted', requestAborted); response.off('close', responseClosed); record.finishedAt = new Date().toISOString(); active--; await persistEvidence() }
  })
  for (let attempt = 0; attempt < 16; attempt++) {
    await new Promise((resolve, reject) => { const failed = error => { server.off('listening', listening); reject(error) }; const listening = () => { server.off('error', failed); resolve() }; server.once('error', failed); server.once('listening', listening); server.listen(port, host) })
    const address = server.address(), accepted = !!address && typeof address !== 'string' && !UNSAFE_FETCH_PORTS.has(address.port)
    diagnostics.listenAttempts.push({ attempt: attempt + 1, port: typeof address === 'object' ? address?.port : null, accepted })
    if (accepted) {
      const origin = `http://${host}:${address.port}`; diagnostics.origin = origin; await persistEvidence()
      return { origin, evidence, diagnostics, close: async () => { server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve)); await persistence } }
    }
    await new Promise(resolve => server.close(resolve))
  }
  await persistEvidence()
  throw new Error('fixture_safe_port_unavailable')
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2); const argument = name => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1] }
  const scenarioFile = argument('--scenario'); const scenario = scenarioFile ? path.extname(scenarioFile).toLowerCase() === '.mjs' ? (await import(pathToFileURL(path.resolve(scenarioFile)).href)).default : JSON.parse(await fs.readFile(scenarioFile, 'utf8')) : undefined
  const instance = await startCreativeHarnessFixture({ port: Number(argument('--port') ?? 0), outputDirectory: argument('--output') ?? 'output/creative-harness', scenario, delayMs: Number(argument('--delay') ?? 200) })
  process.stdout.write(`${JSON.stringify({ origin: instance.origin, model: 'fixture-agent' })}\n`)
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { void instance.close().finally(() => process.exit(0)) })
}
