'use strict'
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
async function main() {
  const parent = path.join(root, 'tmp/joint-canvas-recovery')
  fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, 'run-'))
  const output = path.join(root, 'output/ux-reliability/canvas-main-app-' + path.basename(temporary))
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(profile); fs.mkdirSync(output, { recursive: true })
  console.log('JOINT_CANVAS_EVIDENCE ' + output)
  let previous
  for (const phase of ['A', 'B', 'C']) {
    const configPath = path.join(temporary, phase + '.json')
    fs.writeFileSync(configPath, JSON.stringify({ projectRoot: root, applicationRoot, temporary, output, profile, phase, previous }))
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    const log = fs.openSync(path.join(output, phase + '-process.log'), 'wx')
    const child = cp.spawn(req('electron'), [path.join(applicationRoot, 'src/test-support/canvasRecoveryApplicationAudit.cjs'), configPath, '--user-data-dir=' + profile], { cwd: applicationRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', b => { fs.writeSync(log, b); process.stdout.write(b) }); child.stderr.on('data', b => fs.writeSync(log, b))
    const timer = setTimeout(() => child.kill(), 270000)
    const code = await new Promise((resolve, reject) => { child.once('close', resolve); child.once('error', reject) })
    clearTimeout(timer); fs.closeSync(log)
    const reportPath = path.join(output, phase + '-result.json')
    const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : undefined
    if (code || !report?.ok) throw Error('Canvas Main/App phase ' + phase + ' failed: ' + (report?.error || code))
    previous = report.result
  }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ ok: true, phases: 3, actualMain: true, independentElectronRestarts: 2, result: previous }, null, 2))
  console.log('JOINT_CANVAS_MAIN_APP_PASSED ' + output)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
