'use strict'

// The fixture plugin applies only to this isolated source bundle. No production
// source, out/, release/, user profile, fetch implementation or IPC handler is
// replaced. The added CA still requires normal TLS certificate verification.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const { createRequire } = require('node:module')
const { connect, wait } = require('./media-in-app-editing/electron-driver.cjs')

const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const json = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2))
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const check = (condition, message) => {
  if (!condition) throw Error(message)
}
const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })

async function run() {
  const parent = path.join(root, 'tmp/network-settings-main')
  fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, 'run-'))
  const output = path.join(root, 'output/network-settings-main', path.basename(temporary))
  const isolatedApp = path.join(temporary, 'application')
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(output, { recursive: true })
  fs.mkdirSync(isolatedApp)
  fs.mkdirSync(profile)
  for (const directory of [isolatedApp, temporary])
    fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(directory, 'node_modules'), 'junction')
  json(path.join(isolatedApp, 'package.json'), {
    name: 'hoodmagic-network-main-acceptance',
    version: '1.0.0',
    type: 'module',
    main: 'out/main/index.js',
  })
  const report = {
    status: 'Unrun',
    startedAt: new Date().toISOString(),
    temporary,
    output,
    evidenceClass: 'isolated full-source Electron + real typed IPC/service/transport + controlled verified TLS CONNECT',
    branch: cp.execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim(),
    head: cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    bundle: 'Unrun',
    packaging: 'Unrun',
    realSuppliers: 'Unrun',
    inputs: [],
    actions: [],
    captures: [],
    checks: [],
    requests: [],
    tunnels: [],
    runtimes: [],
    controls: [
      'test CA trusted only by isolated bundle',
      'allowlisted local CONNECT destination',
      'synthetic provider credentials',
      'production Main network test target resolver without fixture substitution',
    ],
    sourceFiles: {},
  }
  for (const file of [
    'main/bootstrap/MainCoreRuntime.ts',
    'main/bootstrap/MainProcessComposition.ts',
    'main/bootstrap/MainIpcComposition.ts',
    'main/bootstrap/MainNetworkTestTargetResolver.ts',
    'main/network/NetworkConfigurationService.ts',
    'main/network/registerNetworkConfigurationIpc.ts',
    'main/media/runtime/ProviderHttpTransportPolicy.ts',
    'main/network/MainNetworkConnectors.ts',
    'preload/networkConfigurationIpcApi.ts',
    'shared/ipc/networkConfiguration.ts',
    'renderer/src/components/settings/NetworkSettingsPanel.tsx',
    'renderer/src/components/settings/ProviderModelDialogs.tsx',
    'renderer/src/components/settings/ProviderInstallationEditor.tsx',
    'renderer/src/views/SettingsView.tsx',
    'renderer/src/i18n/features/settings.ts',
  ])
    report.sourceFiles[file] = hash(path.join(applicationRoot, 'src', file))
  console.log(`Evidence: ${output}`)
  const certificate = path.join(temporary, 'fixture.crt')
  const privateKey = path.join(temporary, 'fixture.key')
  const openssl = 'C:/Program Files/Git/usr/bin/openssl.exe'
  cp.execFileSync(
    openssl,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      privateKey,
      '-out',
      certificate,
      '-days',
      '2',
      '-subj',
      '/CN=network-provider.example.test',
      '-addext',
      'subjectAltName=DNS:network-provider.example.test,IP:127.0.0.1',
    ],
    { windowsHide: true, stdio: 'ignore' },
  )
  const ca = fs.readFileSync(certificate, 'utf8')
  const key = fs.readFileSync(privateKey, 'utf8')
  const sockets = new Set()
  const servers = []
  const pendingResponses = []
  let responseMode = 'normal'
  const providerKey = 'synthetic-network-fixture-key'
  const track = (server) => {
    servers.push(server)
    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
    return server
  }
  const provider = track(
    https.createServer({ key, cert: ca }, (request, response) => {
      const authenticated = request.headers.authorization === `Bearer ${providerKey}`
      const entry = {
        sequence: report.requests.length + 1,
        method: request.method,
        path: request.url,
        authenticated,
        proxyHeaderAtProvider: Boolean(request.headers['proxy-authorization']),
        mode: responseMode,
        receivedAt: new Date().toISOString(),
        closed: false,
      }
      report.requests.push(entry)
      response.once('close', () => {
        entry.closed = true
      })
      const reply = () => {
        entry.releasedAt = new Date().toISOString()
        if (response.destroyed) {
          entry.releaseAfterClose = true
          return
        }
        const status = request.method !== 'GET' ? 405 : request.url !== '/v1/models' ? 404 : authenticated ? 200 : 401
        entry.httpStatus = status
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(
          JSON.stringify(
            status === 200
              ? { object: 'list', data: [{ id: 'network-future-fixture-model', type: 'text', object: 'model' }] }
              : { error: { message: 'controlled fixture response' } },
          ),
        )
      }
      if (responseMode === 'hold') pendingResponses.push(reply)
      else reply()
    }),
  )
  const providerPort = await listen(provider)
  const authority = `network-provider.example.test:${providerPort}`
  const origin = `https://${authority}/v1`
  const createProxy = async (name) => {
    const server = track(http.createServer((_request, response) => response.writeHead(405).end()))
    server.on('connect', (request, socket, head) => {
      const entry = {
        proxy: name,
        authority: request.url,
        hasProxyCredential: Boolean(request.headers['proxy-authorization']),
      }
      report.tunnels.push(entry)
      if (request.url !== authority) {
        entry.rejected = true
        socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
        return
      }
      const upstream = net.connect(providerPort, '127.0.0.1', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) upstream.write(head)
        socket.pipe(upstream)
        upstream.pipe(socket)
      })
      sockets.add(upstream)
      upstream.once('close', () => sockets.delete(upstream))
      upstream.on('error', () => socket.destroy())
      socket.on('error', () => upstream.destroy())
      socket.once('close', () => upstream.destroy())
    })
    return listen(server)
  }
  const proxyA = await createProxy('draft-A')
  const proxyB = await createProxy('saved-B')
  const fixtureFactory = path.join(temporary, 'fixtureMain.ts')
  fs.writeFileSync(
    fixtureFactory,
    `
// This module is generated only in tmp and imported only by the isolated bundle.
export const fixtureMain = {
  transportOptions: {tlsCa: ${JSON.stringify(ca)}},
  observe(runtime: any) {
    Object.defineProperty(globalThis, '__networkSettingsAcceptance', {value: Object.freeze({
      readPublicNetwork: () => runtime.getNetworkConfigurationService().publicDto(),
      readNetwork: async () => {
        const data = await runtime.getVideoToolDataStore().read();
        const value = data.settings.network;
        return {mode: value?.mode ?? 'system', revision: value?.revision ?? 0,
          port: value?.manualProxy?.port, hasCredentialReference: Boolean(value?.proxyCredentialId)};
      }
    }), configurable: true});
    process.stdout.write('[network-settings-owned-main-ready]\\n');
  }
};
`,
  )
  // Exact markers fail loudly on source drift instead of broad source rewriting.
  const configPath = path.join(temporary, 'electron.vite.config.mts')
  fs.writeFileSync(
    configPath,
    `
import current from ${JSON.stringify(path.join(applicationRoot, 'electron.vite.config.ts').replaceAll('\\', '/'))};
const output=${JSON.stringify(path.join(isolatedApp, 'out').replaceAll('\\', '/'))};
const fixture=${JSON.stringify(fixtureFactory.replaceAll('\\', '/'))};
const once=(source,from,to)=>{if(source.split(from).length!==2)throw Error('Fixture marker drift: '+from);return source.replace(from,to)};
export default {...current,
 main:{...current.main,plugins:[...current.main.plugins,{
  name:'isolated-network-fixture-factory',enforce:'pre',
  transform(source,id){
   const file=id.replaceAll('\\\\','/');
   if(file.endsWith('/src/main/bootstrap/MainCoreRuntime.ts'))
    return 'import {fixtureMain} from '+JSON.stringify(fixture)+';\\n'+once(source,
      'const providerHttpTransportPolicy = createMainProviderHttpTransportPolicy({',
      'const providerHttpTransportPolicy = createMainProviderHttpTransportPolicy({ ...fixtureMain.transportOptions,');
   if(file.endsWith('/src/main/bootstrap/MainProcessComposition.ts'))
    return 'import {fixtureMain} from '+JSON.stringify(fixture)+';\\n'+once(source,
      '  const isTrustedWorkflowRuntimeSender =',
      '  fixtureMain.observe(core);\\n  const isTrustedWorkflowRuntimeSender =');
  }
 }],build:{...current.main.build,outDir:output+'/main',emptyOutDir:true}},
 preload:{...current.preload,build:{...current.preload.build,outDir:output+'/preload',emptyOutDir:true}},
 renderer:{...current.renderer,build:{...current.renderer.build,outDir:output+'/renderer',emptyOutDir:true}}
};
`,
  )
  const cli = path.join(path.dirname(req.resolve('electron-vite/package.json')), 'bin/electron-vite.js')
  const build = cp.spawnSync(process.execPath, [cli, 'build', '--config', configPath], {
    cwd: applicationRoot,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 150000,
    maxBuffer: 12 * 1024 * 1024,
  })
  fs.writeFileSync(path.join(output, 'isolated-bundle.log'), String(build.stdout) + String(build.stderr))
  report.bundle = build.status === 0 ? 'Passed' : 'Failed'
  let child,
    driver,
    deadline,
    processLog = ''
  const stop = async () => {
    clearTimeout(deadline)
    if (driver) await driver.finish().catch(() => {})
    driver = undefined
    if (child && child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve))
      child.kill()
      await exited
    }
    child = undefined
  }
  const start = async () => {
    const portServer = net.createServer()
    const inspectorPort = await listen(portServer)
    await new Promise((resolve) => portServer.close(resolve))
    const env = { ...process.env }
    for (const name of [
      'ELECTRON_RUN_AS_NODE',
      'ELECTRON_RENDERER_URL',
      'HOODMAGIC_PROVIDER_CHAIN_FIXTURE',
      'B12_PACKAGED_E2E',
      'B15_PACKAGED_E2E',
      'NODE_TLS_REJECT_UNAUTHORIZED',
    ])
      delete env[name]
    const logOffset = processLog.length
    child = cp.spawn(
      req('electron'),
      [isolatedApp, `--user-data-dir=${profile}`, `--inspect=127.0.0.1:${inspectorPort}`, '--use-angle=d3d11-warp'],
      {
        cwd: root,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    child.stdout.on('data', (bytes) => {
      processLog += bytes
    })
    child.stderr.on('data', (bytes) => {
      processLog += bytes
    })
    deadline = setTimeout(() => child.kill(), 180000)
    await wait(
      () => {
        if (child.exitCode !== null) throw Error(`Electron exited before composition: ${child.exitCode}`)
        return processLog.slice(logOffset).includes('[network-settings-owned-main-ready]')
      },
      'isolated runtime composition readiness',
      45000,
    )
    driver = await connect(
      { root, applicationRoot, profile, output, port: inspectorPort, packaged: false, retainInspectorPromises: true },
      child,
      report,
    )
    report.runtimes.push(report.runtime)
    await driver.surface(1280, 900)
    await driver.wait(
      () => driver.evaluate(() => Boolean(window.videoTool && document.querySelector('.topbar-settings-button'))),
      'production App ready',
    )
  }
  const networkRead = () => driver.main(() => globalThis.__networkSettingsAcceptance.readNetwork())
  const panel = '.network-settings-panel'
  const change = async (selector, value) => {
    await driver.click(selector)
    await driver.key('A', ['control'])
    await driver.type(String(value))
    check(
      await driver.evaluate(
        (selector, value) => document.querySelector(selector)?.value === value,
        selector,
        String(value),
      ),
      `Native input was not persisted: ${selector}`,
    )
  }
  const networkButton = (label) => driver.click(`${panel} button`, [label])
  const networkMessage = () =>
    driver.evaluate(() => document.querySelector('.network-settings-test-result')?.textContent ?? '')
  const captureNetworkResult = async (name) => {
    // Exercise the real scroll container so the result is visible in evidence,
    // rather than capturing only the fields above an offscreen status.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const target = await driver.evaluate(() => {
        const result = document.querySelector('.network-settings-test-result')
        const content = document.querySelector('.settings-content')
        if (!result || !content) return null
        const rect = result.getBoundingClientRect()
        const clip = content.getBoundingClientRect()
        return {
          visible: rect.top >= clip.top + 4 && rect.bottom <= clip.bottom - 4,
          x: clip.right - 48,
          y: clip.top + clip.height / 2,
          deltaY: rect.top < clip.top ? 360 : -360,
        }
      })
      check(target, 'Missing network test result or Settings scroll container')
      if (target.visible) {
        await driver.capture(name)
        return
      }
      await driver.input([{ type: 'mouseWheel', x: target.x, y: target.y, deltaY: target.deltaY, deltaX: 0 }])
      await driver.delay(80)
    }
    throw Error('Native scrolling did not reveal the network test result')
  }
  const goto = (label) => driver.click('.settings-nav button', [label])
  const release = () => {
    for (const reply of pendingResponses.splice(0)) reply()
  }
  try {
    check(build.status === 0, 'Isolated source build failed')
    await start()
    const providerId = await driver.evaluate(
      async (origin, providerKey) => {
        const { registryFingerprint } = await window.videoTool.listProviderInstallationDefinitions()
        return (
          await window.videoTool.upsertProviderInstallation({
            registryFingerprint,
            providerDefinitionId: 'openai-compatible',
            connectionKind: 'custom',
            displayName: 'Network acceptance provider',
            url: origin,
            apiKey: providerKey,
          })
        ).id
      },
      origin,
      providerKey,
    )
    report.providerId = providerId
    await driver.click('.topbar-settings-button')
    await goto('网络')
    await driver.wait(
      () => driver.evaluate(() => document.querySelector('input[value=system]')?.checked),
      'default system draft',
    )
    check((await networkRead()).revision === 0, 'Fresh profile did not use default system configuration')
    await driver.click(`${panel} input[value=manual]`)
    await change(`${panel} input[id$="-host"]`, '127.0.0.1')
    await change(`${panel} input[id$="-port"]`, proxyA)
    await networkButton('测试连接')
    await driver.wait(async () => (await networkMessage()).includes('接口需要认证或认证未通过'), 'anonymous 401')
    check((await networkMessage()).includes('网络已连通'), 'Anonymous 401 misreported connectivity failure')
    check(
      report.requests.at(-1)?.authenticated === false && report.requests.at(-1)?.httpStatus === 401,
      'Anonymous request sent supplier key',
    )
    check((await networkRead()).mode === 'system', 'Testing implicitly saved network draft')
    report.checks.push('native-draft-edit-real-main-anonymous-401-connectivity-not-directory')
    await captureNetworkResult('anonymous-401-draft-isolated')
    await driver.click(`${panel} .network-settings-test input[type=checkbox]`)
    await networkButton('测试连接')
    await driver.wait(
      async () => (await networkMessage()).includes('认证通过') && (await networkMessage()).includes('目录响应有效'),
      'explicit key directory 200',
    )
    check(
      report.requests.at(-1)?.authenticated === true && report.requests.at(-1)?.httpStatus === 200,
      'Explicit credential did not reach supplier',
    )
    report.checks.push('explicit-saved-provider-key-real-directory-200-no-generation')
    await captureNetworkResult('explicit-credential-directory-200')
    responseMode = 'hold'
    let before = report.requests.length
    await networkButton('测试连接')
    await wait(() => report.requests.length > before, 'controlled pending cancel request')
    const cancelled = report.requests.at(-1)
    await networkButton('取消测试')
    await wait(() => cancelled.closed, 'Main transport cancelled response/socket')
    release()
    await driver.paint()
    check(
      (await networkMessage()).includes('已取消') && !(await networkMessage()).includes('目录响应有效'),
      'Late cancelled response replaced cancellation',
    )
    report.checks.push('native-cancel-real-main-abort-releases-socket-and-rejects-late-result')
    before = report.requests.length
    await networkButton('测试连接')
    await wait(() => report.requests.length > before, 'controlled pending hidden request')
    const hidden = report.requests.at(-1)
    await goto('供应商')
    await wait(() => hidden.closed, 'Hidden page cancels Main test')
    release()
    await goto('网络')
    await driver.wait(
      () => driver.evaluate(() => document.querySelector('input[id$="-host"]')?.value === '127.0.0.1'),
      'draft returned',
    )
    check(!(await networkMessage()).includes('目录响应有效'), 'Hidden page accepted a late result')
    check((await networkRead()).mode === 'system', 'Hidden/return saved draft implicitly')
    report.checks.push('hidden-consumer-real-main-cancel-draft-restored-late-result-discarded')
    responseMode = 'normal'
    await change(`${panel} input[id$="-port"]`, proxyB)
    await networkButton('保存网络设置')
    await driver.wait(
      async () => (await networkRead()).port === proxyB && (await networkRead()).revision === 1,
      'Main saved B revision',
    )
    await networkButton('测试连接')
    await driver.wait(async () => (await networkMessage()).includes('目录响应有效'), 'new saved route')
    check(report.tunnels.at(-1)?.proxy === 'saved-B', 'Saved configuration did not route new request through B')
    report.checks.push('native-save-real-service-cas-new-config-route-B')
    await captureNetworkResult('saved-new-route-B')
    await driver.key('Escape')
    await driver.wait(() => driver.evaluate(() => !document.querySelector('.settings-modal')), 'clean Settings close')
    await driver.main(() => globalThis.__mediaInAppAudit.electron.app.quit())
    // Node deliberately waits for an attached inspector before exiting.
    await driver.finish().catch(() => {})
    driver = undefined
    await wait(() => child.exitCode !== null, 'clean isolated shutdown', 20000)
    await stop()
    await start()
    check(
      (await networkRead()).port === proxyB && (await networkRead()).revision === 1,
      'Restart lost saved network configuration',
    )
    await driver.click('.topbar-settings-button')
    await goto('网络')
    await driver.wait(
      () => driver.evaluate((port) => document.querySelector('input[id$="-port"]')?.value === String(port), proxyB),
      'restart UI saved port',
    )
    check(
      await driver.evaluate(() => !document.querySelector('.network-settings-test input[type=checkbox]')?.checked),
      'New Settings session did not default to anonymous',
    )
    report.checks.push('restart-real-persistence-restores-B-and-anonymous-choice-default')
    await goto('供应商')
    const providerLabels = await driver.evaluate(() =>
      [...document.querySelectorAll('.settings-provider-sidebar nav button')]
        .filter((button) => button.querySelector('strong')?.textContent === 'Network acceptance provider')
        .map((button) => button.textContent.trim()),
    )
    await driver.click('.settings-provider-sidebar nav button', providerLabels)
    await driver.wait(
      () => driver.evaluate(() => Boolean(document.querySelector('.settings-provider-detail input[name=apiKey]'))),
      'provider editor',
    )
    await change('.settings-provider-detail form input', 'Network provider draft retained')
    // A port with no listener produces a genuine production proxy route error.
    const closedServer = net.createServer()
    const closedPort = await listen(closedServer)
    await new Promise((resolve) => closedServer.close(resolve))
    await goto('网络')
    await change(`${panel} input[id$="-port"]`, closedPort)
    await networkButton('保存网络设置')
    await driver.wait(async () => (await networkRead()).port === closedPort, 'bad proxy saved')
    await goto('供应商')
    await driver.click('.settings-provider-detail button', ['拉取模型'])
    const top = '.modal-surface-backdrop[data-modal-top="true"] > [role=dialog]'
    await driver.wait(
      () => driver.evaluate((top) => Boolean(document.querySelector(`${top} [role=alert]`)), top),
      'real preview network failure',
    )
    await driver.capture('preview-real-proxy-failure-before-recovery')
    // This check intentionally fails before the preview recovery UI is fixed.
    await driver.click(`${top} button`, ['重试'])
    await driver.wait(
      () => driver.evaluate((top) => Boolean(document.querySelector(`${top} [role=alert]`)), top),
      'preview retry safely fails again',
    )
    await driver.click(`${top} button`, ['打开网络设置'])
    await driver.wait(
      () =>
        driver.evaluate(
          () =>
            Boolean(document.querySelector('.network-settings-panel:not([hidden])')) &&
            !document.querySelector('.settings-model-dialog'),
        ),
      'preview closes into Network',
    )
    check(
      await driver.evaluate(
        () =>
          document.querySelector('.settings-provider-detail form input')?.value === 'Network provider draft retained',
      ),
      'Preview recovery lost provider draft',
    )
    await change(`${panel} input[id$="-port"]`, proxyB)
    await networkButton('保存网络设置')
    await driver.wait(async () => (await networkRead()).port === proxyB, 'route restored from preview failure')
    await networkButton('返回供应商设置')
    check(
      await driver.evaluate(
        () =>
          document.querySelector('.settings-provider-detail form input')?.value === 'Network provider draft retained',
      ),
      'Network return lost provider draft',
    )
    await driver.click('.settings-provider-detail form input')
    await driver.capture('returned-provider-name-draft-retained')
    await driver.click('.settings-provider-detail button', ['拉取模型'])
    await driver.wait(
      () => driver.evaluate((top) => Boolean(document.querySelector(`${top} .settings-preview-row`)), top),
      'real directory preview recovered',
    )
    await driver.capture('preview-network-recovery-provider-draft-retained')
    await driver.click(`${top} footer button`, ['取消'])
    report.checks.push('real-preview-failure-retry-network-return-retains-provider-draft-directory-recovered')
    await driver.key('Escape')
    await driver.wait(
      () => driver.evaluate(() => Boolean(document.querySelector('.settings-discard-panel'))),
      'provider draft close protection',
    )
    await driver.click('.settings-discard-panel button', ['继续编辑'])
    check(
      await driver.evaluate(
        () =>
          document.querySelector('.settings-provider-detail form input')?.value === 'Network provider draft retained',
      ),
      'Continue editing lost provider draft',
    )
    report.checks.push('real-settings-leave-protection-preserves-provider-draft')
    check(
      report.requests.every((request) => request.method === 'GET' && request.path === '/v1/models'),
      'Unexpected generation/write request',
    )
    check(
      report.tunnels.every((tunnel) => tunnel.authority === authority && !tunnel.rejected),
      'Uncontrolled CONNECT target',
    )
    check(
      report.requests.every((request) => !request.proxyHeaderAtProvider),
      'Proxy credential leaked to supplier',
    )
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'
    report.error = String(error?.stack || error)
    if (driver) await driver.capture('failure').catch(() => {})
    process.exitCode = 1
  } finally {
    release()
    await stop()
    for (const socket of sockets) socket.destroy()
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
    report.finishedAt = new Date().toISOString()
    // The shared driver was originally written for a synthetic transport and
    // labels every Undici create event "unexpected-main-network". Preserve its
    // observations and state their meaning for this real-transport acceptance.
    report.mainNetworkObservations = {
      source: 'shared driver diagnostics_channel undici:request:create',
      interpretation:
        'real Main requests are expected; controlled supplier and CONNECT logs above verify their destinations',
      driverEvents: report.network ?? [],
    }
    fs.writeFileSync(path.join(output, 'electron-process.log'), processLog)
    json(path.join(output, 'report.json'), report)
    console.log(`${report.status}: ${output}`)
    if (report.error) console.error(report.error)
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
