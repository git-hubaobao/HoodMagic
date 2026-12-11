#!/usr/bin/env node
'use strict'
// Reproducible production-bundle acceptance with A removed before fresh B, then
// an independent Electron restart of B. Never reads the real user's profile.
const fs = require('node:fs/promises')
const syncFs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const { createRequire, isBuiltin } = require('node:module')
const { pathToFileURL } = require('node:url')
const projectRoot = path.resolve(__dirname, '..'), applicationRoot = path.join(projectRoot, 'apps', 'video-tool')
const appRequire = createRequire(path.join(applicationRoot, 'package.json'))
const hash = file => crypto.createHash('sha256').update(syncFs.readFileSync(file)).digest('hex')
const main = async () => {
  const tempParent = path.join(applicationRoot, 'tmp', 'application-audits'), outputParent = path.join(projectRoot, 'output', 'application-audits')
  await fs.mkdir(tempParent, { recursive: true }); await fs.mkdir(outputParent, { recursive: true })
  const temporary = await fs.mkdtemp(path.join(tempParent, 'application-')), output = await fs.mkdtemp(path.join(outputParent, 'application-'))
  console.log(`APPLICATION_EVIDENCE ${path.relative(projectRoot, output)}`)
  const evidence = { startedAt: new Date().toISOString(), temporary: path.relative(projectRoot, temporary), output: path.relative(projectRoot, output), entrySha256: hash(path.join(applicationRoot, 'out/main/index.js')), head: cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: projectRoot, encoding: 'utf8' }).trim(), phases: [] }
  await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' })
  try {
    const { build } = await import(pathToFileURL(appRequire.resolve('vite')).href)
    const fixtureDirectory = path.join(temporary, 'fixture-module'); await fs.mkdir(fixtureDirectory)
    await fs.writeFile(path.join(fixtureDirectory, 'package.json'), '{"type":"module"}', { flag: 'wx' })
    await build({ configFile: false, root: applicationRoot, publicDir: false, logLevel: 'error', build: { target: 'node24', minify: false, outDir: fixtureDirectory, emptyOutDir: false, lib: { entry: path.join(applicationRoot, 'src/test-support/workbenchApplicationFixture.ts'), formats: ['es'], fileName: () => 'fixture.mjs' }, rollupOptions: { external: id => isBuiltin(id) || ['sharp', 'music-metadata', 'yauzl', 'yazl'].includes(id) } } })
    const { createWorkbenchApplicationFixture } = await import(pathToFileURL(path.join(fixtureDirectory, 'fixture.mjs')).href)
    const fixtureRoot = path.join(temporary, 'original-fixture'), expected = await createWorkbenchApplicationFixture(fixtureRoot)
    await fs.copyFile(path.join(fixtureRoot, 'expected.json'), path.join(output, 'fixture-manifest.json'))
    let previousA, previousB
    for (const phase of ['A', 'B', 'C']) {
      const profile = path.join(temporary, phase === 'A' ? 'profile-A' : 'profile-B'); await fs.mkdir(profile, { recursive: true })
      const config = { projectRoot, applicationRoot, temporary, output, profile, phase, expected, previousA, previousB }
      const configPath = path.join(temporary, `${phase}-config.json`)
      await fs.writeFile(configPath, JSON.stringify(config), { flag: 'wx' })
      const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
      const entry = path.join(applicationRoot, 'src/test-support/workbenchApplicationAudit.cjs')
      const startedAt = new Date().toISOString()
      const child = cp.spawn(appRequire('electron'), [entry, configPath, `--user-data-dir=${profile}`], { cwd: applicationRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const logPath = path.join(output, `${phase}-process.log`), fd = syncFs.openSync(logPath, 'wx')
      let tail = '', expired = false
      const append = bytes => { syncFs.writeSync(fd, bytes); tail = (tail + bytes.toString('utf8')).slice(-12000) }
      child.stdout.on('data', append); child.stderr.on('data', append)
      const timer = setTimeout(() => { expired = true; child.kill() }, 270000)
      let exitCode
      try { exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) }) }
      finally { clearTimeout(timer); syncFs.fsyncSync(fd); syncFs.closeSync(fd) }
      const resultPath = path.join(output, `${phase}-result.json`)
      const report = syncFs.existsSync(resultPath) ? JSON.parse(await fs.readFile(resultPath, 'utf8')) : undefined
      evidence.phases.push({ phase, startedAt, finishedAt: new Date().toISOString(), exitCode, expired, report: path.relative(projectRoot, resultPath) })
      console.log(tail)
      if (expired || exitCode !== 0 || !report?.ok) throw new Error(`Application phase ${phase} failed. ${report?.error || 'No completed report'}\n${tail}`)
      if (report.actualUserData !== profile) throw new Error('The production application did not use its own isolated profile')
      if (phase === 'A') {
        previousA = report.result
        // Both the original source package and every original Main A data file
        // become unavailable. Only its exported artifacts are given to B.
        await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
        await fs.rm(fixtureRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
        evidence.sourceAUnavailableAt = new Date().toISOString()
      } else if (phase === 'B') previousB = report.result
    }
    evidence.ok = true; evidence.finishedAt = new Date().toISOString()
    await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' })
    console.log(`APPLICATION_ACCEPTANCE_PASSED ${path.relative(projectRoot, output)}`)
  } catch (error) {
    evidence.ok = false; evidence.error = String(error?.stack || error); evidence.finishedAt = new Date().toISOString()
    await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' })
    throw error
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
