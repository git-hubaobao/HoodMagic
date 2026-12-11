'use strict'

// Production Windows package only. The task owns this empty profile and a
// deny-only loopback proxy; no runtime/model/IPC implementation is substituted.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { captureAssistantUxWindow } = require('./creative-assistant-ux-native-capture.cjs')
const root = path.resolve(__dirname, '..')
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function createAssistantEnvironmentSession(electronLauncher, options = {}) {
  const parent = path.join(root, 'tmp/assistant-environment-2026-11-10')
  fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, 'app-'))
  const profile = path.join(temporary, 'profile')
  const output = options.output ?? path.join(root, 'output/creative-assistant-ux-2026-11-09/environment-2026-11-10/packaged-app')
  fs.mkdirSync(path.join(profile, 'video-tool'), { recursive: true })
  fs.mkdirSync(output, { recursive: true })
  // Fail before opening any server if the package or mandatory resources are
  // absent; callers cannot clean up a session that was never returned.
  const executable = path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe')
  const resources = path.join(path.dirname(executable), 'resources')
  const packageIdentity = Object.fromEntries(['HoodMagic.exe', 'resources/app.asar', 'resources/creative-runtime/opencode-windows-x64.zip', 'resources/creative-runtime/runtime-manifest.json', 'resources/creative-runtime/LICENSE.txt'].map(relative => {
    const file = path.join(path.dirname(executable), relative)
    return [relative, { bytes: fs.statSync(file).size, sha256: hash(file) }]
  }))
  const networkRequests = []
  const proxy = http.createServer((request, response) => {
    networkRequests.push({ at: new Date().toISOString(), method: request.method, target: request.url })
    response.writeHead(503); response.end('Task-owned offline acceptance proxy')
  })
  proxy.on('connect', (request, socket) => {
    networkRequests.push({ at: new Date().toISOString(), method: 'CONNECT', target: request.url })
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
  })
  await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve) })
  const network = { version: 1, revision: 0, mode: 'manual', manualProxy: {
    protocol: 'http', host: '127.0.0.1', port: proxy.address().port, authEnabled: false,
  } }
  fs.writeFileSync(path.join(profile, 'video-tool/data.json'), JSON.stringify({
    version: 4, settings: { appearanceTheme: 'dark', interfaceLanguage: 'zh', network },
    folders: [], workspaceItems: [], tasks: [], pendingProjectCleanups: [],
    mediaProviderProfiles: [], imageProviderProfiles: [], imageTasks: [], imageArtifacts: [],
    usageRecords: [], promptTemplateCategories: [], promptTemplates: [], textLibraryItems: [],
    assetCache: { groups: [], items: [] },
    providerConfigurationV5: { version: 5, providerProfiles: [], providerConnections: [], mediaModelConfigs: [], retiredModelBindings: [], defaults: {} },
  }, null, 2))
  const runtimeDirectory = path.join(profile, 'video-tool/creative/environment/1.19.5')
  const environment = { ...process.env, TEMP: temporary, TMP: temporary, TMPDIR: temporary }
  for (const name of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'HOODMAGIC_CREATIVE_FIXTURE_URL', 'HOODMAGIC_OPENCODE_EXE', 'HOODMAGIC_PROVIDER_CHAIN_FIXTURE', 'HOODMAGIC_OPENCODE_ZIP']) delete environment[name]
  const report = {
    status: 'Unrun', startedAt: new Date().toISOString(), profile, temporary, output,
    evidenceClass: 'Production packaged Windows App/Main/preload/storage; official bundled OpenCode; task-owned empty profile and deny-only application proxy. No model or media fixture configured.',
    realPaidRequests: 0, externalRuntimeDownload: 'Unrun', network, networkRequests,
    packageIdentity,
    checks: [], captures: [], launches: [], runtimeObservations: [], errors: [],
  }
  const s = { profile, temporary, output, executable, resources, runtimeDirectory, environment, report, app: undefined, page: undefined }
  s.save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  s.check = async (id, run) => {
    const row = { id, status: 'Unrun', startedAt: new Date().toISOString() }; report.checks.push(row); s.save()
    try { Object.assign(row, await run()); row.status = 'Passed'; return row }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack ?? error); throw error }
    finally { row.finishedAt = new Date().toISOString(); s.save() }
  }
  s.capture = label => captureAssistantUxWindow({ s, output, report, save: s.save }, label)
  s.readiness = async () => {
    const response = await s.page.evaluate(() => window.videoTool.creative({ type: 'readiness' }))
    assert(!response.error, JSON.stringify(response.error)); return response.result
  }
  s.runtimeFiles = () => Object.fromEntries(['opencode.exe', 'installation.json', 'LICENSE.txt'].map(name => {
    const file = path.join(runtimeDirectory, name), stat = fs.statSync(file)
    return [name, { sha256: hash(file), bytes: stat.size, mtimeMs: stat.mtimeMs }]
  }))
  s.launch = async () => {
    try {
    const began = Date.now()
    s.app = await electronLauncher.launch({ executablePath: executable, cwd: root, env: environment,
      args: ['--user-data-dir=' + profile, '--use-angle=d3d11-warp'], timeout: 45000 })
    s.page = await s.app.firstWindow(); s.page.setDefaultTimeout(15000)
    s.page.on('pageerror', error => { report.errors.push({ at: new Date().toISOString(), error: String(error) }); s.save() })
    await s.page.locator('.app-settings-button').waitFor()
    const identity = await s.app.evaluate(({ app, BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html'))
      return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'),
        appPath: app.getAppPath(), bounds: window?.getBounds(), display: screen.getDisplayMatching(window.getBounds()).workArea, zoom: window?.webContents.getZoomFactor() }
    })
    assert(identity.packaged); assert.equal(path.resolve(identity.profile).toLowerCase(), profile.toLowerCase())
    report.launches.push({ at: new Date().toISOString(), windowReadyMs: Date.now() - began, ...identity }); s.save()
    return identity
    } catch (error) {
      report.errors.push({ at: new Date().toISOString(), phase: 'launch', error: String(error.stack ?? error) }); s.save()
      throw error
    }
  }
  s.closeApp = async () => { if (s.app) await s.app.close(); s.app = undefined; s.page = undefined; s.save() }
  s.finish = async () => {
    await s.closeApp(); await new Promise(resolve => proxy.close(resolve))
    report.finishedAt = new Date().toISOString()
    report.status = report.errors.length || report.checks.some(check => check.status === 'Failed') ? 'Failed'
      : report.launches.length && report.checks.length && report.checks.every(check => check.status === 'Passed') ? 'Passed' : 'Unrun'
    s.save()
  }
  s.save(); return s
}

module.exports = { createAssistantEnvironmentSession }
