'use strict'
// Like verify-project-canvas: seed only the local file registration. All documents,
// graph changes and checkpoints go through the production renderer bridge.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { connect, wait } = require('../media-in-app-editing/electron-driver.cjs')
const { inspectorPort } = require('./inspector-port.cjs')

const root = path.resolve(__dirname, '../..')
const applicationRoot = path.join(root, 'apps/video-tool')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const fileHash = file => hash(fs.readFileSync(file))

function register(directory, file, createTitle) {
  const h = hash(process.platform === 'win32' ? file.toLowerCase() : file)
  const key = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
  const domain = path.join(directory, 'host/project-domains', key)
  fs.mkdirSync(domain, { recursive: true })
  const instance = { file, operationId: randomUUID(), ...(createTitle ? { createTitle } : {}) }
  fs.writeFileSync(path.join(domain, 'instance.json'), JSON.stringify(instance), { flag: 'wx' })
  return { profile: path.join(domain, 'profile'), args: [`--hoodmagic-project=${key}`] }
}

async function launch({ run, output, report }, phase, project, verify, options={}) {
  report.stage = `${phase}: launch`
  const trace = report[phase] = { actions: [], inputs: [], captures: [] }
  const directory = path.join(run, phase)
  const preferenceRestart=options.restartPreferences===true
  const restart=options.restart===true || preferenceRestart
  if (!restart) fs.mkdirSync(directory)
  const { profile, args } = project ? register(directory, project.file, project.createTitle)
    : { profile: path.join(directory, 'profile'), args: [] }
  if (restart) {
    assert.equal(project,null)
    if (preferenceRestart) assert.ok(fs.existsSync(profile) && fs.readdirSync(profile).length > 0)
    if (options.restart===true) assert.ok(fs.existsSync(path.join(profile,'legacy-migration','receipts.sqlite')))
  } else {
    fs.mkdirSync(profile)
    assert.deepEqual(fs.readdirSync(profile), [])
  }
  const env = { TEMP: directory, TMP: directory, USERPROFILE: path.join(directory, 'home'),
    APPDATA: path.join(directory, 'home/AppData/Roaming'), LOCALAPPDATA: path.join(directory, 'home/AppData/Local') }
  if (options.providerRoutes) {
    assert.ok(Array.isArray(options.providerRoutes))
    const fixture = path.join(directory, 'offline-provider.json')
    fs.writeFileSync(fixture, JSON.stringify({ routes: options.providerRoutes,
      logPath: path.join(output, phase + '-requests.ndjson') }), { flag: 'wx' })
    env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE = fixture
    args.push('--provider-chain-test')
  }
  for (const folder of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(folder, { recursive: true })
  for (const name of ['SystemRoot','WINDIR','PATH','COMSPEC','PATHEXT','SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramData']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  const packaged = options.packaged === true
  const exe = packaged ? path.join(applicationRoot,'release/win-unpacked/HoodMagic.exe') : createRequire(path.join(applicationRoot, 'package.json'))('electron')
  const port = await inspectorPort()
  const child = spawn(exe, [...(packaged ? [] : [applicationRoot]), `--user-data-dir=${profile}`, ...args, `--inspect=127.0.0.1:${port}`, '--use-angle=d3d11-warp'],
    { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let driver, log = '', interrupted=false
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { log += bytes })
  try {
    await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject))
    driver = await connect({ applicationRoot, packaged, profile, port, output, bootstrapSettleMs: 1200, retainInspectorPromises: true }, child, trace)
    assert.equal(await driver.evaluate(() => window.videoTool.projectFileWindow), Boolean(project))
    await verify(driver)
    if (options.interruptAfterVerify===true) {
      assert.equal(project,null)
      assert.ok(!restart)
      await driver.finish()
      driver=undefined
      const exit=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})))
      assert.ok(child.kill('SIGKILL'))
      trace.interruption=await exit
      assert.ok(trace.interruption.signal || trace.interruption.code!==0)
      interrupted=true
    }
  } finally {
    if (driver) {
      await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 200) }).catch(() => {})
      await driver.finish().catch(error => { trace.finishError = String(error) })
      await wait(() => child.exitCode !== null, 'toolbox Electron exit', 12000).catch(() => {})
    }
    if (child.pid && child.exitCode === null && !interrupted) child.kill()
    fs.writeFileSync(path.join(output, `${phase}${restart?'-restart':''}-process.log`), log)
  }
  if(!interrupted)assert.equal(child.exitCode, 0, `${phase}: Electron must exit normally`)
  assert.deepEqual(trace.network, [], `${phase}: unexpected network activity`)
  assert.deepEqual(trace.consoleErrors, [], `${phase}: renderer errors`)
}

module.exports = { root, applicationRoot, fileHash, launch }
