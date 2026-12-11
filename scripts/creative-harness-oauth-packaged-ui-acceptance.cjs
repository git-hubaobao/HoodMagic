'use strict'

// Uses the caller's sole packaged App. It never launches/closes Electron and
// never touches a non-isolated profile. Only the local authorization-browser
// handoff is captured; Settings UI, Main OAuth, SDK and MCP remain production.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const root = path.resolve(__dirname, '..')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const toolName = tool => tool.function?.name ?? tool.name
const captureKey = '__hoodmagicLocalOAuthAcceptance'
async function wait(read, label, timeout = 90000) {
  const until = Date.now() + timeout
  while (Date.now() < until) { const value = await read(); if (value) return value; await delay(100) }
  throw Error('Timeout: ' + label)
}
function assertOAuthSafe(value, label) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  assert(!/synthetic-oauth-(?:access|refresh|client|code)-/u.test(text), label + ' contains private OAuth state.')
  assert(!/"(?:access_token|refresh_token|client_secret|code_verifier)"\s*:/u.test(text), label + ' contains OAuth credential fields.')
}
function assertAuthorizationUrl(value, origin) {
  const url = new URL(value)
  assert(url.origin === origin && url.pathname === '/authorize' && !url.username && !url.password && !url.hash, 'Only the prepared local issuer may receive authorization.')
  return url
}

/** BEFORE App launch: preserve existing fixture routes and add one local issuer. */
async function createOAuthPackagedFixture(media, options = {}) {
  assert(media?.fixtureFile && media?.temporary && media?.output, 'Prepare the isolated media fixture before App launch.')
  const { prepareCreativeOAuthFixture } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-oauth-fixture.mjs')).href)
  const fixture = options.fixture ?? await prepareCreativeOAuthFixture()
  const parsed = JSON.parse(fs.readFileSync(media.fixtureFile, 'utf8'))
  parsed.mcpOAuthLoopbackOrigins = [...new Set([...(parsed.mcpOAuthLoopbackOrigins ?? []), ...fixture.origins])]
  fs.writeFileSync(media.fixtureFile, JSON.stringify(parsed))
  const output = options.output ?? path.join(media.output, 'oauth')
  fs.mkdirSync(output, { recursive: true })
  const suffix = randomUUID().slice(0, 8), marker = 'CREATIVE_OAUTH_' + suffix.replaceAll('-', '').toUpperCase()
  const observed = { catalogs: [], turns: [] }
  let installationId
  const documentTitle = stage => 'OAuth MCP editable delivery ' + suffix + ' ' + stage
  const selectCalls = async ({ body, userText, tools, messages, call }) => {
    if (!userText.includes(marker)) return undefined
    assert(installationId, 'The UI-installed OAuth binding must be selected before the native turn.')
    const namespace = createHash('sha256').update(installationId).digest('hex').slice(0, 16)
    const echo = tools.find(tool => toolName(tool).startsWith('ext_' + namespace + '_') && toolName(tool).endsWith('_fixture_echo'))
    assert(echo, 'The exact granted OAuth installation must appear in the native runtime catalog.')
    const stage = userText.includes('AFTER_RESTART') ? 'after-restart' : 'before-restart'
    const lastUser = messages.findLastIndex(message => message.role === 'user')
    const called = new Set(messages.slice(lastUser + 1).flatMap(message => (message.tool_calls ?? []).map(item => item.function?.name)))
    const input = body?.input ?? [], lastInputUser = input.findLastIndex(item => item.role === 'user')
    for (const item of input.slice(lastInputUser + 1)) if (item.type === 'function_call') called.add(item.name)
    observed.catalogs.push({ stage, oauthTool: toolName(echo), hasProjectDocument: tools.some(tool => toolName(tool) === 'project_document') })
    if (!called.has(toolName(echo))) return [call(toolName(echo), { value: marker + ' ' + stage })]
    if (!called.has('project_document')) return [call('project_document', { title: documentTitle(stage), text: 'Editable OAuth MCP delivery through native OpenCode and production Main: ' + marker + ' ' + stage, expectedRevision: 0 })]
    if (!observed.turns.some(item => item.stage === stage)) observed.turns.push({ stage, oauthTool: toolName(echo) })
    return []
  }
  return { fixture, output, name: 'Local OAuth MCP ' + suffix, marker, observed, selectCalls, documentTitle,
    configureInstallation: id => { installationId = id }, close: () => fixture.close() }
}

async function installAuthorizationCapture(app, origin) {
  await app.evaluate(({ shell }, { origin, key }) => {
    if (globalThis[key]) throw Error('An OAuth browser capture is already active.')
    const previous = shell.openExternal
    const state = { previous, pending: [], origin, attempts: 0 }
    globalThis[key] = state
    shell.openExternal = async value => {
      const url = new URL(value)
      if (url.origin !== origin || url.pathname !== '/authorize' || url.username || url.password || url.hash) throw Error('Only the explicit local OAuth browser fixture is allowed.')
      state.pending.push(value); state.attempts++
    }
  }, { origin, key: captureKey })
}
async function restoreAuthorizationCapture(app) {
  await app.evaluate(({ shell }, key) => {
    const state = globalThis[key]
    if (state) { shell.openExternal = state.previous; state.pending.length = 0; delete globalThis[key] }
  }, captureKey)
}

/** Run before/after the caller-controlled restart; no App lifecycle is hidden. */
async function runOAuthPackagedAcceptance({ app, page, oauth, phase = 'before-restart', resumeReport }) {
  assert(app && page && oauth?.fixture, 'Pass the existing packaged App and its prelaunch local OAuth fixture.')
  assert(['before-restart', 'after-restart'].includes(phase))
  const output = oauth.output, reportFile = path.join(output, 'packaged-oauth-report.json')
  const report = resumeReport ? structuredClone(resumeReport) : { status: 'Unrun', startedAt: new Date().toISOString(), checks: [], captures: [], paidRequests: 0,
    evidenceClass: 'Packaged App Settings UI + native OpenCode + local model protocol fixture + production Main/CredentialStore + official MCP SDK1.32.2 + local OAuth issuer and SDK MCP server.',
    browserBoundary: 'Off-path local browser fixture: shell.openExternal captured in isolated Main, then only the prepared local issuer and one-time loopback callback are followed. No actual external browser or third-party account is claimed.',
    remoteOAuthAccount: 'Unrun', realPaidModel: 'Unrun', legacySse: 'Unrun: unsupported' }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const check = async (id, run) => {
    if (report.checks.some(row => row.id === id && row.status === 'Passed')) return
    const row = { id, status: 'Unrun', startedAt: new Date().toISOString() }; report.checks.push(row); save()
    try { Object.assign(row, await run()); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack ?? error); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const click = async locator => { await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click() }
  const api = request => page.evaluate(request => window.videoTool.creative(request), request)
  const snapshot = async () => (await api({ type: 'snapshot' })).snapshot
  const list = async () => (await api({ type: 'extensions' })).result
  const installed = async () => (await list()).find(item => item.id === report.installationId || item.value.name === oauth.name)
  const settings = () => page.locator('.creative-settings')
  const card = () => settings().locator('article').filter({ has: page.locator('strong', { hasText: oauth.name }) })
  const button = (parent, name) => parent.getByRole('button', { name, exact: true })
  const openSettings = async () => {
    if (!await settings().isVisible()) await click(page.locator('.app-settings-button'))
    await click(button(page, /^(扩展|Extensions)$/u))
    await settings().getByRole('heading', { name: /^(Skills 与 MCP|Skills & MCP)$/u }).waitFor()
  }
  const closeSettings = async () => {
    await click(button(settings(), /^(放弃输入|Discard input)$/u))
    await click(page.locator('.settings-modal-header button').last()); await settings().waitFor({ state: 'hidden' })
  }
  const capture = async label => { const file = path.join(output, label + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const waitIdle = async () => wait(async () => !(await button(card(), /^(连接 OAuth|Connect OAuth)$/u).isDisabled()), 'OAuth settings no longer busy')
  const nextAuthorization = async () => {
    const value = await wait(() => app.evaluate((_, key) => globalThis[key]?.pending.shift(), captureKey), 'Main handed authorization to the local browser fixture')
    assertAuthorizationUrl(value, oauth.fixture.origin); return value
  }
  const connect = async () => {
    const before = oauth.fixture.state.exchanges
    await click(button(card(), /^(连接 OAuth|Connect OAuth)$/u)); const url = await nextAuthorization()
    await wait(async () => (await installed())?.value.oauth?.state === 'authorizing', 'safe public authorizing state')
    const response = await oauth.fixture.openAuthorization(url); assert.equal(response.status, 200)
    await wait(async () => { const current = await installed(); return current?.value.oauth?.credentialConfigured && current.value.oauth.state === 'connected' && current.value.tools?.some(tool => tool.name === 'fixture_echo') }, 'official SDK authorized tool catalog')
    await waitIdle(); assert.equal(oauth.fixture.state.exchanges, before + 1)
  }
  const enable = async () => {
    await settings().getByLabel(/^(允许的项目 ID|Granted project IDs)/u).fill(report.projectId)
    await click(button(card(), /^(应用项目范围并启用|Apply project scope & enable)$/u))
    await wait(async () => { const current = await installed(); return current?.value.enabled && current.value.projectIds.length === 1 && current.value.projectIds[0] === report.projectId }, 'exact OAuth project grant')
  }
  const navigate = async () => {
    await click(button(page.locator('.app-navigation-rail'), /^(创作助手|Creative Assistant)$/u))
    await page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    const row = page.locator('.creative-project-row').filter({ hasText: report.title })
    await row.waitFor({ state: 'attached' })
    if (!await row.isVisible()) await click(page.locator('.creative-tree-toggle'))
    if (await row.getAttribute('aria-pressed') !== 'true') await click(row)
    await page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    await wait(async () => await row.getAttribute('aria-pressed') === 'true' && await page.evaluate(id => sessionStorage.getItem('creative-project') === id, report.projectId), 'exact OAuth parent selection')
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u }).waitFor()
  }
  const nativeDelivery = async stage => {
    const calls = oauth.fixture.state.mcp.calls.length
    await navigate(); const marker = oauth.marker + (stage === 'after-restart' ? ' AFTER_RESTART' : ' BEFORE_RESTART')
    await page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u }).fill(marker + ': call the granted OAuth MCP tool and preserve a real editable project document.')
    await click(button(page.locator('.creative-composer'), /^(发送|Send)$/u))
    const document = await wait(async () => (await snapshot()).documents.find(item => item.projectId === report.projectId && item.value.title === oauth.documentTitle(stage)), 'real native OAuth document ' + stage)
    await wait(() => oauth.observed.turns.some(item => item.stage === stage), 'native runtime OAuth turn completed')
    await wait(async () => {
      const messages = (await snapshot()).sessions.find(item => item.id === report.sessionId)?.value.messages ?? []
      const index = messages.findLastIndex(item => item.role === 'user' && item.text.includes(marker))
      return index >= 0 && messages.slice(index + 1).some(item => item.role === 'assistant' && item.text.includes('已通过 Main 工具提交本轮工作'))
    }, 'native assistant final answer persisted')
    assert.equal(oauth.fixture.state.mcp.calls.length, calls + 1); assert.equal(oauth.fixture.state.mcp.calls.at(-1).name, 'fixture_echo')
    assert(document.value.text.includes(oauth.marker) && document.value.text.includes(stage)); await capture('oauth-native-' + stage)
    return { documentId: document.id, revision: document.revision, nativeOAuthTool: oauth.observed.turns.find(item => item.stage === stage).oauthTool, actualMcpCalls: 1 }
  }
  const secrets = async label => {
    const publicState = { extensions: await list(), snapshot: await snapshot() }
    assertOAuthSafe(publicState, 'Renderer public DTO'); assertOAuthSafe(await page.locator('body').innerText(), 'rendered settings and result text')
    const credentialFile = path.join(report.runtime.profile, 'video-tool/image-credentials.json')
    const bytes = fs.readFileSync(credentialFile, 'utf8'); assertOAuthSafe(bytes, 'persisted CredentialStore')
    const document = JSON.parse(bytes), bindings = Object.entries(document.bindings ?? {}).filter(([key]) => key.startsWith('creative-oauth-'))
    assert(bindings.length > 0, 'OAuth must have a real encrypted profile credential binding.')
    assert(bindings.every(([, value]) => value.fields?.secret?.storageClass === 'encrypted' && typeof value.fields.secret.ciphertextBase64 === 'string'))
    const encryptionAvailable = await app.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable()); assert.equal(encryptionAvailable, true)
    const scanned = []
    for (const file of [path.join(report.runtime.profile, 'video-tool/data.json'), ...(oauth.logPaths ?? [])]) {
      if (fs.existsSync(file)) { assertOAuthSafe(fs.readFileSync(file, 'utf8'), 'isolated file ' + path.basename(file)); scanned.push(file) }
    }
    await capture(label)
    return { rendererPublicStateAndVisibleTextSafe: true, actualElectronSafeStorageAvailable: true, encryptedOAuthBindings: bindings.length, credentialFile, checkedFiles: scanned, rawCredentialReturnedToRenderer: false }
  }
  let captureInstalled = false
  try {
    const runtime = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData') }))
    assert.equal(runtime.packaged, true)
    const relative = path.relative(path.join(root, 'tmp'), runtime.profile)
    assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'Only the caller-owned isolated tmp profile is allowed.')
    assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
    if (report.runtime) assert.equal(runtime.profile, report.runtime.profile); else report.runtime = runtime
    await installAuthorizationCapture(app, oauth.fixture.origin); captureInstalled = true
    if (phase === 'before-restart') {
      await check('ui-installs-http-oauth-configuration-with-exact-project-scope', async () => {
        await click(button(page.locator('.app-navigation-rail'), /^(创作助手|Creative Assistant)$/u))
        await click(button(page, /^(新建项目|New project)$/u).first())
        report.title = 'OAuth local acceptance ' + Date.now()
        await page.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill(report.title)
        await click(button(page, /^(建立项目|Create project)$/u))
        const created = await wait(async () => (await snapshot()).projects.find(item => item.value.title === report.title), 'UI-created OAuth project')
        report.projectId = created.id; report.sessionId = (await snapshot()).sessions.find(item => item.projectId === created.id && item.value.role === 'primary').id
        await openSettings(); await settings().getByLabel(/^(名称|Name)$/u).fill(oauth.name)
        await click(button(settings(), /^(连接方式|Transport)$/u)); await click(page.getByRole('option', { name: 'Streamable HTTP', exact: true }))
        await settings().getByLabel('URL', { exact: true }).fill(oauth.fixture.url)
        await click(button(settings(), /^(认证方式|Authentication)$/u)); await click(page.getByRole('option', { name: 'OAuth 2.0 (PKCE)', exact: true }))
        await settings().getByLabel(/^(允许的项目 ID|Granted project IDs)/u).fill(report.projectId)
        await click(button(settings(), /^(保存 MCP 配置|Save MCP configuration)$/u)); await card().waitFor()
        const current = await installed(); report.installationId = current.id; oauth.configureInstallation(current.id)
        assert.equal(current.value.authMode, 'oauth'); assert.equal(current.value.enabled, false); assert.equal(current.value.oauth.state, 'disconnected')
        await capture('oauth-ui-installed'); return { installationId: current.id, revision: current.revision, projectId: report.projectId }
      })
      oauth.configureInstallation(report.installationId)
      await check('ui-cancel-interrupts-authorizing-and-closes-single-use-callback', async () => {
        await openSettings(); const exchanges = oauth.fixture.state.exchanges
        await click(button(card(), /^(连接 OAuth|Connect OAuth)$/u)); const url = await nextAuthorization()
        await wait(async () => (await installed()).value.oauth.state === 'authorizing', 'public authorizing before cancel')
        assert.equal(await button(card(), /^(取消授权|Cancel authorization)$/u).isDisabled(), false)
        assert.equal(await button(card(), /^(断开 OAuth|Disconnect OAuth)$/u).isDisabled(), false)
        await capture('oauth-ui-pending-cancel-available'); await click(button(card(), /^(取消授权|Cancel authorization)$/u))
        await wait(async () => (await installed()).value.oauth.state === 'disconnected', 'cancelled safe state'); await waitIdle()
        const callback = new URL(url).searchParams.get('redirect_uri'); await assert.rejects(fetch(callback, { redirect: 'error' }))
        assert.equal(oauth.fixture.state.exchanges, exchanges); return { callbackClosed: true, cancelAndDisconnectUsableWhileBusy: true, tokenExchanges: 0 }
      })
      await check('ui-connect-pkce-and-sdk-tool-list', async () => {
        await connect(); await enable(); const before = (await installed()).value.lastTest
        await click(button(card(), /^(连接测试|Test)$/u)); await wait(async () => (await installed()).value.lastTest !== before, 'real authorized MCP connection test')
        await wait(async () => !(await button(card(), /^(连接测试|Test)$/u).isDisabled()), 'authorized MCP test completion')
        const current = await installed(); assert(current.value.tools.some(tool => tool.name === 'fixture_echo'))
        await capture('oauth-ui-connected-tools'); await closeSettings()
        return { officialSdkPkceAndTokenExchange: true, actualToolCatalog: current.value.tools.map(tool => tool.name), discoveries: oauth.fixture.state.mcp.discoveries }
      })
      await check('native-opencode-calls-oauth-tool-and-persists-editable-delivery', () => nativeDelivery('before-restart'))
      await check('ui-disconnect-reconnect-clears-then-replaces-encrypted-binding', async () => {
        await openSettings(); await click(button(card(), /^(断开 OAuth|Disconnect OAuth)$/u))
        await wait(async () => { const current = await installed(); return !current.value.enabled && !current.value.oauth.credentialConfigured && current.value.oauth.state === 'disconnected' }, 'UI disconnect revokes local credential and grant')
        await waitIdle(); await capture('oauth-ui-disconnected'); await connect(); await enable()
        const current = await installed(); await capture('oauth-ui-reconnected'); await closeSettings()
        return { sameInstallationId: current.id, localDisconnectClearedCredential: true, projectGrantReenabledExplicitly: true, totalExchanges: oauth.fixture.state.exchanges }
      })
      await check('secrets-stay-in-real-electron-encrypted-profile-before-restart', () => secrets('oauth-before-restart-secret-boundary'))
      report.beforeRestart = { authorizationCodeExchanges: oauth.fixture.state.exchanges, authorizations: oauth.fixture.state.authorizations, refreshes: oauth.fixture.state.refreshes, mcpCalls: oauth.fixture.state.mcp.calls.length, installationId: report.installationId }
      report.phase = 'before-restart-complete'; report.restart = { status: 'Unrun', instruction: 'Caller must close and relaunch the same sole packaged App/profile and retain the same local issuer.' }; report.status = 'Unrun'
    } else {
      assert(report.beforeRestart && report.installationId && report.projectId, 'Pass the exact before-restart report and same issuer instance.')
      oauth.configureInstallation(report.installationId)
      await check('same-profile-restart-retains-binding-without-browser-reauthorization', async () => {
        const current = await installed(); assert(current && current.value.enabled && current.value.oauth.credentialConfigured)
        assert(['connected', 'refresh_due'].includes(current.value.oauth.state)); assert.equal(current.id, report.beforeRestart.installationId)
        assert.equal(oauth.fixture.state.exchanges, report.beforeRestart.authorizationCodeExchanges); assert.equal(oauth.fixture.state.authorizations, report.beforeRestart.authorizations)
        assert.equal(oauth.fixture.state.mcp.calls.length, report.beforeRestart.mcpCalls)
        await openSettings(); await capture('oauth-restart-retained-settings'); await closeSettings()
        return { sameInstallationId: current.id, sameEncryptedProfile: true, noStartupMcpCall: true, noNewAuthorization: true }
      })
      await check('restart-native-call-refreshes-refused-token-once-without-new-authorization', async () => {
        const exchanges = oauth.fixture.state.exchanges, refreshes = oauth.fixture.state.refreshes, authorizations = oauth.fixture.state.authorizations, unauthorized = oauth.fixture.state.unauthorized
        oauth.fixture.expireAccessTokens(); const result = await nativeDelivery('after-restart')
        assert.equal(oauth.fixture.state.refreshes, refreshes + 1); assert.equal(oauth.fixture.state.exchanges, exchanges); assert.equal(oauth.fixture.state.authorizations, authorizations)
        assert(oauth.fixture.state.unauthorized > unauthorized, 'The expired fixture access token must actually reach the issuer 401 boundary.')
        const captured = await app.evaluate((_, key) => globalThis[key]?.attempts ?? -1, captureKey); assert.equal(captured, 0)
        return { ...result, refusedAccessTokenRefreshes: 1, noBrowserReauthorization: true, noRepeatedToolCall: true }
      })
      await check('secrets-stay-private-after-restart-refresh', () => secrets('oauth-after-restart-secret-boundary'))
      report.restart = { status: 'Passed', sameProfile: true }; report.phase = 'after-restart-complete'; report.status = 'Passed'
    }
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack ?? error); throw error }
  finally {
    if (captureInstalled) await restoreAuthorizationCapture(app).catch(() => {})
    report.fixture = { initial401: oauth.fixture.state.unauthorized, registrations: oauth.fixture.state.registrations, authorizations: oauth.fixture.state.authorizations, codeExchanges: oauth.fixture.state.exchanges, refreshes: oauth.fixture.state.refreshes, discoveries: oauth.fixture.state.mcp.discoveries, mcpToolNames: oauth.fixture.state.mcp.calls.map(item => item.name), requestPaths: [...new Set(oauth.fixture.state.requests.map(item => item.path))] }
    report.observed = oauth.observed; report.updatedAt = new Date().toISOString(); assertOAuthSafe(report, 'acceptance report'); save()
  }
  return report
}

module.exports = { createOAuthPackagedFixture, runOAuthPackagedAcceptance, assertOAuthSafe, assertAuthorizationUrl }
