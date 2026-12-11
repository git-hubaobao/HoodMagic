'use strict'

// Caller owns the persistent Playwright Electron session. Native actions use
// visible controls or the explicitly granted MCP client; evaluate stages no
// authority and only reads public Main APIs / window geometry.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { createAssistantUxPackagedSession } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const appRequire = createRequire(path.resolve(__dirname, '../apps/video-tool/package.json'))
const { Client } = appRequire('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = appRequire('@modelcontextprotocol/sdk/client/streamableHttp.js')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const sectionOrder = ['general', 'api', 'models', 'storage', 'assistant', 'extensions', 'animation', 'network', 'tasks']

async function create(electronLauncher, options = {}) {
  const t = await createAssistantUxPackagedSession(electronLauncher, { ...options, output: options.output ?? path.resolve(__dirname, '../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/final-package-' + Date.now()) })
  t.s.report.status = 'Unrun'; t.s.save()
  t.report.inventory = [
    { claim: 'Default closed, explicit local connection and independent scope', functional: 'Actual Extensions controls enable, create grant; real SDK connects and reads scoped tools/resources/prompts', visual: 'Default state and credential masked in both languages', evidence: 'screenshots + status (no token)' },
    { claim: 'Shared Main native creation and human continuation', functional: 'MCP creates Chat, writes editable text; App opens exact task, human edits; Main revision and restart retained', visual: 'Native Chat editor and owning assistant session', evidence: 'receipts, local state, native screenshot' },
    { claim: 'Approval and original operation recovery', functional: 'Manual review through owning session; SDK disconnect/reconnect reads original operation; revoke rejects old credential', visual: 'Actual approval card and revoke state', evidence: 'scope/operation identities and exact receipt' },
    { claim: 'Existing settings and responsive UI', functional: 'Nine sections, real theme/language preferences and current-work attachment after save', visual: 'Dark/light, zh/en, 1280×820 and 800×640 at zoom 100/125%', evidence: 'geometry + native screenshots' },
    { claim: 'Exploration: missing grant, duplicate identity, restart', functional: 'Unauthorized request rejected; same operation does not duplicate; grant persists independently of transport', visual: 'No duplicate native work; retained original text', evidence: 'SDK errors, snapshot counters, restart receipts' },
  ]
  t.report.boundary = 'Actual packaged Windows App and production Main/preload/SQLite, local explicitly granted MCP SDK client. Local deterministic model/media fixtures are deny-by-default and need no paid model/media/OAuth requests. This script does not prove real-model autonomous planning or physical Windows IME.'
  t.report.runtimeVersions = await t.s.app.evaluate(({ app }) => ({ app: app.getVersion(), electron: process.versions.electron, node: process.versions.node, chromium: process.versions.chrome, platform: process.platform }))
  t.report.sourcePins = (() => { const file = path.resolve(__dirname, '../apps/video-tool/package.json'), value = JSON.parse(fs.readFileSync(file, 'utf8')); return { file, app: value.version, mcpSdk: value.dependencies['@modelcontextprotocol/sdk'], openCodeSdk: value.dependencies['@opencode-ai/sdk'] } })()
  t.report.optionalProtocol = { tasks: 'Unrun', elicitation: 'Unrun', progress: 'Unrun', subscriptions: 'Unrun', oauthDiscovery: 'Unrun', explanation: 'Not advertised or implemented; base tools/resources/prompts use explicit local Bearer credentials.' }
  t.save(); return t
}
async function openSettings(t, section) {
  const p = t.s.page
  await t.s.click(p.locator('.app-settings-button'), 'open ordinary Settings')
  await p.locator('.settings-modal').waitFor()
  assert.deepEqual(await p.locator('.settings-nav button').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-settings-section'))), sectionOrder)
  if (section !== 'general') await t.s.click(p.locator(`.settings-nav button[data-settings-section="${section}"]`), 'open existing ' + section + ' settings')
}
async function closeSettings(t) {
  await t.s.click(button(t.s.page.locator('.settings-modal'), rx('关闭', 'Close')).first(), 'close Settings')
  await t.s.page.locator('.settings-modal').waitFor({ state: 'hidden' })
}
async function policy(t, value) {
  // The native settings form disables Save when nothing changed. Reuse the
  // already persisted review policy instead of attempting to save the same
  // selected value a second time during independent helper checks.
  if ((await t.api({ type: 'settings' })).result.settings.reviewPolicy === value) return
  await openSettings(t, 'assistant')
  const p = t.s.page
  await t.s.click(button(p, rx('执行审核', 'Execution review')), 'choose actual review policy')
  await t.s.click(p.getByRole('option', { name: value === 'manual' ? rx('逐次审核修改操作', 'Review each action that changes work') : rx('自动执行已授权操作', 'Run authorized actions automatically') }), 'persist exact review policy')
  await p.keyboard.press('Escape')
  await t.s.click(button(p.locator('.creative-settings'), rx('保存', 'Save')), 'save review policy')
  await waitFor(async () => (await t.api({ type: 'settings' })).result.settings.reviewPolicy === value, 'persisted review policy')
  await closeSettings(t)
}
async function connect(t, options = {}) {
  const client = new Client({ name: 'HoodMagic final package explicit-token fixture', version: '1' }, { capabilities: {} })
  const requestFetch = options.fetch ?? fetch
  const transport = new StreamableHTTPClientTransport(new URL(t.mcp.endpoint), { ...options, fetch: async (url, init) => {
    const response = await requestFetch(url, init)
    const request = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    if (request?.method === 'initialize' && response.ok) {
      const value = await response.clone().json()
      t.protocol = { requested: request.params.protocolVersion, negotiated: value.result.protocolVersion, serverInfo: value.result.serverInfo }
    }
    return response
  }, requestInit: { headers: { Authorization: 'Bearer ' + t.mcp.token } } })
  await client.connect(transport); t.client = client; t.transport = transport; return client
}
async function runMcp(t) {
  const p = t.s.page
  await t.check('native-package-initial-window-and-default-closed', async () => {
    const initial = await p.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight }))
    assert(initial.scrollWidth <= initial.width + 1)
    await t.capture('01-as-launched')
    assert.equal((await t.api({ type: 'localMcpStatus' })).result.enabled, false)
    await t.s.click(p.locator('.app-navigation-rail').getByRole('button', { name: rx('创作助手', 'Creative Assistant'), exact: true }), 'open Creative Assistant')
    await t.s.click(button(p, rx('会话项目', 'Chat project')), 'open composer project menu')
    await t.s.click(p.getByRole('listbox').getByRole('option', { name: rx('新建项目…', 'New project…'), exact: true }), 'new project in existing menu')
    await p.getByRole('textbox', { name: rx('项目名称', 'Project name'), exact: true }).fill('Native MCP final package')
    await t.s.click(button(p, rx('建立项目', 'Create project')), 'create native project')
    const state = await waitFor(async () => { const state = await t.s.snapshot(); return state.projects.find(row => row.value.title === 'Native MCP final package') && state }, 'actual project')
    t.identity = { projectId: state.projects[0].id, sessionId: state.sessions[0].id }
    return { initial, identity: t.identity, defaultClosed: true }
  })
  await t.check('native-package-explicit-client-and-protocol', async () => {
    await openSettings(t, 'extensions')
    const region = p.locator('.creative-local-native-mcp')
    await region.locator('[data-native-mcp-state=disabled]').waitFor()
    await t.capture('02-mcp-default-closed')
    await region.getByRole('textbox', { name: rx('本机端口', 'Local port'), exact: true }).fill('0')
    await t.s.click(button(region, rx('启用本机接口', 'Enable local endpoint')), 'explicitly enable loopback endpoint')
    await region.locator('[data-native-mcp-state=listening]').waitFor()
    await t.s.click(region.locator('summary').filter({ hasText: rx('客户端授权', 'Client grants') }), 'open client grants in existing section')
    await region.getByRole('textbox', { name: rx('客户端名称', 'Client name'), exact: true }).fill('Final package client')
    await t.s.click(button(region, rx('所属项目', 'Bound project')), 'select Main project grant')
    await t.s.click(p.getByRole('option', { name: 'Native MCP final package', exact: true }), 'bind exact current project')
    await p.keyboard.press('Escape')
    await t.s.click(button(region, rx('创建客户端及独立会话', 'Create client and independent conversation')), 'create client and independent Main conversation')
    await region.locator('.creative-native-mcp-credential input[type=password]').waitFor()
    const status = (await t.api({ type: 'localMcpStatus' })).result, client = status.clients.find(row => row.name === 'Final package client')
    assert(client && client.sessionId !== t.identity.sessionId)
    t.mcp = { token: await region.locator('.creative-native-mcp-credential input[type=password]').inputValue(), endpoint: status.endpoint, binding: client }
    await t.capture('03-local-grant-credential-masked')
    await t.s.click(button(region, rx('收起凭据', 'Dismiss credential')), 'dismiss sensitive credential')
    await closeSettings(t)
    await connect(t)
    const tools = [], pages = []; let cursor
    do { const page = await t.client.listTools(cursor ? { cursor } : {}); tools.push(...page.tools); pages.push(page.tools.length); cursor = page.nextCursor } while (cursor)
    const resources = await t.client.listResources(), prompts = await t.client.listPrompts()
    assert(tools.some(tool => tool.name === 'project_create_task') && tools.some(tool => tool.name === 'chat_text_write'))
    assert.equal(prompts.prompts.length, 5); assert.equal(resources.resources.length, 6)
    assert.deepEqual(t.client.getServerCapabilities(), { tools: {}, resources: {}, prompts: {} })
    assert.equal(t.protocol.negotiated, '2025-11-25')
    const resourceReads = []
    for (const resource of resources.resources) {
      const read = await t.client.readResource({ uri: resource.uri })
      assert(read.contents.length > 0 && read.contents.every(item => typeof item.text === 'string' && item.text.length > 0))
      resourceReads.push({ uri: resource.uri, contentCount: read.contents.length, characters: read.contents.reduce((size, item) => size + item.text.length, 0) })
    }
    const promptReads = []
    for (const prompt of prompts.prompts) {
      const read = await t.client.getPrompt({ name: prompt.name, arguments: { goal: 'Inspect and continue an editable native work.' } })
      assert(read.messages.some(message => message.content.type === 'text' && message.content.text.includes('Inspect and continue')))
      promptReads.push({ name: prompt.name, messageCount: read.messages.length })
    }
    const templates = await t.client.listResourceTemplates()
    assert.equal(templates.resourceTemplates.length, 1)
    await assert.rejects(() => t.client.readResource({ uri: 'hoodmagic://native/another-client/context' }))
    return { status, protocol: t.protocol, sdkCapabilities: t.client.getServerCapabilities(), tools: tools.map(tool => tool.name), pageCounts: pages, resources: resourceReads, prompts: promptReads, resourceTemplates: templates.resourceTemplates, crossClientResourceDenied: true, tokenSavedToEvidence: false }
  })
  await policy(t, 'manual')
  await t.check('native-package-mcp-manual-review-in-owning-session', async () => {
    await t.s.click(p.locator(`[data-testid="creative-session-row"][data-session-id="${t.mcp.binding.sessionId}"]`), 'open independent client conversation')
    const pending = t.client.callTool({ name: 'project_create_task', arguments: { kind: 'chat', title: 'MCP editable native Chat' }, _meta: { 'hoodmagic/operationToken': 'package-create-native-chat-01' } })
    pending.catch(() => {})
    await waitFor(() => p.locator('.creative-tool-approval[data-approval-status=pending]').count(), 'actual Main pending approval')
    const approval = p.locator('.creative-tool-approval[data-approval-status=pending]').first()
    assert.equal(await approval.getAttribute('data-session-id'), t.mcp.binding.sessionId)
    await t.capture('04-owning-session-manual-review')
    await t.s.click(button(approval, rx('批准此次操作', 'Approve action')), 'approve this native creation')
    const result = await pending; assert.notEqual(result.isError, true)
    t.report.nativeContractVersion = result.structuredContent.contractVersion
    t.nativeTask = result.structuredContent.result.workspaceItemId
    assert(t.nativeTask); return { receipt: result.structuredContent, owningSessionId: t.mcp.binding.sessionId }
  })
  await t.check('native-package-necessary-text-decision-without-duplicate-review-or-model-start', async () => {
    const before = await t.s.modelRequestCount()
    const requested = await t.client.callTool({ name: 'request_decision', arguments: { question: '原生作品需要保留什么内容？ / What must this native work preserve?', choices: [], answerType: 'text', maxLength: 120 }, _meta: { 'hoodmagic/operationToken': 'package-required-text-decision-01' } })
    assert.notEqual(requested.isError, true)
    const decisionId = requested.structuredContent.result.decisionId
    const card = p.locator(`[data-decision-id="${decisionId}"]`)
    await card.waitFor()
    assert.equal(await p.locator('.creative-tool-approval[data-approval-status=pending]').count(), 0)
    const submit = button(card, rx('提交决定', 'Submit decision'))
    assert.equal(await submit.isDisabled(), true)
    await card.locator('textarea').fill('保留相同原生身份，允许人工继续编辑。 / Preserve native identity and human edits.')
    await t.s.click(submit, 'answer the required text decision in its owning conversation')
    await waitFor(async () => Number(await card.getAttribute('data-decision-revision')) === 2, 'durable human text decision')
    const read = await t.client.callTool({ name: 'read_decision', arguments: { decisionId } })
    assert.equal(read.structuredContent.result.state, 'answered')
    assert.equal(read.structuredContent.result.sessionId, t.mcp.binding.sessionId)
    assert.equal(typeof read.structuredContent.result.answer, 'string')
    t.humanTextDecision = { decisionId, answer: read.structuredContent.result.answer }
    assert.equal(await t.s.modelRequestCount(), before)
    await t.capture('04b-owning-session-text-decision')
    return { requested: requested.structuredContent, read: read.structuredContent, duplicateToolReview: false, noBuiltInModelStarted: true }
  })
  await t.check('native-package-necessary-choice-decision-and-external-client-read', async () => {
    const before = await t.s.modelRequestCount()
    const requested = await t.client.callTool({ name: 'request_decision', arguments: {
      question: '后续原生文本应采用哪个编辑原则？ / Which edit principle should the next native text use?',
      answerType: 'choice', choices: [
        { id: 'preserve_native_identity', label: '保留原生身份 / Preserve native identity' },
        { id: 'create_independent_copy', label: '创建独立副本 / Create an independent copy' },
      ],
    }, _meta: { 'hoodmagic/operationToken': 'package-required-choice-decision-01' } })
    assert.notEqual(requested.isError, true)
    const decisionId = requested.structuredContent.result.decisionId
    const waiting = await t.client.callTool({ name: 'read_decision', arguments: { decisionId } })
    assert.equal(waiting.structuredContent.result.state, 'waiting_user')
    assert.equal(waiting.structuredContent.result.sessionId, t.mcp.binding.sessionId)
    const card = p.locator(`[data-decision-id="${decisionId}"]`)
    await card.waitFor()
    assert.equal(await p.locator('.creative-tool-approval[data-approval-status=pending]').count(), 0)
    const submit = button(card, rx('提交决定', 'Submit decision'))
    assert.equal(await submit.isDisabled(), true)
    await t.s.click(card.getByRole('button', { name: /^(决定选项|Decision choice):/u }), 'open the actual owning-session choice control')
    await t.s.click(p.getByRole('option', { name: '保留原生身份 / Preserve native identity', exact: true }), 'choose the explicit native-edit principle')
    await p.keyboard.press('Escape')
    await t.s.click(submit, 'submit the human choice without a duplicate modification review')
    await waitFor(async () => Number(await card.getAttribute('data-decision-revision')) === 2, 'durable human choice decision')
    const read = await t.client.callTool({ name: 'read_decision', arguments: { decisionId } })
    const result = read.structuredContent.result
    assert.equal(result.state, 'answered'); assert.equal(result.sessionId, t.mcp.binding.sessionId)
    assert.equal(result.answer, 'preserve_native_identity')
    const selected = result.choices.find(choice => choice.id === result.answer)
    assert(selected && typeof selected.label === 'string')
    t.humanChoiceDecision = { decisionId, answer: result.answer, label: selected.label }
    assert.equal(await p.locator('.creative-tool-approval[data-approval-status=pending]').count(), 0)
    assert.equal(await t.s.modelRequestCount(), before)
    await t.capture('04c-owning-session-choice-decision')
    return { requested: requested.structuredContent, waiting: waiting.structuredContent, read: read.structuredContent,
      owningSessionId: t.mcp.binding.sessionId, duplicateToolReview: false, noBuiltInModelStarted: true,
      followup: 'The same external SDK client uses these Main-read human answers in the following native Chat write.' }
  })
  await policy(t, 'automatic')
  await t.check('native-package-mcp-native-text-and-original-reconnect', async () => {
    const before = await t.s.modelRequestCount()
    assert(t.humanTextDecision && t.humanChoiceDecision)
    const text = `MCP 原生作品 · Editable text from the explicit client.\nHuman text answer: ${t.humanTextDecision.answer}\nHuman choice: ${t.humanChoiceDecision.label} (${t.humanChoiceDecision.answer})`
    const input = { name: 'chat_text_write', arguments: { workspaceItemId: t.nativeTask, expectedRevision: 0, text }, _meta: { 'hoodmagic/operationToken': 'package-write-native-text-01' } }
    await t.client.close()
    let droppedResponses = 0
    // The real loopback request reaches production Main. Consume its actual
    // completed response, then discard it before the SDK can receive any result.
    // This is a client transport fault, not a fabricated Main unknown gate.
    await connect(t, { fetch: async (url, init) => {
      const response = await fetch(url, init)
      const request = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      if (request?.method === 'tools/call' && request.params?.name === input.name && request.params?._meta?.['hoodmagic/operationToken'] === input._meta['hoodmagic/operationToken']) {
        assert.equal(response.status, 200)
        await response.arrayBuffer(); droppedResponses++
        throw new TypeError('Local QA discarded the actual committed write response before SDK delivery')
      }
      return response
    } })
    await assert.rejects(() => t.client.callTool(input), /discarded the actual committed write response/u)
    assert.equal(droppedResponses, 1)
    await t.client.close(); await connect(t)
    const recovered = await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: 'package-write-native-text-01' } })
    assert.equal(recovered.structuredContent.state, 'completed')
    const first = recovered.structuredContent.receipt
    assert(first && first.effect === 'committed')
    t.nativeMessage = first.result.id
    const replay = await t.client.callTool(input)
    assert.deepEqual(replay.structuredContent, first)
    const list = await p.evaluate(id => window.videoTool.listChatTextMessages({ workspaceItemId: id, limit: 100 }), t.nativeTask)
    assert.equal(list.items.length, 1); assert.equal(list.items[0].id, t.nativeMessage)
    const saved = await p.evaluate(input => window.videoTool.getChatTextMessage(input), { workspaceItemId: t.nativeTask, messageId: t.nativeMessage })
    assert.equal(saved.text, text); assert.equal(await t.s.modelRequestCount(), before)
    return { receipt: first, recovered: recovered.structuredContent, nativeMessages: list.items.length, originalIdentityRetained: true, droppedActualClientResponses: droppedResponses, mainUnknownGateClaimed: false,
      humanTextDecision: t.humanTextDecision, humanChoiceDecision: t.humanChoiceDecision, nativeText: saved,
      humanAnswersReadAndUsedBySameExternalClient: true, noBuiltInModelStarted: true }
  })
  t.save(); return t
}
async function runNativeContinuation(t) {
  const p = t.s.page
  await t.check('native-package-actual-native-location-and-manual-continuation', async () => {
    await waitFor(() => button(p, 'MCP editable native Chat').count(), 'actual native child row')
    await t.s.click(button(p, 'MCP editable native Chat'), 'open exact Main-created native Chat')
    await t.s.click(button(p, rx('聊天媒体', 'Chat media')), 'open existing native Chat media switch')
    await t.s.click(p.getByRole('option', { name: rx('文本', 'Text'), exact: true }), 'use native text editor')
    await p.keyboard.press('Escape')
    const message = p.locator(`.chat-text-message[data-message-id="${t.nativeMessage}"]`)
    await message.waitFor()
    const before = await p.evaluate(input => window.videoTool.getChatTextMessage(input), { workspaceItemId: t.nativeTask, messageId: t.nativeMessage })
    await message.locator('textarea').fill('人工续改原生作品 · Preserve the native identity and advance its revision.')
    // Leave without an explicit save button to exercise the actual native host
    // barrier. The assistant must reference the saved version afterward.
    await t.s.click(p.locator('.app-navigation-rail').getByRole('button', { name: rx('创作助手', 'Creative Assistant'), exact: true }), 'leave native editor through save barrier')
    const after = await p.evaluate(input => window.videoTool.getChatTextMessage(input), { workspaceItemId: t.nativeTask, messageId: t.nativeMessage })
    assert(after.revision > before.revision); assert(after.text.includes('人工续改'))
    await t.s.click(button(p, rx('添加', 'Add')), 'open existing input Add surface')
    const attach = p.locator('[data-add-action=current]'); await attach.waitFor()
    await t.s.click(attach, 'attach current work after native save')
    await waitFor(() => p.locator('.creative-context-chips').count(), 'native input reference chip')
    await t.capture('05-native-human-continuation-and-current-work')
    const state = await t.s.snapshot(), session = state.sessions.find(row => row.id === t.mcp.binding.sessionId)
    t.human = { before, after }; return { before, after, sameNativeIdentity: true, editorLeaveSaved: true, selectedSessionId: session?.id, attachmentShown: true }
  })
  await t.check('native-package-restart-and-no-duplicate-submission', async () => {
    const before = await t.s.modelRequestCount(), status = (await t.api({ type: 'localMcpStatus' })).result
    await t.client.close(); await t.s.close(); await t.s.launch()
    const restored = (await t.api({ type: 'localMcpStatus' })).result
    assert.equal(restored.enabled, true); assert.equal(restored.listening, true)
    assert.deepEqual(restored.clients.map(row => [row.clientId, row.sessionId]), status.clients.map(row => [row.clientId, row.sessionId]))
    t.mcp.endpoint = restored.endpoint; await connect(t)
    const readback = await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: 'package-write-native-text-01' } })
    const message = await t.s.page.evaluate(input => window.videoTool.getChatTextMessage(input), { workspaceItemId: t.nativeTask, messageId: t.nativeMessage })
    assert.equal(message.text, t.human.after.text); assert.equal(message.revision, t.human.after.revision)
    assert.equal(await t.s.modelRequestCount(), before)
    await t.capture('06-restart-independent-binding')
    return { status: restored, originalOperation: readback.structuredContent, nativeMessage: message, noAutomaticModelRequest: true }
  })
  return t
}
async function runMainUnknownGate(t, { observeNativeDialog, resumeObservedOperation = false } = {}) {
  assert.equal(typeof observeNativeDialog, 'function', 'The caller must observe the actual new native folder dialog before interrupting its own QA process.')
  await policy(t, 'automatic')
  await t.check('native-package-real-main-pending-dialog-interruption-and-human-reconciliation', async () => {
    const token = 'package-interrupted-native-inspect-01'
    const beforeRequests = await t.s.modelRequestCount(), before = await t.s.snapshot()
    const originalInput = { name: 'project_canvas_import_inspect', arguments: { format: 'folder' }, _meta: { 'hoodmagic/operationToken': token } }
    let settled = false, transportOutcome
    // A helper assertion can fail after the real dialog opened. Recovery reads
    // the same journal identity and never calls the original tool a second time.
    const pending = resumeObservedOperation ? Promise.resolve() : t.client.callTool(originalInput).then(value => { settled = true; transportOutcome = { isError: !!value.isError, state: value.structuredContent?.state, phase: value.structuredContent?.phase } }, error => { settled = true; transportOutcome = { connectionEnded: true, message: String(error.message ?? error) } })
    // Real production journal admission precedes the real native dialog. No DB
    // rows, missing receipts, gates or tool results are inserted by this script.
    const executing = await waitFor(async () => {
      if (settled) throw new Error('The original inspect returned before a pending native operation could be observed: ' + JSON.stringify(transportOutcome))
      const value = (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })).structuredContent
      return value.state === 'executing' && value
    }, 'real Main journal executing while native folder selection awaits')
    const nativeDialog = await observeNativeDialog({ title: '导入画板工程 / Import Canvas project', executable: t.report.packageIdentity.executable, operationId: executing.operationId })
    assert.equal(nativeDialog.status, 'Passed'); assert.equal(nativeDialog.noInputPerformed, true)
    assert.equal(settled, false, 'Do not interrupt an operation whose durable response already returned.')
    const child = t.s.app.process(), main = await t.s.app.evaluate(() => ({ pid: process.pid, executable: process.execPath, argv: process.argv }))
    assert(child && main.pid > 0, 'Interrupt only the actual Main belonging to this Playwright-owned App.')
    assert.equal(path.resolve(main.executable).toLowerCase(), path.resolve(t.report.packageIdentity.executable).toLowerCase())
    assert(main.argv.some(arg => String(arg).toLowerCase() === ('--user-data-dir=' + t.s.profile).toLowerCase()), 'Actual Main must carry this exact isolated QA profile.')
    // On Windows the owned launcher is cmd.exe. Its returned command contains
    // both exact paths; Main metadata above supplies the process to interrupt.
    const launchCommand = child.spawnargs.join(' ').toLowerCase()
    assert(launchCommand.includes(t.report.packageIdentity.executable.toLowerCase()) && launchCommand.includes(('--user-data-dir=' + t.s.profile).toLowerCase()), 'The Playwright launcher must own the same exact executable/profile.')
    const interruptedPid = main.pid
    const exited = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The isolated QA process did not exit after interruption.')), 10000)
      t.s.app.once('close', () => { clearTimeout(timer); resolve() })
    })
    // Terminating this owned process models an actual App interruption while
    // the native dialog is unresolved. A graceful Cancel would return a receipt.
    process.kill(interruptedPid, 'SIGKILL')
    await exited; await pending
    t.s.app = undefined; t.s.page = undefined
    await t.client.close(); await t.s.launch()
    const status = (await t.api({ type: 'localMcpStatus' })).result
    t.mcp.endpoint = status.endpoint; await connect(t)
    const readOriginal = async () => (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })).structuredContent
    const unknown = await readOriginal()
    assert.equal(unknown.operationId, executing.operationId); assert.equal(unknown.state, 'reconciliation_required'); assert.equal(unknown.receipt, null)
    const gates = (await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.mcp.binding.sessionId, includeResolved: true })).result
    const gate = gates.find(row => row.value.active && row.value.unknownEffects.some(effect => effect.operationId === executing.operationId))
    assert(gate); assert.equal(gate.value.level, 'session'); assert.equal(gate.value.targetId, t.mcp.binding.sessionId)
    const effect = gate.value.unknownEffects.find(effect => effect.operationId === executing.operationId)
    assert.equal(effect.tool, originalInput.name); assert.equal(effect.reason, 'runtime_interrupted')
    const siblingGates = (await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.identity.sessionId })).result
    assert.equal(siblingGates.length, 0)
    const restored = await t.s.snapshot()
    assert.equal(restored.tasks.length, before.tasks.length, 'No folder was selected and no native import task was created.')
    const p = t.s.page
    await t.s.click(p.locator('.app-navigation-rail').getByRole('button', { name: rx('创作助手', 'Creative Assistant'), exact: true }), 'open assistant after actual interrupted native operation')
    await t.s.click(p.locator(`[data-testid="creative-session-row"][data-session-id="${t.mcp.binding.sessionId}"]`), 'open the exact owning external conversation for unknown reconciliation')
    const card = p.locator(`.creative-reconciliation-item[data-gate-id="${gate.id}"]`)
    await card.waitFor()
    await t.s.click(card.locator('summary'), 'inspect the real original unknown operation identity')
    assert((await card.textContent()).includes(executing.operationId))
    await card.locator('input').fill('QA closed only its isolated App before selecting a folder. No directory was selected or imported. Original outcome stays unknown; allow future work only.')
    await t.capture('06b-real-main-unknown-owning-session')
    await t.s.click(button(card, rx('已核对，允许后续操作', 'Reconciled; allow subsequent work')), 'explicitly reconcile this original pending preparation without replaying it')
    const released = await waitFor(async () => {
      const rows = (await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.mcp.binding.sessionId, includeResolved: true })).result
      return rows.find(row => row.id === gate.id && row.value.active === false)
    }, 'actual human reconciliation receipt')
    assert(released.value.lastRelease.effectOperationIds.includes(executing.operationId))
    await card.waitFor({ state: 'hidden' })
    const subsequent = await t.client.callTool({ name: 'project_create_task', arguments: { kind: 'chat', title: 'Intentional work after reconciliation' }, _meta: { 'hoodmagic/operationToken': 'package-post-reconciliation-chat-01' } })
    assert.notEqual(subsequent.isError, true); assert(subsequent.structuredContent.result.workspaceItemId)
    const retained = await readOriginal()
    assert.equal(retained.operationId, executing.operationId); assert.equal(retained.state, 'reconciliation_required'); assert.equal(retained.receipt, null)
    const after = await t.s.snapshot(), originalUnknownEvents = after.events.filter(row => row.type === 'effect_reconciliation_required' && row.operationId === executing.operationId)
    assert.equal(originalUnknownEvents.length, 1); assert.equal(after.tasks.length, before.tasks.length + 1)
    assert.equal(await t.s.modelRequestCount(), beforeRequests)
    await t.capture('06c-real-main-unknown-released-future-work')
    t.report.mainUnknownGate = { status: 'Passed', operationId: executing.operationId, operationToken: token, gateId: gate.id,
      boundary: 'Actual native Canvas project preparation folder dialog interrupted before selection; production Main journal/startup gate and owning-session human control. This is not a media supplier submission-unknown result, and does not complete C05.',
      noDirectorySelected: true, importedTasks: 0, originalToolCalls: 1, originalOperationNeverResubmitted: true, originalStillUnknown: true, modelRequests: 0, paidRequests: 0 }
    return { ...t.report.mainUnknownGate, nativeDialog, interruptedOwnPid: interruptedPid, executing, originalAfterRestart: unknown, transportOutcome, activeGate: gate, releasedGate: released, subsequentWork: subsequent.structuredContent, retainedOriginal: retained }
  })
  return t
}
async function runLayouts(t) {
  const measurements = []
  const p = t.s.page
  for (const theme of ['dark', 'light']) for (const language of ['zh', 'en']) {
    await t.s.setSize(1280, 820)
    await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
    await openSettings(t, 'general')
    await t.s.click(button(p, rx('选择界面主题', 'Select appearance theme')), 'change actual theme preference')
    await t.s.click(p.getByRole('option', { name: theme === 'dark' ? rx('深色', 'Dark') : rx('浅色', 'Light'), exact: true }), 'select theme')
    await p.keyboard.press('Escape')
    await t.s.click(button(p, rx('选择界面语言', 'Select interface language')), 'change actual language preference')
    await t.s.click(p.getByRole('option', { name: language === 'zh' ? '中文' : 'English', exact: true }), 'select language')
    await p.keyboard.press('Escape'); await closeSettings(t)
    await t.s.click(p.locator('.app-navigation-rail').getByRole('button', { name: rx('创作助手', 'Creative Assistant'), exact: true }), 'inspect assistant in current preference')
    for (const [width, height] of [[1280, 820], [800, 640]]) for (const zoom of [1, 1.25]) {
      await t.check(`native-package-layout-${theme}-${language}-${width}-${zoom}`, async () => {
        await t.s.setSize(width, height)
        await t.s.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(zoom), zoom)
        await p.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
        const geometry = await p.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight, theme: document.documentElement.dataset.theme, language: document.documentElement.lang, regions: ['.creative-header', '.creative-composer'].map(selector => { const node = document.querySelector(selector), rect = node?.getBoundingClientRect(); return { selector, exists: !!node, ...(rect ? { x: rect.x, right: rect.right, y: rect.y, bottom: rect.bottom, width: rect.width, height: rect.height } : {}) } }) }))
        assert(geometry.scrollWidth <= geometry.width + 1)
        for (const rect of geometry.regions) assert(rect.exists && rect.width > 0 && rect.height > 0 && rect.x >= -1 && rect.right <= geometry.width + 1 && rect.y >= -1 && rect.bottom <= geometry.height + 1, 'Primary region clipped: ' + JSON.stringify(rect))
        await t.capture(`layout-${theme}-${language}-${width}-${String(zoom).replace('.', '-')}`)
        measurements.push(geometry); return { geometry, windowSize: { width, height }, zoom }
      })
    }
  }
  return measurements
}
async function runRevocation(t) {
  await t.s.setSize(1280, 820)
  await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
  await t.check('native-package-revoke-explicit-client-and-deny-original-credential', async () => {
    await openSettings(t, 'extensions')
    const region = t.s.page.locator('.creative-local-native-mcp')
    const grants = region.locator('summary').filter({ hasText: rx('客户端授权', 'Client grants') })
    const clientRow = region.locator('article').filter({ hasText: 'Final package client' })
    if (!await clientRow.isVisible()) await t.s.click(grants, 'open local client grants')
    await t.s.click(button(clientRow, rx('撤销客户端', 'Revoke client')), 'revoke the explicit local grant')
    await waitFor(async () => (await t.api({ type: 'localMcpStatus' })).result.clients.find(row => row.clientId === t.mcp.binding.clientId)?.revoked, 'durable client revocation')
    await t.capture('07-client-revoked')
    await closeSettings(t)
    await assert.rejects(() => t.client.listTools())
    await t.client.close()
    const probe = new Client({ name: 'Revoked local credential probe', version: '1' }, { capabilities: {} })
    try {
      await assert.rejects(() => probe.connect(new StreamableHTTPClientTransport(new URL(t.mcp.endpoint), { requestInit: { headers: { Authorization: 'Bearer ' + t.mcp.token } } })))
    } finally { await probe.close() }
    const state = await t.s.snapshot()
    assert(state.sessions.some(row => row.id === t.mcp.binding.sessionId))
    const message = await t.s.page.evaluate(input => window.videoTool.getChatTextMessage(input), { workspaceItemId: t.nativeTask, messageId: t.nativeMessage })
    assert.equal(message.text, t.human.after.text)
    return { clientId: t.mcp.binding.clientId, oldCredentialDenied: true, independentConversationRetained: true, nativeHumanEditRetained: true }
  })
  return t
}
module.exports = { create, runMcp, runNativeContinuation, runMainUnknownGate, runLayouts, runRevocation, connect, openSettings, closeSettings, policy }
