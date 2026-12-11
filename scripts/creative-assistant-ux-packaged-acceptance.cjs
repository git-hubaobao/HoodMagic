'use strict'

// The caller owns the persistent Playwright Electron session. Setup uses public
// production APIs in a fresh tmp profile. User workflows use visible controls;
// model choices are scripted, while the official runtime and Main do the work.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { execFileSync } = require('node:child_process')
const { createMediaFixtures } = require('./creative-harness-media-fixtures.cjs')
const { createCreativeHarnessPackagedSession, waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { captureAssistantUxWindow } = require('./creative-assistant-ux-native-capture.cjs')
const root = path.resolve(__dirname, '..')
const labels = { assistant: /^(创作助手|Creative Assistant)$/u, settings: /^(设置|Settings)$/u, send: /^(发送|Send)$/u, request: /^(创作需求|Creative request)$/u, close: /^(关闭|Close)$/u }

async function createAssistantUxPackagedSession(electronLauncher, options = {}) {
  const output = path.resolve(options.output ?? path.join(root, 'output/creative-assistant-ux-2026-11-09/packaged-' + Date.now()))
  assert(output.startsWith(path.join(root, 'output/creative-assistant-ux-2026-11-09') + path.sep))
  const media = await createMediaFixtures({ label: 'assistant-ux', output: path.join(output, 'media') })
  if (options.reuseProfile !== undefined) {
    const profile = path.resolve(options.reuseProfile)
    const relative = path.relative(path.join(root, 'tmp/creative-runtime'), profile)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Only reuse this task-owned isolated profile.')
    assert(fs.existsSync(path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite')), 'A recovery profile must already contain the actual original database.')
    media.profile = profile
  }
  const transport = JSON.parse(fs.readFileSync(media.fixtureFile, 'utf8'))
  if (options.runtimeArchiveRoutes !== undefined) {
    assert(Array.isArray(options.runtimeArchiveRoutes) && options.runtimeArchiveRoutes.length > 0)
    const archivePath = '/anomalyco/opencode/releases/download/v1.19.5/opencode-windows-x64.zip'
    for (const route of options.runtimeArchiveRoutes) assert(route.host === 'github.com' && route.path === archivePath && route.method === 'GET', 'Runtime fault routes must target only the exact pinned managed archive.')
    delete transport.opencodeArchiveFile
    transport.routes.push(...options.runtimeArchiveRoutes)
  } else transport.opencodeArchiveFile = path.join(root, 'tmp/creative-runtime/opencode-windows-x64.zip')
  fs.writeFileSync(media.fixtureFile, JSON.stringify(transport, null, 2))
  const fresh = file => { const url = pathToFileURL(path.join(root, 'scripts', file)); url.searchParams.set('source', createHash('sha256').update(fs.readFileSync(url)).digest('hex')); return url.href }
  const { createAssistantUxScenario } = await import(fresh('creative-assistant-ux-scenario.mjs'))
  const { createCreativeE2EScenario } = await import(fresh('creative-harness-e2e-scenario.mjs'))
  const { startCreativeHarnessFixture } = await import(fresh('creative-harness-fixture.mjs'))
  const ux = createAssistantUxScenario(), legacy = createCreativeE2EScenario()
  const scenario = { selectCalls: async context => (await ux.selectCalls(context)) ?? (await legacy.selectCalls(context)), finalText: ux.finalText }
  const fixture = await startCreativeHarnessFixture({ outputDirectory: path.join(output, 'model'), delayMs: options.delayMs ?? 100, scenario })
  let s
  const prior = process.env.HOODMAGIC_OPENCODE_EXE
  delete process.env.HOODMAGIC_OPENCODE_EXE
  try { s = await createCreativeHarnessPackagedSession(electronLauncher, { temporary: media.temporary, profile: media.profile, output: path.join(output, 'session'), env: { ...media.env, HOODMAGIC_CREATIVE_FIXTURE_URL: fixture.origin } }) }
  catch (error) { await fixture.close(); throw error }
  finally { if (prior !== undefined) process.env.HOODMAGIC_OPENCODE_EXE = prior }
  const report = { status: 'Unrun', startedAt: new Date().toISOString(), head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), packageIdentity: s.report.packageIdentity, profile: media.profile, output,
    boundary: options.runtimeArchiveRoutes ? 'Actual packaged Windows App, production Main/preload/SQLite and managed OpenCode installer. Exact pinned archive fault routes are local transport fixtures; model fixture is available but fault checks make no model requests. Zero paid model/media/OAuth calls.' : 'Actual packaged Windows App, production Main/preload/SQLite and pinned official OpenCode. Local scripted model protocol and deny-by-default media fixture; zero paid model/media/OAuth calls.', checks: [], captures: [], inventory: [
      { claim: 'Empty profile readiness and draft preservation', controls: 'new project, composer, setup/install/model/test/return', check: 'actual Main readiness before/after and unchanged draft, no passive model calls', evidence: 'screenshots + durable session readback' },
      { claim: 'Pure text conversation and explicit document save', controls: 'send and save as document', check: 'real runtime answer, zero implicit task or worker, document version readback', evidence: 'snapshot + model emitted calls + document card' },
      { claim: 'Separate native media hosts', controls: 'send request and open result', check: 'Canvas/Chat/Storyboard/Director/Animation each finishes through own Main and readable originals', evidence: 'per-host model tool trace + Main readback + local original hash' },
      { claim: 'Session model, queue and control isolation', controls: 'new chat, model picker, queue edit/withdraw, stop', check: 'A/B runtime identity, immutable model, Main queue and unrelated run survival', evidence: 'per-session events and admission receipts' },
      { claim: 'Nine stable settings pages and responsive readable UI', controls: 'ordinary/deep settings, theme/language and panel actions', check: 'exact order/default, dark/light zh/en at 1280/1024/800 and zoom100/125', evidence: 'geometry and screenshots' },
      { claim: 'Off-path missing readiness / acknowledgement loss / restart', controls: 'send blocked, same operation, close/reopen', check: 'draft preserved; original identity retained; no duplicate model request', evidence: 'pre/post Main state and model request count' },
    ] }
  const save = () => { fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); fs.writeFileSync(path.join(output, 'scenario-trace.json'), JSON.stringify({ ux: ux.snapshot(), trace: ux.trace, legacy: legacy.snapshot() }, null, 2)) }
  const context = { s, media, fixture, ux, legacy, report, output, save,
    configure: config => { ux.configure(config); legacy.configure(config) },
    api: request => s.page.evaluate(request => window.videoTool.creative(request), request),
    capture: label => captureAssistantUxWindow(context, label),
    close: async () => { try { await s.close() } finally { await fixture.close(); save() } },
    check: async (id, execute) => { const entry = { id, status: 'Unrun', startedAt: new Date().toISOString() }; report.checks.push(entry); save(); try { Object.assign(entry, await execute()); entry.status = 'Passed' } catch (error) { entry.status = 'Failed'; entry.error = String(error.stack ?? error); report.status = 'Failed'; throw error } finally { entry.finishedAt = new Date().toISOString(); save() } },
  }
  save(); return context
}
const button = (page, label) => page.getByRole('button', { name: label, exact: true })
async function runAssistantUxSetup(t) {
  const { s, report } = t, p = s.page
  await t.check('A01-A04-empty-profile-readonly-readiness-and-draft', async () => {
    await s.click(p.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'open actual assistant')
    await s.click(button(p, /^(新建项目|New project)$/u), 'new project')
    await p.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill('UX 实际运行项目')
    await s.click(button(p, /^(建立项目|Create project)$/u), 'create project')
    await p.getByTestId('creative-composer').waitFor()
    const state = await s.snapshot(), project = state.projects.find(project => project.value.title === 'UX 实际运行项目'), session = state.sessions.find(session => session.projectId === project.id && session.value.role === 'primary')
    assert(project && session); report.identity = { projectId: project.id, sessionId: session.id }
    await p.getByRole('textbox', { name: labels.request, exact: true }).fill('保留这个草稿：先写脚本，再制作分镜。')
    assert.equal(await button(p, labels.send).isDisabled(), true)
    const before = await s.modelRequestCount()
    const readiness = (await t.api({ type: 'readiness', projectId: project.id, sessionId: session.id })).result
    assert.equal(readiness.runtime.state, 'missing'); assert.equal(readiness.canSubmit, false)
    assert.equal(await s.modelRequestCount(), before)
    assert.equal(await p.locator('.creative-context').count(), 0)
    await t.capture('01-empty-readiness-draft')
    return { identity: report.identity, runtimeState: readiness.runtime.state, passiveModelRequests: 0, draft: await p.getByRole('textbox', { name: labels.request, exact: true }).inputValue() }
  })
  t.configuration = await t.media.prepare(p); t.configure(t.configuration)
  await t.check('A03-managed-install-real-selected-model-probe-and-return', async () => {
    await s.click(button(p, /^(安装助手环境|Install assistant environment)$/u), 'explicit managed install from pinned local archive')
    await waitFor(async () => (await t.api({ type: 'readiness', ...report.identity })).result.runtime.state === 'ready', 'managed installation verified', 60000)
    await s.click(button(p, /^(助手设置|Assistant settings)$/u).first(), 'deep link to assistant setup')
    await p.locator('.settings-modal').waitFor()
    await s.click(button(p, /^(默认文本模型|Default text model)$/u), 'choose actual configured default model')
    await s.click(p.getByRole('option', { name: /Local acceptance model/u }), 'select exact local runtime model')
    await p.keyboard.press('Escape')
    await s.click(p.locator('.creative-settings').getByRole('button', { name: /^(保存|Save)$/u, exact: true }), 'save assistant default')
    await s.click(button(p, /^(测试模型工具能力|Test model tools)$/u), 'explicit actual selected model tool roundtrip test')
    await waitFor(async () => (await t.api({ type: 'settings' })).result.agentModelProbe.state === 'passed', 'actual Main nonce tool proof', 60000)
    await t.capture('02-managed-runtime-and-model-tools')
    await s.click(p.locator('.settings-modal').getByRole('button', { name: labels.close, exact: true }).first(), 'return to originating chat')
    assert.equal(await p.getByRole('textbox', { name: labels.request, exact: true }).inputValue(), '保留这个草稿：先写脚本，再制作分镜。')
    const readiness = (await t.api({ type: 'readiness', ...report.identity })).result
    assert.equal(readiness.effectiveModel.modelConfigId, 'fixture-agent')
    return { readiness, managedRuntimeOverride: false, paidRequests: 0, boundary: 'Explicit official-runtime nonce probe of exact loopback acceptance model; normal provider bindings separately covered by Main integration tests.' }
  })
  return report
}
async function sendAssistantUxScenario(t, marker, { timeout = 120000, viaUi = true } = {}) {
  const { s, report } = t, p = s.page, identity = report.identity
  const context = p.locator('.creative-context')
  if (await context.count()) await s.click(context.getByRole('button', { name: labels.close, exact: true }).first(), 'close materials before next input')
  const before = await s.snapshot(), oldIds = new Set(before.sessions.find(session => session.id === identity.sessionId).value.messages.map(message => message.id))
  let operationId
  if (viaUi) {
    await p.getByRole('textbox', { name: labels.request, exact: true }).fill(marker)
    await s.click(button(p, labels.send), 'send ' + marker)
  } else { operationId = randomUUID(); await t.api({ type: 'send', operationId, sessionId: identity.sessionId, text: marker }) }
  const result = await waitFor(async () => {
    const state = await s.snapshot(), session = state.sessions.find(session => session.id === identity.sessionId)
    const newAnswer = session.value.messages.find(message => message.role === 'assistant' && !oldIds.has(message.id))
    const readiness = (await t.api({ type: 'readiness', ...identity })).result
    if (!newAnswer && !session.value.messages.some(message => !oldIds.has(message.id)) && ['idle', 'completed'].includes(readiness.run.state) && await p.locator('.creative-error').count()) throw Error('Input was not admitted: ' + await p.locator('.creative-error').innerText())
    if (['reconciliation_required', 'interrupted', 'failed_before_submit'].includes(readiness.run.state)) throw Error('Scenario stopped: ' + marker + ':' + JSON.stringify(readiness))
    return newAnswer && ['completed', 'idle'].includes(readiness.run.state) ? { state, answer: newAnswer, readiness } : false
  }, 'official runtime completed ' + marker, timeout)
  t.save(); return { ...result, operationId }
}
async function runAssistantUxText(t) {
  await t.check('E01-pure-text-no-implicit-canvas-or-workers', async () => {
    const before = await t.s.snapshot(), start = t.fixture.evidence.length
    const result = await sendAssistantUxScenario(t, 'UX_TEXT 请先给我一份20秒产品脚本，不需要建立作品。')
    assert.match(result.answer.text, /20 秒产品脚本/u)
    assert.equal(result.state.tasks.length, before.tasks.length)
    assert.equal(result.state.work.length, before.work.length)
    const calls = t.fixture.evidence.slice(start).flatMap(request => request.emittedToolNames)
    assert.equal(calls.length, 0)
    await t.capture('03-plain-text-conversation')
    return { answerId: result.answer.id, text: result.answer.text, implicitTasks: 0, delegatedWorkers: 0, emittedTools: calls }
  })
  await t.check('E02-explicit-saved-document-and-human-edit', async () => {
    const result = await sendAssistantUxScenario(t, 'UX_DOCUMENT 请把脚本存成可继续编辑的项目文档。')
    const document = result.state.documents.find(document => document.value.title === '20 秒产品脚本')
    assert(document && typeof document.value.text === 'string')
    const cards = (await t.api({ type: 'artifactPresentation', projectId: t.report.identity.projectId, refs: [{ kind: 'document', id: document.id, revision: document.revision }] })).result
    assert.equal(cards[0].state, 'available'); assert.equal(cards[0].text, document.value.text)
    const card = t.s.page.locator(`[data-object-id="${document.id}"]`).first()
    if (await card.count()) await t.s.click(card.getByRole('button', { name: /^(打开编辑|Open to edit)$/u, exact: true }), 'open exact saved document card')
    else await t.s.click(button(t.s.page, /^(项目资料|Project materials)$/u).first(), 'open saved project documents')
    const scope = t.s.page.locator(`[data-document-id="${document.id}"]`)
    await scope.waitFor()
    await t.s.click(button(scope, /^(人工编辑|Edit manually)$/u), 'take over actual document')
    await scope.getByRole('textbox', { name: /^(编辑项目文档|Edit project document)$/u, exact: true }).fill(document.value.text + '\n\n人工续改：保留产品的真实表达。')
    await t.s.click(button(scope, /^(保存文档|Save document)$/u), 'save exact human document version')
    const current = await waitFor(async () => (await t.s.snapshot()).documents.find(item => item.id === document.id && item.revision > document.revision), 'human document revision')
    assert.match(current.value.text, /人工续改/u)
    await t.capture('04-saved-document-human-edit')
    return { documentId: document.id, sourceRevision: document.revision, humanRevision: current.revision, readableText: current.value.text }
  })
  return t.report
}
module.exports = { createAssistantUxPackagedSession, runAssistantUxSetup, runAssistantUxText, sendAssistantUxScenario, labels }
