'use strict'
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { connect, wait } = require('../media-in-app-editing/electron-driver.cjs')
const { inspectorPort } = require('./inspector-port.cjs')
const root = path.resolve(__dirname, '../..'), applicationRoot = path.join(root, 'apps/video-tool')
const requireApp = require('node:module').createRequire(path.join(applicationRoot, 'package.json'))
const hash = value => createHash('sha256').update(value).digest('hex')
const fileHash = file => hash(fs.readFileSync(file))
const build = () => {
  const main = fs.readFileSync(path.join(applicationRoot, 'out/main/index.js'))
  for (const marker of ['--provider-chain-test', 'HOODMAGIC_PROVIDER_CHAIN_FIXTURE', 'canvasPlan', 'canvas_plan_history']) {
    assert(main.includes(marker), `Current out is missing ${marker}; no build attempted`)
  }
  return hash(main)
}

// Match the node's prompt, not transport arrival order: the native queue may run concurrently.
async function scenarios() {
  const sharp = requireApp('sharp')
  return Promise.all(['golden sun', 'synthetic exception', 'blue moon'].map(async (prompt, i) => {
    const route = { host: 'media-in-app-fixture.invalid', path: '/v1/images/generations', method: 'POST', model: 'gpt-image-2', bodyMatch: { prompt } }
    const id = `plan-target-${i + 1}`
    if (i === 1) return { id, prompt, route: { ...route, status: 400, json: { error: { type: 'invalid_request_error', message: 'Synthetic second target rejection' } } } }
    const bytes = await sharp({ create: { width: 2048, height: 1152, channels: 3, background: i ? '#285eb4' : '#fdbc19' } }).png().toBuffer()
    return { id, prompt, sha256: hash(bytes), route: { ...route, json: { data: [{ b64_json: bytes.toString('base64') }] } } }
  }))
}

async function launch(ctx, phase, file, routes, verify) {
  const { run, output, report } = ctx
  assert.equal(build(), report.build, 'Main build changed')
  const trace = report[phase] = { actions: [], inputs: [], captures: [] }
  const dir = path.join(run, phase), home = path.join(dir, 'home')
  const h = hash(process.platform === 'win32' ? file.toLowerCase() : file)
  const key = `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`
  const domain = path.join(dir, 'host/project-domains', key), profile = path.join(domain, 'profile')
  fs.mkdirSync(dir); fs.mkdirSync(profile, { recursive: true }); fs.mkdirSync(home)
  fs.writeFileSync(path.join(domain, 'instance.json'), JSON.stringify({ file, operationId: randomUUID(),
    ...(phase === 'source' ? { createTitle: 'Offline plan' } : {}) }), { flag: 'wx' })
  const fixture = path.join(dir, 'fixture.json'), logPath = path.join(output, `${phase}-requests.jsonl`)
  fs.writeFileSync(fixture, JSON.stringify({ routes, logPath, captureNativeRequests: true, localObjectStorage: ctx.video === true }), { flag: 'wx' })
  const requests = () => fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []
  const env = { TEMP: dir, TMP: dir, USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }
  if (ctx.agentFixture) Object.assign(env,{HOODMAGIC_CREATIVE_FIXTURE_URL:ctx.agentFixture.origin,
    HTTP_PROXY:'http://127.0.0.1:1', HTTPS_PROXY:'http://127.0.0.1:1', NO_PROXY:'127.0.0.1,localhost'})
  for (const name of ['SystemRoot','WINDIR','PATH','COMSPEC','PATHEXT','SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramData']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  const port = await inspectorPort()
  const child = spawn(requireApp('electron'), [applicationRoot, `--user-data-dir=${profile}`, `--hoodmagic-project=${key}`, '--provider-chain-test',
    `--inspect=127.0.0.1:${port}`, '--use-angle=d3d11-warp', '--disable-background-networking', '--disable-component-update',
    '--proxy-server=http://127.0.0.1:1', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
  { cwd: root, env, windowsHide: true, stdio: ['ignore','pipe','pipe'] })
  let driver, log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { log += bytes })
  try {
    await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject))
    driver = await connect({ applicationRoot, profile, port, output, bootstrapSettleMs: 1200, retainInspectorPromises: true }, child, trace)
    if(ctx.agentFixture) await require('./worker-electron.cjs').guardLoopback(driver)
    assert.equal(trace.runtime.isPackaged, false)
    assert(await driver.main(file => process.argv.includes('--provider-chain-test') && process.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE === file, fixture))
    await wait(() => driver.evaluate(() => window.videoTool?.projectFileWindow && !!document.querySelector('.creative-intent-tools')), 'isolated file window')
    await verify(driver, trace, requests)
  } catch (error) {
    if (driver) {
      trace.ui = await driver.evaluate(() => document.body.innerText.slice(-3200)).catch(() => '')
      await driver.capture(`${phase}-failure`).catch(() => {})
    }
    throw error
  } finally {
    if (driver) {
      await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 200) }).catch(() => {})
      await driver.finish().catch(error => { trace.finishError = String(error) })
      await wait(() => child.exitCode !== null, 'normal app exit', 12000).catch(() => {})
    }
    if (child.pid && child.exitCode === null) child.kill()
    fs.writeFileSync(path.join(output, `${phase}-process.log`), log)
    trace.calls = requests().map(({ method, path, matched, nativeBody }) => ({ method, path, matched, prompt: nativeBody?.prompt }))
  }
  assert.equal(child.exitCode, 0); assert.equal(trace.finishError, undefined)
  assert.deepEqual(trace.consoleErrors, [])
  if(ctx.agentFixture){
    const loops=trace.network.filter(x=>x.kind==='verified-loopback').length
    assert(loops>0);assert.equal(trace.network.filter(x=>x.kind==='unexpected-main-network').length,loops)
    assert.equal(trace.network.length,loops*2)
  }else assert.deepEqual(trace.network, [])
  if (ctx.video && !report.undo) {
    const calls = requests()
    assert(calls.every(r => r.matched))
    assert.equal(calls.filter(r => r.method === 'PUT').length, report.storyboard ? 4 : 3)
    for (const route of routes) {
      const hits = calls.filter(r => r.host === route.host && r.path === route.path && r.method === route.method &&
        (!route.requestIndex || route.requestIndex === r.requestIndex))
      // Polling a task is not dispatching another job. Downloads and POSTs must be unique.
      if (route.method === 'GET' && route.json) assert(hits.length >= 1, route.path)
      else assert.equal(hits.length, 1, `${route.method} ${route.path} #${route.requestIndex ?? 1}`)
    }
    assert.equal(calls.filter(r => r.method === 'POST').length, 3)
    return
  }
  assert.equal(trace.calls.length, routes.length)
  for (const route of routes) assert.equal(trace.calls.filter(r => r.matched && r.method === route.method && r.path === route.path && r.prompt === route.bodyMatch.prompt).length, 1)
}
module.exports = { launch, root, build, fileHash, scenarios }
