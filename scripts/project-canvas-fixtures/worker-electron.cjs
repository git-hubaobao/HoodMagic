'use strict'
// Launch the existing out/ only. Allow the native agent and the local text fixture, never a configured user provider.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomUUID, createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { verifyNativeBuild } = require('../lib/native-engines.cjs')
const { connect, wait } = require('../media-in-app-editing/electron-driver.cjs')
const { inspectorPort } = require('./inspector-port.cjs')
const root = path.resolve(__dirname, '../..'), applicationRoot = path.join(root, 'apps/video-tool')
const requireApp = require('node:module').createRequire(path.join(applicationRoot, 'package.json'))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const fileHash = file => hash(fs.readFileSync(file))
function build() {
  const out = path.join(applicationRoot, 'out')
  const files = fs.readdirSync(out, { recursive: true }).filter(name => /\.(js|html|css|cjs|mjs)$/.test(name)).sort()
  assert(files.includes(path.join('main', 'index.js')) && files.includes(path.join('renderer', 'index.html')), 'Missing existing out/')
  return hash(JSON.stringify(files.map(name => [name, fileHash(path.join(out, name))])))
}
const runtime = () => verifyNativeBuild(root)
async function launch(ctx, phase, file, verify) {
  const { run, output, report, fixture } = ctx
  assert.equal(build(), report.build, 'out changed between runs; rerun against a single build')
  const trace = report[phase] = { actions: [], inputs: [], captures: [] }
  const dir = path.join(run, phase), home = path.join(dir, 'home')
  const h = hash(file.toLowerCase())
  const key = `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`
  const domain = path.join(dir, 'host/project-domains', key), profile = path.join(domain, 'profile')
  fs.mkdirSync(profile, { recursive: true }); fs.mkdirSync(home)
  fs.writeFileSync(path.join(domain, 'instance.json'), JSON.stringify({ file, operationId: randomUUID(),
    ...(phase === 'create' ? { createTitle: 'Worker verification' } : {}) }), { flag: 'wx' })
  const env = { TEMP: dir, TMP: dir, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    HOODMAGIC_CREATIVE_FIXTURE_URL: fixture.origin,
    HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1,localhost' }
  for (const name of ['SystemRoot','WINDIR','PATH','COMSPEC','PATHEXT','SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramData','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','OS']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  const port = await inspectorPort()
  const child = spawn(requireApp('electron'), [applicationRoot, `--user-data-dir=${profile}`, `--hoodmagic-project=${key}`, `--inspect=127.0.0.1:${port}`,
    '--disable-background-networking','--disable-component-update','--proxy-server=http://127.0.0.1:1',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--use-angle=d3d11-warp'],
  { cwd: root, windowsHide: true, env, stdio: ['ignore','pipe','pipe'] })
  let driver, log = ''
  for (const stream of [child.stderr, child.stdout]) stream.on('data', bytes => { log += bytes })
  try {
    await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject))
    driver = await connect({ applicationRoot, profile, port, output, bootstrapSettleMs: 1200, retainInspectorPromises: true }, child, trace)
    assert.equal(trace.runtime.isPackaged, false)
    assert.equal(trace.runtime.appPath, applicationRoot)
    await guardLoopback(driver)
    await wait(() => driver.evaluate(() => window.videoTool?.projectFileWindow && !!document.querySelector('.creative-composer textarea')), 'isolated project window')
    await driver.surface(1520, 950, 0.9)
    await verify(driver, trace)
  } catch (error) {
    if (driver) {
      trace.ui = await driver.evaluate(() => [...document.querySelectorAll('button, [role=alert], .board-agent, .react-flow__node')]
        .filter(el => el.getClientRects().length).map(el => [el.className, el.ariaLabel || el.title || el.innerText, el.disabled])).catch(() => [])
      await driver.capture(`${phase}-error`).catch(() => {})
    }
    throw error
  } finally {
    if (driver) {
      await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 150) }).catch(() => {})
      await driver.finish().catch(error => { trace.finishError = String(error) })
      await wait(() => child.exitCode !== null, 'isolated Electron quit', 15000).catch(() => {})
    }
    if (child.pid && child.exitCode === null) child.kill()
    trace.exitCode = child.exitCode
    fs.writeFileSync(path.join(output, `${phase}.log`), log)
  }
  assert.equal(child.exitCode, 0)
  assert.deepEqual(trace.consoleErrors, [])
  const observed = trace.network.filter(row => row.kind === 'unexpected-main-network').length
  trace.loopbackRequests = trace.network.filter(row => row.kind === 'verified-loopback').length
  assert.equal(observed, trace.loopbackRequests, 'Unverified Main network event')
  assert.equal(trace.network.length, 2 * observed, 'Unexpected network activity')
  assert.equal(observed > 0, phase === 'create', 'Expected local runtime traffic only when delegating')
  trace.network = { verifiedLoopback: observed, unexpected: 0 }
  assert.equal(build(), report.build, 'out changed during verification')
}
async function guardLoopback(driver) {
    await driver.main(() => {
      const audit = globalThis.__mediaInAppAudit
      const require = process.getBuiltinModule('module').createRequire(audit.electron.app.getAppPath() + '/package.json')
      const { Agent, setGlobalDispatcher } = require('undici'), local = new Agent()
      const loopback = origin => {
        const url = new URL(String(origin))
        return url.protocol === 'http:' && url.hostname === '127.0.0.1' && Number(url.port) > 0
      }
      // The shared driver marks every undici request as unexpected. Independently
      // classify each event by origin, without recording any URL paths or headers.
      process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
        audit.network.push({ kind: loopback(request.origin) ? 'verified-loopback' : 'external-origin' })
      })
      setGlobalDispatcher({ dispatch(options, handlers) {
        if (loopback(options.origin)) return local.dispatch(options, handlers)
        audit.network.push({ kind: 'blocked-node-http' }); throw Error('Non-loopback request denied')
      } })
    })
}
module.exports = { guardLoopback, root, build, fileHash, runtime, launch }
