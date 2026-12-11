'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync, spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createRequire } = require('node:module')
const http = require('node:http')
const net = require('node:net')
const { once } = require('node:events')
const { connect, wait } = require('../../media-in-app-editing/electron-driver.cjs')
const { readRuntimeContract } = require('../../lib/opencode-runtime-bundle.cjs')

const root = path.resolve(__dirname, '../../..')
const applicationRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(applicationRoot, 'package.json'))
const build = 'pnpm.cmd --dir apps/video-tool exec electron-vite build --config electron.vite.config.ts'
const invocation = 'node scripts/support/creative-result-delivery/smoke.cjs'
const host = 'creative-result-delivery.invalid'
const upstreamModel = 'gpt-image-2'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const safeId = value => typeof value === 'string' && /^[\w.:-]{1,256}$/u.test(value) ? value : undefined
const errorCode = error => String(error?.message ?? error).split('\n')[0].replace(/https?:\/\/\S+/giu, '[url]').slice(0, 280)
function inside(root, candidate) {
  const child = path.relative(root, candidate)
  return child && child !== '..' && !child.startsWith(`..${path.sep}`) && !path.isAbsolute(child)
}
function ownedDir(area) {
  const base = path.join(root, area)
  fs.mkdirSync(base, { recursive: true })
  assert.equal(fs.realpathSync(base).toLowerCase(), base.toLowerCase(), `${area} must not redirect outside the workspace`)
  return base
}
function files(base) {
  return fs.readdirSync(base, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(base, entry.name)
    return entry.isSymbolicLink() ? [] : entry.isDirectory() ? files(file) : entry.isFile() ? [file] : []
  })
}

async function localRuntime(temporary) {
  const contract = await readRuntimeContract(root)
  const supplied = process.env.HOODMAGIC_OPENCODE_EXE
  const executable = supplied ? path.resolve(supplied) : path.join(temporary, 'runtime', 'opencode.exe')
  if (!supplied) {
    const archive = [path.join(root, 'tmp/package-resources/creative-runtime/opencode-windows-x64.zip'),
      path.join(root, 'tmp/creative-runtime/opencode-windows-x64.zip'),
      path.join(applicationRoot, 'release/win-unpacked/resources/creative-runtime/opencode-windows-x64.zip')]
      .find(file => fs.existsSync(file) && digest(fs.readFileSync(file)) === contract.archiveSha256)
    assert(archive, 'No verified offline OpenCode ZIP. Set HOODMAGIC_OPENCODE_EXE to the pinned executable; this runner will not download it.')
    fs.mkdirSync(path.dirname(executable))
    const zip = await new Promise((resolve, reject) => appRequire('yauzl').open(archive, { lazyEntries: true }, (error, value) => error ? reject(error) : resolve(value)))
    await new Promise((resolve, reject) => {
      zip.on('error', reject)
      zip.on('end', () => reject(Error('Verified ZIP has no opencode.exe')))
      zip.on('entry', entry => {
        if (entry.fileName.split('/').at(-1).toLowerCase() !== 'opencode.exe') return zip.readEntry()
        zip.openReadStream(entry, async (error, source) => {
          if (error) { zip.close(); reject(error); return }
          try { await require('node:stream/promises').pipeline(source, fs.createWriteStream(executable, { flags: 'wx' })); resolve() }
          catch (error) { reject(error) }
          finally { zip.close() }
        })
      })
      zip.readEntry()
    })
  }
  assert.equal(digest(fs.readFileSync(executable)), contract.executableSha256, 'OpenCode executable differs from the pinned SHA-256')
  return { executable, version: contract.version, sha256: contract.executableSha256, from: supplied ? 'explicit verified executable' : 'verified offline ZIP' }
}

async function makeProvider(temporary) {
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
    <rect width="1024" height="1024" fill="#ecd4ae"/><path d="M278 531 Q206 339 248 196 Q334 201 437 358 Q518 331 600 358 Q707 197 788 196 Q822 339 747 533 Q792 715 697 793 Q512 901 326 793 Q235 715 278 531Z" fill="#242725"/>
    <path d="M287 260 Q344 286 384 366L306 421Z M738 260 Q683 286 646 366L720 421Z" fill="#b07552"/><path d="M279 624 Q398 566 439 654 Q511 708 584 654 Q650 569 746 624 Q771 789 512 842 Q251 785 279 624Z" fill="#dfb387"/>
    <ellipse cx="365" cy="508" rx="38" ry="16" fill="#bb825e"/><ellipse cx="659" cy="508" rx="38" ry="16" fill="#bb825e"/><ellipse cx="378" cy="559" rx="15" ry="24" fill="#f6eacc"/><ellipse cx="646" cy="559" rx="15" ry="24" fill="#f6eacc"/>
    <ellipse cx="512" cy="705" rx="48" ry="29" fill="#282520"/><path d="M447 757 Q512 810 577 757" stroke="#282520" stroke-width="11" stroke-linecap="round" fill="none"/></svg>`
  const png = await appRequire('sharp')(Buffer.from(svg)).png().toBuffer()
  const fixture = path.join(temporary, 'provider.json')
  // The existing Main fixture requires its log under output/, but raw fixture transport is not published as evidence.
  return { png, fixture }
}

function receiptSummary({ tool, receipt }) {
  return {
    tool, operationId: safeId(receipt.operationId), state: safeId(receipt.state), effect: safeId(receipt.effect),
    recovery: safeId(receipt.recovery), sourceOperationId: safeId(receipt.result?.sourceOperationId),
    code: safeId(receipt.code),
    diagnostics: (receipt.diagnostics ?? []).map(issue => ({ code: safeId(issue.code),
      path: /^\$[.a-zA-Z_0-9\[\]]{0,128}$/u.test(issue.path) ? issue.path : undefined, effect: safeId(issue.effect) })),
    taskId: safeId(receipt.result?.taskId), workspaceItemId: safeId(receipt.result?.workspaceItemId),
    originals: (receipt.result?.proofs ?? []).flatMap(proof => (proof.originals ?? []).map(original => ({
      sha256: /^[a-f\d]{64}$/u.test(original.sha256) ? original.sha256 : undefined,
    }))),
  }
}

async function main() {
  assert.equal(process.platform, 'win32')
  assert(process.argv.slice(2).every(option => option === '--baseline'), `Usage: ${invocation} [--baseline]`)
  const baseline = process.argv.includes('--baseline')
  const temporary = fs.mkdtempSync(path.join(ownedDir('tmp'), 'creative-result-delivery-'))
  const output = path.join(ownedDir('output'), path.basename(temporary)); fs.mkdirSync(output)
  const profile = path.join(temporary, 'profile'); fs.mkdirSync(profile)
  const evidence = path.join(output, 'safe-receipt.json')
  const report = { status: 'Blocked', baseline, commands: [build, invocation + (baseline ? ' --baseline' : '')], startedAt: new Date().toISOString(),
    head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), profile,
    scope: { actualDevElectron: 'Blocked', fixtureModelProtocol: 'Blocked', fixtureMedia: 'Blocked', persistedOriginal: 'Blocked', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', phaseCTest: 'Unrun' }, cases: {} }
  const save = () => fs.writeFileSync(evidence, JSON.stringify(report, null, 2) + '\n')
  const audit = { inputs: [], captures: [], actions: [] }; let child, driver, fixture, proxy, verifyNetwork, submissions
  console.log(`Evidence: ${evidence}`); save()
  try {
    const entry = path.join(applicationRoot, 'out/main/index.js')
    assert(fs.existsSync(entry), `Build current source first: ${build}`)
    const buildManifest = files(path.join(applicationRoot, 'out')).sort().map(file => [path.relative(applicationRoot, file), digest(fs.readFileSync(file))])
    report.build = { fileCount: buildManifest.length, sha256: digest(JSON.stringify(buildManifest)) }
    const runtime = await localRuntime(temporary)
    report.opencode = { version: runtime.version, sha256: runtime.sha256, source: runtime.from }
    const media = await makeProvider(temporary)
    // Existing explicit test transport accepts only an output-root log path. It records no auth headers or bodies.
    const transportLog = path.join(output, 'fixture-transport.ndjson')
    fs.writeFileSync(media.fixture, JSON.stringify({ logPath: transportLog, routes: [{
      host, method: 'POST', path: '/v1/images/generations', model: upstreamModel, delayMs: 6500,
      json: { data: [{ b64_json: media.png.toString('base64') }] },
    }] }))
    const { startCreativeHarnessFixture } = await import('../../creative-harness-fixture.mjs')
    const { input, prompt, makeScenario } = await import('./scenario.mjs')
    const scenario = makeScenario({ baseline })
    fixture = await startCreativeHarnessFixture({ host: '127.0.0.1', delayMs: 0, scenario })
    submissions = () => fs.existsSync(transportLog) ? fs.readFileSync(transportLog, 'utf8').trim().split('\n').filter(Boolean).map(row => JSON.parse(row)) : []
    // Explicit proxy refuses forwarding. Start flags cover Chromium before inspector attachment.
    const blocked = []
    proxy = http.createServer((_req, response) => { blocked.push('http'); response.writeHead(403).end() })
    proxy.on('connect', (_req, socket) => { blocked.push('connect'); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n') })
    proxy.listen(0, '127.0.0.1'); await once(proxy, 'listening')
    const denyProxy = `http://127.0.0.1:${proxy.address().port}`
    const inspector = net.createServer(); inspector.listen(0, '127.0.0.1'); await once(inspector, 'listening')
    const port = inspector.address().port; await new Promise(resolve => inspector.close(resolve))
    const home = path.join(temporary, 'home'); fs.mkdirSync(home); const sandboxTemp = path.join(temporary, 'temp'); fs.mkdirSync(sandboxTemp)
    const env = {}
    // Do not inherit provider tokens, Electron overrides, user's proxies or runtime setup.
    for (const [key, value] of Object.entries(process.env)) if (/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|PROGRAMFILES(?:\(X86\))?|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS)$/iu.test(key)) env[key] = value
    Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: sandboxTemp, TMP: sandboxTemp,
      HTTP_PROXY: denyProxy, HTTPS_PROXY: denyProxy, ALL_PROXY: denyProxy, NO_PROXY: '127.0.0.1,localhost',
      HOODMAGIC_OPENCODE_EXE: runtime.executable, HOODMAGIC_CREATIVE_FIXTURE_URL: fixture.origin, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: media.fixture,
    })
    const executable = appRequire('electron')
    child = spawn(executable, [applicationRoot, `--user-data-dir=${profile}`, '--provider-chain-test', `--inspect=127.0.0.1:${port}`, `--proxy-server=${denyProxy}`,
      '--disable-background-networking', '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', '--no-pings', '--use-angle=d3d11-warp'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.resume(); child.stderr.resume()
    driver = await connect({ applicationRoot, profile, port, output, retainInspectorPromises: true, bootstrapSettleMs: 1200 }, child, audit)
    assert.equal(audit.runtime.isPackaged, false); assert.equal(path.resolve(audit.runtime.appPath), applicationRoot)
    assert.equal(path.resolve(audit.runtime.executable), executable)
    report.runtime = { actualElectron: audit.runtime.versions.electron, actualNode: audit.runtime.versions.node, isPackaged: false }
    report.status = report.scope.actualDevElectron = 'Failed' // Promoted only after both complete cases pass.
    await driver.main(() => {
      const audit = globalThis.__mediaInAppAudit
      const require = process.getBuiltinModule('module').createRequire(audit.electron.app.getAppPath() + '/package.json')
      const { Agent, setGlobalDispatcher } = require('undici')
      // Node fetch used by the fixture bridge bypasses Chromium. Allow only literal loopback for OpenCode and the model fixture.
      const loopback = new Agent()
      setGlobalDispatcher({ dispatch(options, handlers) {
        const url = new URL(String(options.origin))
        if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && Number(url.port) > 0) return loopback.dispatch(options, handlers)
        audit.network.push({ kind: 'blocked-main-http' }); throw Error('Non-fixture Node HTTP blocked by smoke runner')
      } })
    })
    verifyNetwork = () => {
      const rows = audit.network ?? []
      // The shared driver's undici subscriber classifies all Node calls as unexpected. The dispatcher above permits only literal loopback.
      const undici = rows.filter(item => item.kind === 'unexpected-main-network').length
      assert.equal(rows.filter(item => item.kind !== 'unexpected-main-network').length, 0, 'Non-fixture network attempted')
      // Chromium may attempt background requests; the proxy never forwards any.
      return { allowedMainHttpRequests: undici, blockedProxyRequests: blocked.length }
    }
    const call = request => driver.evaluate(async request => {
      const reply = await window.videoTool.creative(request)
      if (reply.error) throw Error(reply.error.message ?? 'Creative request failed')
      return reply.result ?? reply.snapshot
    }, request)
    await driver.evaluate(async ({ host, upstreamModel, op }) => {
      const api = window.videoTool
      const { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom',
        displayName: 'Isolated PNG fixture', url: `https://${host}/v1`, apiKey: 'test-provider-chain-synthetic-result-delivery' })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
      if (model.runtimeReadiness !== 'ready' || model.supportState !== 'supported') throw Error('Fixture image model is not ready')
      await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
      const settings = (await api.creative({ type: 'settings' })).result
      const saved = await api.creative({ type: 'saveSettings', operationId: op, expectedRevision: settings.revision,
        settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic', generationBudget: 1 } })
      if (!saved.result) throw Error('Fixture settings not saved')
    }, { host, upstreamModel, op: randomUUID() })
    const probe = await call({ type: 'testAgentModel', modelId: 'fixture-agent' })
    report.modelProbe = { status: probe.status, toolCallCount: probe.toolCallCount, returnedNonceVerified: probe.returnedNonceVerified }
    assert.equal(probe.status, 'passed', 'Pinned local runtime tool capability probe failed')
    const openAssistant = () => driver.click('.app-navigation-rail button', ['创作助手', 'Creative Assistant'])
    const insert = (selector, text) => driver.main((id, selector, text) => {
      const window = globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id)
      return window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).focus()`, true).then(() => window.webContents.insertText(text))
    }, driver.getWindowId(), selector, text)
    const capture = async name => { await driver.capture(name); report.captures = audit.captures.map(item => path.basename(item.file)); save() }

    async function runCase(name, failsPreflight) {
      const row = report.cases[name] = { status: 'Failed', checks: {} }; save()
      const title = failsPreflight ? 'Smoke – presubmit failure' : 'Smoke – one original'
      const state = scenario.begin(failsPreflight)
      const requestStart = fixture.evidence.length, before = submissions().length
      await openAssistant()
      await driver.click('.creative-new-project', ['新会话', 'New chat'])
      await driver.click('button', ['会话项目', 'Chat project'])
      await driver.click('[role=option]', ['新建项目…', 'New project…'])
      const projectInput = '.text-input-dialog input'
      await wait(() => driver.evaluate(selector => !!document.querySelector(selector), projectInput), 'new project input')
      await insert(projectInput, title)
      await driver.click('button', ['建立项目', 'Create project'])
      const identity = await wait(async () => {
        const snapshot = await call({ type: 'snapshot' })
        const project = snapshot.projects.find(item => item.value.title === title)
        const session = project && snapshot.sessions.find(item => item.projectId === project.id && item.value.role === 'primary')
        return session && { projectId: project.id, sessionId: session.id }
      }, 'isolated project and owning assistant session')
      row.identity = identity
      const readiness = () => call({ type: 'readiness', ...identity })
      await wait(async () => (await readiness()).canSubmit, 'selected loopback model ready', 30000)
      const composer = '.creative-composer textarea'
      await insert(composer, input)
      assert.equal(await driver.evaluate(selector => document.querySelector(selector).value, composer), input)
      await driver.click('.creative-composer button', ['发送', 'Send'])
      if (!failsPreflight) {
        await wait(async () => {
          if (fixture.diagnostics.firstError) throw Error('Loopback model protocol fixture rejected a request')
          if (!state.taskId || submissions().length !== before + 1) return false
          const task = await driver.evaluate(async id => (await window.videoTool.listImageTasks()).find(task => task.id === id), state.taskId)
          return task && ['queued', 'running'].includes(task.status) && !(task.result?.artifactIds.length)
        }, 'accepted native generation with no persisted original', 65000)
        if (!baseline) await wait(() => driver.evaluate(id => {
          const item = document.querySelector(`.creative-image-status[data-object-id="${id}"]`)
          return item?.getClientRects().length && /正在生成图片|Generating image/u.test(item.innerText) && !item.querySelector('img')
        }, state.taskId), 'explicit native processing status with no original', 5000)
        row.checks.noPreviewBeforeOriginal = await driver.evaluate(() => !document.querySelector('.creative-message.assistant .creative-artifact-card img'))
        assert(row.checks.noPreviewBeforeOriginal, 'An accepted task without an original showed a delivered preview')
        await capture('00-accepted-without-original')
      }
      const result = await wait(async () => {
        if (fixture.diagnostics.firstError) throw Error('Loopback model protocol fixture rejected a request')
        const snapshot = await call({ type: 'snapshot' })
        const messages = snapshot.sessions.find(item => item.id === identity.sessionId)?.value.messages ?? []
        const user = messages.find(item => item.role === 'user')
        const answer = messages.findLast(item => item.role === 'assistant' && item.turnId === user?.turnId)
        const present = await readiness()
        row.runState = present.run.state
        row.receipts = state.receipts.map(receiptSummary); save()
        return (failsPreflight ? state.rejected : state.proof || state.rejected || state.collectRejected) && user &&
          (answer || failsPreflight) && ['completed', 'failed_before_submit', 'failed', 'idle'].includes(present.run.state) && { user, answer }
      }, name + ' original Main operation and reply', 110000)
      const wire = fixture.evidence.slice(requestStart).flatMap(item => item.emittedToolNames)
      row.checks.modelGenerateCalls = wire.filter(tool => tool === 'chat_image_generate').length
      assert.equal(row.checks.modelGenerateCalls, 1)
      assert(!wire.includes('request_decision'), 'A style decision was incorrectly requested')
      row.turnId = result.user.turnId
      const turn = `[data-turn-id="${safeId(row.turnId)}"]`
      const rootReply = `.creative-message.assistant${turn}`
      const answer = `${rootReply}[data-message-id="${safeId(result.answer?.id)}"]`
      const current = submissions().slice(before)
      row.checks.mediaSubmissions = current.length
      report.scope.fixtureModelProtocol = 'Passed'
      if (failsPreflight) {
        assert.equal(current.length, 0, 'Preflight failure hit provider')
        assert(!state.taskId, 'Preflight failure has a task ID')
        assert(!state.proof, 'Preflight failure has an original')
        assert.equal(state.rejected.code, 'chat_media_preflight_rejected')
        assert.equal(state.rejected.effect, 'none')
        assert.equal(state.rejected.recovery, 'after_correction')
        const issue = state.rejected.diagnostics?.find(item => item.code === 'chat_media_preflight_rejected' && item.path === '$.request.size')
        assert(issue?.messageZh && issue?.messageEn, 'Main did not report the specific rejected image size')
        const activity = `.creative-turn-activity${turn}`
        await wait(() => driver.find(`${activity} > summary`), 'visible activity attached to the original turn')
        if (await driver.find(`${activity}:not([open]) > summary`)) await driver.click(`${activity}:not([open]) > summary`)
        const step = `${activity} .creative-execution-step[data-step-state="failed_before_submit"]`
        if (!baseline) await wait(() => driver.evaluate((step, zh, en) => {
          const node = document.querySelector(step)
          if (!node?.getClientRects().length || !node.innerText.includes(zh) && !node.innerText.includes(en)) return false
          node.scrollIntoView({ block: 'center' })
          return true
        }, step, issue.messageZh, issue.messageEn), 'Main-owned presubmit reason is visible in the actual activity')
        const reason = await wait(() => driver.evaluate((activity, answer, turn, reasonZh, reasonEn) => {
          const transcript = document.querySelector(answer)
          if (!transcript?.getClientRects().length) return false
          const containsReason = node => !!node && (node.innerText.includes(reasonZh) || node.innerText.includes(reasonEn))
          const status = document.querySelector(activity)?.getAttribute('data-execution-phase')
          return { specificReasonInReply: containsReason(transcript), specificReasonInNativeActivity: containsReason(document.querySelector(activity)),
            executionPhase: status, renderedPreviewCount: document.querySelectorAll(`.creative-message.assistant${turn} .creative-artifact-card img`).length }
        }, activity, answer, turn, issue.messageZh, issue.messageEn), 'owning visible presubmit reply')
        row.checks.visibleFailure = reason
        await capture('03-presubmit-failure')
        assert(reason.specificReasonInNativeActivity || baseline && reason.specificReasonInReply, 'Preflight failure did not expose the exact Main size reason in the native activity')
        assert.equal(reason.renderedPreviewCount, 0)
        const { events } = await call({ type: 'conversationEvents', sessionId: identity.sessionId, limit: 200 })
        row.checks.queuedAutomaticRepair = events.some(event => event.turnId === row.turnId && event.partId === `goal-repair:${row.turnId}`)
        if (!baseline) assert.equal(row.checks.queuedAutomaticRepair, false, 'Known hard rejection queued automatic repair')
      } else {
        assert(state.proof, 'Main did not verify an original from the original generation operation')
        assert.equal(current.length, 1, 'More or less than one fixture provider submission')
        assert.equal(current[0].matched, true)
        report.scope.fixtureMedia = 'Passed'
        const { task, originals } = await driver.evaluate(async id => ({ task: (await window.videoTool.listImageTasks()).find(task => task.id === id),
          originals: await window.videoTool.listImageArtifacts({ taskId: id }) }), state.taskId)
        assert.equal(task?.status, 'succeeded'); assert.equal(task.request.origin.workspaceItemId, state.workspaceItemId)
        assert.equal(task.request.prompt, prompt); assert.equal(originals.length, 1)
        assert.deepEqual(task.result.artifactIds, [originals[0].id])
        assert.equal(state.proof.originals.length, 1)
        const original = state.proof.originals[0]
        const expectedHash = digest(media.png)
        assert.equal(original.sha256, expectedHash, 'Persisted original verification hash is different from exact fixture response bytes')
        const persistedImages = path.join(profile, 'video-tool', 'generated-results', 'images')
        const file = files(persistedImages).find(file => /\.png$/iu.test(file) && fs.statSync(file).size === media.png.length && digest(fs.readFileSync(file)) === expectedHash)
        assert(file && inside(profile, fs.realpathSync(file)), 'Could not locate the exact persisted PNG within this run’s isolated profile')
        fs.copyFileSync(file, path.join(output, 'original.png'), fs.constants.COPYFILE_EXCL)
        row.original = { evidenceFile: 'original.png', sha256: expectedHash, bytes: media.png.length, id: originals[0].id, taskId: state.taskId, workspaceItemId: state.workspaceItemId }
        report.scope.persistedOriginal = 'Passed'; save()
        const allImageCards = '.creative-message.assistant .creative-artifact-card[data-object-kind="image_task"]'
        const imageCard = `.creative-artifact-card[data-object-kind="image_task"][data-object-id="${safeId(state.taskId)}"][data-artifact-state="available"]`
        const card = `${rootReply} ${imageCard}`
        const ui = async () => driver.evaluate((card, assetId, sha256) => {
          const cards = [...document.querySelectorAll(card)]
          const images = cards.flatMap(node => Array.from(node.querySelectorAll('img')).filter(img => img.naturalWidth > 0 && img.getClientRects().length))
          return images.length === 1 && /^(?:hoodmagic-image|hoodmagic-media|hoodmagic-workbench):/u.test(images[0].currentSrc) && images[0].currentSrc.split(/[/?#]/u).some(part => part === assetId || part === sha256) &&
            cards.some(node => [...node.querySelectorAll('button')].some(button => !button.disabled && /打开|定位|Open|Go to/u.test(button.textContent)))
        }, card, originals[0].id, expectedHash)
        try {
          await wait(ui, 'decoded original preview and enabled open action in this exact reply', baseline ? 5000 : 20000)
          if (!baseline) {
            assert(await driver.evaluate((card, answer) => {
              const image = document.querySelector(card)
              return /1 张原图可用|1 original image available/u.test(image?.innerText ?? '') &&
                !document.querySelector(`${answer} .creative-artifact-card[data-object-kind="task"]`)
            }, card, answer), 'The reply must count the original and not promote its Chat container to a second result card')
          }
          await wait(() => driver.evaluate(() => !document.querySelector('.creative-composer-submit button[aria-label="停止此会话"], .creative-composer-submit button[aria-label="Stop this chat"]')), 'finished reply visible after composer settles')
          const captureGeometry = await wait(() => driver.evaluate(card => {
            const target = document.querySelector(card)
            const viewport = target?.closest('.creative-messages')
            if (!target || !viewport) return false
            target.scrollIntoView({ block: 'center' })
            const a = target.getBoundingClientRect(), b = viewport.getBoundingClientRect()
            const full = a.top >= Math.max(0, b.top) - 1 && a.bottom <= Math.min(innerHeight, b.bottom) + 1
            return full || a.height > b.height ? { full, cardHeight: Math.round(a.height), viewportHeight: Math.round(b.height) } : false
          }, card), 'center original result card within the actual transcript viewport')
          row.checks.captureGeometry = captureGeometry
          // The continuation can have a different turn ID. Count all image
          // cards, then prove the only one belongs to the original user turn.
          row.checks.conversationImageCards = await driver.evaluate(all =>
            [...document.querySelectorAll(all)].map(node => ({ turnId: node.closest('.creative-message')?.dataset.turnId,
              taskId: node.dataset.objectId, openable: [...node.querySelectorAll('button')].some(button => !button.disabled) })), allImageCards)
          await capture('01-assistant-preview')
          if (!baseline) assert.deepEqual(row.checks.conversationImageCards, [{ turnId: row.turnId, taskId: state.taskId, openable: true }],
            'Expected one openable image card in the whole conversation, attached to the original user turn')
          const openChat = ['在 Chat 中打开', 'Open in Chat']
          await driver.click(`${card} button`, baseline ? [...openChat, '打开编辑', 'Open to edit', '打开查看', 'Open to view'] : openChat)
          const generation = `[data-generation-source-id="${safeId(state.taskId)}"]`
          const owner = `[data-workspace-item-id="${safeId(state.workspaceItemId)}"][aria-current="page"]`
          await wait(() => driver.evaluate((generation, owner) => !!document.querySelector(generation)?.getClientRects().length && !!document.querySelector(owner), generation, owner), 'original native Chat with exact generation task', 20000)
          await capture('02-native-chat')
          row.checks.sameChat = true
          await driver.evaluate(() => {
            window.videoTool.chatMediaSessions.onSessionChanged(session => {
              globalThis.__deliverySmokeMediaSessionId = session.sessionId
            })
          })
          await driver.click(`${generation} .image-task-card__open-preview`)
          const rendered = await wait(() => driver.evaluate(async () => {
            const image = document.querySelector('.media-workspace-dialog .media-preview img')
            if (!image?.naturalWidth || !globalThis.__deliverySmokeMediaSessionId) return false
            const session = await window.videoTool.chatMediaSessions.readSession(globalThis.__deliverySmokeMediaSessionId)
            return { mode: session.mode, owner: session.workspaceItemId, artifactId: session.source.artifactId }
          }), 'native media viewer decodes the original with exact Main owner and source')
          assert.deepEqual(rendered, { mode: 'preview', owner: state.workspaceItemId, artifactId: originals[0].id })
          row.checks.nativeViewerOpenedOriginal = true
          await capture('04-original-viewer')
          await driver.key('Escape')
          await wait(() => driver.evaluate(() => !document.querySelector('.media-workspace-dialog')), 'native media viewer closed')
          report.scope.phaseCTest = baseline ? 'Unrun' : 'Passed'
        } catch (error) {
          report.scope.phaseCTest = 'Failed'; row.checks.phaseCError = errorCode(error)
          if (!baseline) throw error
        }
      }
      row.status = report.scope.phaseCTest === 'Failed' && !failsPreflight ? 'Failed' : 'Passed'; save()
    }

    for (const [name, fail] of [['success', false], ['presubmitFailure', true]]) {
      try { await runCase(name, fail) }
      catch (error) { report.cases[name].failure = errorCode(error); console.error(`${name}: ${report.cases[name].failure}`); await capture(`${name}-diagnostic`).catch(() => {}); save() }
    }
    if (Object.values(report.cases).every(row => row.status === 'Passed')) {
      assert.equal(submissions().length, 1, 'Provider call count changed after both cases ended')
      report.scope.actualDevElectron = 'Passed'
    }
    report.status = report.scope.actualDevElectron
  } catch (error) { report.failure = errorCode(error); if (report.scope.actualDevElectron === 'Failed') report.status = 'Failed' }
  finally {
    if (driver) {
      await driver.main(() => setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 250)).catch(() => {})
      await driver.finish().catch(() => {})
    }
    if (child && child.exitCode === null) {
      await wait(() => child.exitCode !== null, 'owned Electron exit', 12000).catch(() => child.kill())
    }
    if (verifyNetwork) try { report.network = verifyNetwork() } catch (error) { report.status = 'Failed'; report.scope.actualDevElectron = 'Failed'; report.network = { error: errorCode(error) } }
    if (fixture) await fixture.close()
    if (proxy) { proxy.closeAllConnections(); await new Promise(resolve => proxy.close(resolve)) }
    report.finishedAt = new Date().toISOString(); save()
  }
  console.log(`${report.status}: ${evidence}`)
  if (report.status !== 'Passed') process.exitCode = 1
}
main().catch(error => { console.error(errorCode(error)); process.exitCode = 1 })
