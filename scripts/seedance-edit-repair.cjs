'use strict'
// Uses an existing production build; no build, package or user profile mutation.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const inside = (parent, target) => {
  const relative = path.relative(parent, target)
  return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)
}
function verifyEvidence(output) {
  if (!inside(path.join(root, 'output/seedance-edit-repair/production'), output)) throw Error('Evidence must stay inside this fixture output directory')
  const profile = path.join(root, 'tmp/seedance-edit-repair', path.basename(output), 'profile')
  const state = JSON.parse(fs.readFileSync(path.join(output, 'restart-state.json'), 'utf8'))
  const current = JSON.parse(fs.readFileSync(path.join(output, 'current-result.json'), 'utf8'))
  const restarted = JSON.parse(fs.readFileSync(path.join(output, 'restart-result.json'), 'utf8'))
  if (current.status !== 'Passed' || restarted.status !== 'Passed') throw Error('Both production phases must pass before durable verification')
  const pointer = JSON.parse(fs.readFileSync(path.join(profile, 'video-tool/generation-storage/generation-store.json'), 'utf8'))
  if (!inside(profile, pointer.databasePath)) throw Error('Fixture database must stay inside its isolated profile')
  const { DatabaseSync } = require('node:sqlite')
  const database = new DatabaseSync(pointer.databasePath, { readOnly: true })
  try {
    const runs = database.prepare('SELECT * FROM generation_runs').all()
    const artifacts = database.prepare('SELECT * FROM artifacts').all()
    if (runs.length !== 4 || artifacts.length !== 2) throw Error('Unexpected durable run/artifact counts')
    for (const receipt of current.receipts) {
      const run = runs.find(row => row.id === receipt.runId)
      if (!run || run.status !== receipt.runStatus) throw Error('Receipt does not match its durable run')
      const owner = JSON.parse(run.owner_json)
      const snapshot = JSON.parse(run.configuration_snapshot_json)
      if (owner.kind !== 'canvas' || owner.workspaceItemId !== state.request.workspaceItemId ||
          owner.workflowId !== state.request.workflowId || owner.nodeId !== receipt.nodeId ||
          JSON.stringify(snapshot.primarySource) !== JSON.stringify(state.request.source)) throw Error('Run lost its original Canvas/source owner')
      if (run.status === 'succeeded') {
        const input = JSON.parse(run.input_snapshot_json).references.find(reference => reference.mediaKind === 'video')
        const artifact = artifacts.find(row => row.run_id === run.id)
        const facts = artifact && JSON.parse(artifact.metadata_json).videoInputMediaFacts
        if (!artifact || artifact.workflow_id !== owner.workflowId || artifact.node_id !== owner.nodeId ||
            artifact.availability !== 'available' || artifact.content_identity === input.contentIdentity ||
            facts?.width !== 1280 || facts?.height !== 720 || facts?.durationSeconds !== 5) throw Error('Materialized video identity or real media facts mismatch')
      }
    }
    fs.writeFileSync(path.join(output, 'durable-result.json'), JSON.stringify({
      status: 'Passed', checks: ['four-canvas-owned-fixed-source-runs', 'two-local-video-artifacts-with-real-media-facts'],
      runs: runs.length, artifacts: artifacts.length,
    }, null, 2))
  } finally {
    database.close()
  }
}

async function run() {
  const evidence = process.argv.find(argument => argument.startsWith('--verify-evidence='))?.slice('--verify-evidence='.length)
  if (evidence) {
    const output = path.resolve(evidence)
    verifyEvidence(output)
    console.log(`SEEDANCE_EDIT_REPAIR_EVIDENCE_PASSED ${output}`)
    return
  }
  const override = process.argv.find(argument => argument.startsWith('--build-directory='))?.slice('--build-directory='.length)
  const buildDirectory = override ? path.resolve(override) : path.join(applicationRoot, 'out')
  if (override) {
    const relative = path.relative(path.join(root, 'tmp'), buildDirectory)
    if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) throw Error('Alternate builds must stay inside workspace tmp/')
  }
  const compiled = path.join(buildDirectory, 'main/index.js')
  if (!fs.existsSync(compiled) || !fs.readFileSync(compiled, 'utf8').includes('video_edit_source_facts_pending')) {
    throw Error('Build the current source first with pnpm --filter video-tool build. This fixture never builds or packages automatically.')
  }
  const parent = path.join(root, 'tmp/seedance-edit-repair')
  fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, 'run-'))
  const output = path.join(root, 'output/seedance-edit-repair/production', path.basename(temporary))
  fs.mkdirSync(output, { recursive: true })
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(profile)
  const ffmpeg = req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const encode = (name, color) => {
    const movie = path.join(temporary, name)
    const encoded = cp.spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=c=${color}:s=1280x720:r=24:d=5`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-n', movie],
    { windowsHide: true, timeout: 20000 })
    if (encoded.status !== 0) throw Error(encoded.stderr.toString())
    return fs.readFileSync(movie).toString('base64')
  }
  const video = encode('original.mp4', 'blue')
  // Materialization correctly rejects an output with the input's content hash.
  const outputVideo = encode('edited.mp4', 'red')
  const route = (method, suffix, json, extra = {}) => ({
    host: 'ark.cn-beijing.volces.com', method, path: `/api/v3/contents/generations/tasks${suffix}`, json, ...extra,
  })
  const fixturePath = path.join(temporary, 'transport.json')
  const requestLog = path.join(output, 'provider-requests.ndjson')
  fs.writeFileSync(fixturePath, JSON.stringify({
    localObjectStorage: true, captureNativeRequests: true, logPath: requestLog,
    routes: [
      route('POST', '', { id: 'fixture-edit-plain' }, { requestIndex: 1 }),
      route('POST', '', { error: { code: 'InvalidParameter', message: 'Synthetic explicit refusal' } }, { requestIndex: 2, status: 400 }),
      route('POST', '', { id: 'fixture-edit-annotated' }, { requestIndex: 3 }),
      route('POST', '', {}, { requestIndex: 4 }),
      ...['fixture-edit-plain', 'fixture-edit-annotated'].map(id => route('GET', `/${id}`, {
        id, status: 'succeeded', model: 'doubao-seedance-2-5-260628',
        content: { video_url: 'https://seedance-edit-fixture.invalid/result.mp4' },
      })),
      { host: 'seedance-edit-fixture.invalid', method: 'GET', path: '/result.mp4', base64: outputVideo, contentType: 'video/mp4' },
    ],
  }))
  const config = { root, applicationRoot, buildDirectory, profile, output, requestLog, video }
  for (const phase of ['current', 'restart']) {
    const configFile = path.join(temporary, `${phase}.json`)
    fs.writeFileSync(configFile, JSON.stringify({ ...config, phase }))
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    const child = cp.spawn(req('electron'), [
      path.join(applicationRoot, 'src/test-support/seedanceEditRepairApplicationAudit.cjs'),
      configFile, `--user-data-dir=${profile}`, '--provider-chain-test',
    ], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const log = fs.createWriteStream(path.join(output, `${phase}-process.log`))
    child.stdout.on('data', data => { log.write(data); process.stdout.write(data) })
    child.stderr.on('data', data => log.write(data))
    const timeout = setTimeout(() => child.kill(), 180000)
    const exit = await new Promise((accept, reject) => { child.once('error', reject); child.once('close', accept) })
    clearTimeout(timeout)
    await new Promise(accept => log.end(accept))
    if (exit !== 0) throw Error(`${phase} failed; evidence: ${output}`)
  }
  verifyEvidence(output)
  console.log(`SEEDANCE_EDIT_REPAIR_PASSED ${output}`)
}
run().catch(error => { console.error(error); process.exitCode = 1 })
