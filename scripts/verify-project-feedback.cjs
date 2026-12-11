'use strict'
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process')
const { createRequire, isBuiltin } = require('node:module'), { pathToFileURL } = require('node:url')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool'), req = createRequire(path.join(applicationRoot, 'package.json'))
async function main() {
  fs.mkdirSync(path.join(root, 'tmp/project-feedback'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/project-feedback/run-')), output = path.join(root, 'output/app-test-optimization/project-' + path.basename(temporary))
  fs.mkdirSync(output, { recursive: true }); console.log(output)
  const { build } = await import(pathToFileURL(req.resolve('vite')).href)
  const moduleDirectory = path.join(temporary, 'fixture-module'); fs.mkdirSync(moduleDirectory); fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(moduleDirectory, 'node_modules'), 'junction')
  await build({ configFile: false, root: applicationRoot, publicDir: false, logLevel: 'error', build: { target: 'node24', minify: false, outDir: moduleDirectory, emptyOutDir: false, lib: { entry: path.join(applicationRoot, 'src/test-support/projectFeedbackFixture.ts'), formats: ['es'], fileName: () => 'fixture.mjs' }, rollupOptions: { external: id => isBuiltin(id) || ['sharp', 'music-metadata', 'yauzl', 'yazl'].includes(id) } } })
  const { createProjectFeedbackFixture } = await import(pathToFileURL(path.join(moduleDirectory, 'fixture.mjs')).href)
  const originalRoot = path.join(temporary, 'originals'), fixture = await createProjectFeedbackFixture(originalRoot)
  const exportPath = path.join(output, 'exported-editable.zip')
  for (const phase of ['source', 'fresh', 'restart']) {
    const profile = path.join(temporary, phase === 'source' ? 'profile-source' : 'profile-fresh'); fs.mkdirSync(profile, { recursive: true })
    const configPath = path.join(temporary, phase + '.json'), packagePath = phase === 'source' ? fixture.packagePath : path.join(temporary, 'handoff.zip')
    fs.writeFileSync(configPath, JSON.stringify({ root, applicationRoot, profile, output, phase, packagePath, exportPath, fixture }))
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    const child = cp.spawn(req('electron'), [path.join(applicationRoot, 'src/test-support/projectFeedbackApplicationAudit.cjs'), configPath, '--user-data-dir=' + profile], { cwd: applicationRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const log = fs.openSync(path.join(output, phase + '-process.log'), 'w')
    child.stdout.on('data', bytes => { fs.writeSync(log, bytes); process.stdout.write(bytes) }); child.stderr.on('data', bytes => fs.writeSync(log, bytes))
    const status = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) }); fs.closeSync(log)
    if (status) throw Error('Project App phase failed: ' + phase + ' (' + output + ')')
    if (phase === 'source') { fs.copyFileSync(exportPath, path.join(temporary, 'handoff.zip')); fs.renameSync(originalRoot, originalRoot + '-offline'); fs.renameSync(profile, profile + '-offline') }
  }
  console.log('PROJECT_FEEDBACK_APPLICATION_PASSED ' + output)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
