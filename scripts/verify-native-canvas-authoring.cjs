'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')

const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(applicationRoot, 'package.json'))
const bundleArg = process.argv[2]
const phases = bundleArg ? ['baseline', 'restart', 'mcp-author', 'mcp-restart'] : ['baseline', 'restart']
const folder = (base) => {
  const parent = path.join(root, base, 'native-canvas-authoring')
  fs.mkdirSync(parent, { recursive: true })
  return fs.mkdtempSync(path.join(parent, 'audit-'))
}
const temp = folder('tmp')
const output = folder('output')
let mainEntry = path.join(applicationRoot, 'out/main/index.js')
if (bundleArg) {
  const source = fs.realpathSync(bundleArg)
  const relative = path.relative(fs.realpathSync(path.join(root, 'tmp')), source)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Use an isolated electron-vite build under tmp/')
  const bundle = path.join(temp, 'instrumented-build')
  for (const name of ['main', 'preload', 'renderer']) fs.cpSync(path.join(source, name), path.join(bundle, name), { recursive: true })
  fs.writeFileSync(path.join(bundle, 'package.json'), JSON.stringify({ type: 'module' }))
  fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(bundle, 'node_modules'), 'junction')
  mainEntry = path.join(bundle, 'main/index.js')
  let main = fs.readFileSync(mainEntry, 'utf8')
  for (const [signature, counter] of [
    ['async start(rawIdentity, authorizeTransfer) {', 'application'],
    ['async startCanvas(command) {', 'runtimeHost'],
  ]) {
    if (main.split(signature).length !== 2) throw Error('Missing or ambiguous Canvas Main audit probe: ' + counter)
    main = main.replace(signature, signature + '\n globalThis.__canvasAudit.blockMedia(' + JSON.stringify(counter) + ');')
  }
  // Fault only the armed isolated node, after real adoption returned and before its confirmation is validated.
  const adoptionReceipt = /(adoption = await this\.dependencies\.generationHost\.adoptCanvasAsset\(\{[\s\S]*?\}\);)(\s*\} catch \([^)]+\) \{\s*throw unknownBindingOutcome\()/g
  if ([...main.matchAll(adoptionReceipt)].length !== 1) throw Error('Missing or ambiguous Canvas adoption receipt probe')
  main = main.replace(adoptionReceipt, '$1\n globalThis.__canvasAudit.afterAdoption(command, adoption);$2')
  // Observe the real Main compiler on a specific, armed read-only request.
  const capability = /(this\.dependencies\.resolveCatalogCapability\((node(?:\$\d+)?)\))(?=\]\);)/g
  if ([...main.matchAll(capability)].length !== 1) throw Error('Missing or ambiguous Canvas preflight capability probe')
  main = main.replace(capability, 'globalThis.__canvasAudit.compileCapability(workflow, $2) ?? $1')
  const preflight = 'return publicResult(await this.dependencies.preflight.preflight(rawIdentity));'
  if (main.split(preflight).length !== 2) throw Error('Missing or ambiguous Canvas preflight snapshot probe')
  main = main.replace(preflight, `const auditPreflight = await this.dependencies.preflight.preflight(rawIdentity);
    globalThis.__canvasAudit.capturePreflight(rawIdentity, auditPreflight);
    return publicResult(auditPreflight);`)
  fs.writeFileSync(mainEntry, main)
}
for (const name of ['profile', 'mcp-profile']) fs.mkdirSync(path.join(temp, name))
console.log(output)
for (const phase of phases) {
  const profile = path.join(temp, phase.startsWith('mcp-') ? 'mcp-profile' : 'profile')
  const file = path.join(temp, `${phase}.json`)
  fs.writeFileSync(file, JSON.stringify({ root, applicationRoot, profile, output, phase, mainEntry, mainInstrumented: Boolean(bundleArg) }))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  delete env.HOODMAGIC_CREATIVE_FIXTURE_URL
  delete env.HOODMAGIC_OPENCODE_EXE
  const processLog = fs.openSync(path.join(temp, `${phase}-process.log`), 'w')
  const result = spawnSync(appRequire('electron'), [path.join(applicationRoot, 'src/test-support/nativeCanvasAuthoringAudit.cjs'), file, `--user-data-dir=${profile}`], {
    cwd: applicationRoot, env, windowsHide: true, timeout: 180000, stdio: ['ignore', processLog, processLog],
  })
  fs.closeSync(processLog)
  if (result.status !== 0) throw Error(`${phase} failed: ${result.error ?? result.status}; see ${output}`)
}
