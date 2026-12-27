'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const {
  REQUIRED_PROJECT_ROOT,
  WINDOWS_EXECUTABLE,
  WINDOWS_UNPACKED_ROOT,
  isPathContained,
  pathsEqual,
} = require('./lib/project-path-policy.cjs')
const {
  PROTECTED_WORKSPACE_PATHS,
  WORKSPACE_CLEANUP_RELATIVE_TARGETS,
  assertSafeCleanupTarget,
} = require('./clean-workspace.cjs')

// Borrow only the script and path policy. The production CLI remains pinned to
// its own repository, including for tests that exercise real removal.
const fixture = (t) => {
  const tmp = path.join(REQUIRED_PROJECT_ROOT, 'tmp')
  fs.mkdirSync(tmp, { recursive: true })
  assert(pathsEqual(tmp, fs.realpathSync.native(tmp)))
  const root = fs.mkdtempSync(path.join(tmp, 'cleanup-test-'))
  const links = []
  t.after(() => {
    for (const link of links) fs.unlinkSync(link)
    fs.rmSync(root, { recursive: true, force: true })
  })
  const at = (name) => path.join(root, name)
  const write = (name) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true })
    fs.writeFileSync(at(name), 'fixture')
  }
  const link = (name, destination) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true })
    fs.symlinkSync(at(destination), at(name), 'junction')
    links.push(at(name))
  }
  fs.mkdirSync(at('scripts/lib'), { recursive: true })
  for (const script of ['clean-workspace.cjs', 'lib/project-path-policy.cjs']) {
    fs.copyFileSync(path.join(__dirname, script), at('scripts/' + script))
  }
  const cli = at('scripts/clean-workspace.cjs')
  const cleanup = require(cli)
  return {
    at, root, write, link, cleanup,
    run: (dryRun = false) => cleanup.cleanWorkspace({ projectRoot: root, dryRun, log: () => {} }),
    invoke: (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' }),
  }
}

test('workspace cleanup targets stay inside the HoodMagic project root', (t) => {
  const { root, cleanup } = fixture(t)
  const targets = cleanup.resolveWorkspaceCleanupTargets()

  assert.equal(targets.length, WORKSPACE_CLEANUP_RELATIVE_TARGETS.length)
  for (const target of targets) {
    assert.equal(isPathContained(target, root), true)
    assert.equal(pathsEqual(target, root), false)
    for (const protectedPath of cleanup.PROTECTED_WORKSPACE_PATHS) {
      assert.equal(isPathContained(target, protectedPath), false)
      assert.equal(isPathContained(protectedPath, target), false)
    }
  }
})

test('workspace cleanup removes only previewed build files and recognizable test fixtures', (t) => {
  const { at, write, run } = fixture(t)
  const generated = [
    ['apps/video-tool/out', 'main/index.js'], ['.vite', 'deps/cache.json'],
    ['apps/video-tool/tsconfig.tsbuildinfo'], ['apps/video-tool/release/builder-debug.yml'],
    ['tmp/c1-file-edits-Ab32gt', 'edit-projects/index.json'],
    ['tmp/project-canvas/launch-A2dRh5', 'host/profile/log'],
    ['tmp/renderer-tests/library-audit-Aav5Q3', 'configuration.json'],
    ['tmp/project-canvas/legacy-Xy12Za', 'generation.sqlite'],
    ['tmp/expanded-official-voices-Vc33Rr', 'synthetic-source.wav'],
    ['tmp/expanded-official-voices-Xr89Bc', 'voice-resources.json'],
    ['tmp/speech-contract-Xy23Bc', 'private-results/audio-result-receipts.sqlite'],
    ['tmp/e1-plugins-Ps30Rt', 'sample.hoodtemplate'],
    ['tmp/image-batch-evidence-Im67Aa', 'artifacts/sample.png'],
  ]
  for (const [target, child = ''] of generated) write(path.join(target, child))
  write('tmp/renderer-tests/library-audit-Aav5Q3/profile/log')
  write('tmp/project-canvas/legacy-Xy12Za/image-a-0.png')
  write('tmp/image-batch-evidence-Im67Aa/data.json')
  const retained = [
    'output/project-canvas/launch-A2dRh5/result.json', 'apps/video-tool/output/report.json',
    'apps/tmp/old-project/notes', 'apps/video-tool/tmp/asset', 'tmp/.hidden/project',
    'tmp/package-resources/creative-runtime/offline.zip', 'tmp/creative-runtime/archive.zip',
    'tmp/c1-file-edits-Ab32gt-old/edit-projects/index.json', 'tmp/c1-file-edits-Ab23gt/readme',
    'tmp/unknown-Ab32gt/edit-projects/index.json', 'tmp/project-canvas/my-idea/host/profile',
    'tmp/project-canvas/legacy-Aa23Bc/generation.sqlite',
    'tmp/image-batch-evidence-Ab34Ca/artifacts/photo.png',
    'tmp/e1-plugins-Ab34Ca/staging/notes.txt',
    'tmp/expanded-official-voices-Xy23Bc/source.wav',
    'tmp/renderer-tests/personal-notes/notes', 'tmp/renderer-tests/logs-abcdef/configuration.json',
    'node_modules/dep/index.js', 'apps/video-tool/node_modules/dep/index.js',
    'apps/video-tool/release/win-unpacked/HoodMagic.exe', 'apps/video-tool/release/builder-effective-config.yml/project',
  ]
  retained.forEach(write)
  const preview = run(true)
  assert.deepEqual(preview.sort(), generated.map(([target]) => path.normalize(target)).sort())
  for (const target of preview) assert(fs.existsSync(at(target)))
  assert.deepEqual(run().sort(), preview)
  for (const target of preview) assert(!fs.existsSync(at(target)))
  for (const file of retained) assert(fs.existsSync(at(file)), file)
  assert.deepEqual(run(), [])
})

test('isolated Agent fixtures require the exact suite, random directory and database', (t) => {
  const { write, run, at } = fixture(t)
  const fixtures = [
    ['native-goal-contracts/profiles/profile-Ab34Cd', 'generation.sqlite'],
    ['autonomy-r2-validation/goal-repair/profile-90CdeF', 'generation.sqlite'],
    ['delegation-state/test-234abC', 'test.sqlite'],
    ['creative-runtime/builtin-skills/profile-abcDef', 'creative.sqlite'],
    ['creative-runtime/production/profile-123abc', 'generation.sqlite'],
  ]
  for (const [dir, db] of fixtures) write(path.join('tmp', dir, db))
  const retained = [
    'tmp/creative-runtime/production/profile-abc123/creative.sqlite',
    'tmp/native-goal-contracts/unknown/profile-Ab34Cd/generation.sqlite',
    'tmp/delegation-state/personal/test.sqlite',
    'tmp/delegation-state/test-123abc/test.sqlite',
    'tmp/delegation-state/test-123abc/nested/credentials.json',
    'tmp/creative-runtime/production/profile-Abc123/generation.sqlite',
    'tmp/creative-runtime/production/profile-Abc123/data.v2.backup.json',
  ]
  retained.forEach(write)
  const expected = fixtures.map(([dir]) => path.join('tmp', dir)).sort()
  assert.deepEqual(run(true).sort(), expected)
  assert.deepEqual(run().sort(), expected)
  for (const file of retained) assert(fs.existsSync(at(file)), file)
})

test('tests-only cleanup removes read-only fixture backups and keeps the development build', (t) => {
  const { at, write, invoke } = fixture(t)
  const files = [
    'tmp/creative-harness/archive/case-T63j7w/profile/legacy-backups/generation-v2/storage.sqlite',
    'tmp/director-menu-vq3Nj6/app/profile/log',
    'tmp/project-canvas/shots-rZrv21/shots.hoodcreative',
  ]
  files.forEach(write)
  write('apps/video-tool/out/main.js')
  write('tmp/creative-harness/archive/case-Y7avL1/notes')
  if (process.platform === 'win32') {
    fs.chmodSync(at(files[0]), 0o444)
    fs.chmodSync(path.dirname(at(files[0])), 0o555)
  }
  const preview = invoke('--tests-only', '--dry-run')
  assert.equal(preview.status, 0, preview.stderr)
  assert.match(preview.stdout, /Selected 3 generated/)
  for (const file of files) assert(fs.existsSync(at(file)))
  const result = invoke('--tests-only')
  assert.equal(result.status, 0, result.stderr)
  for (const file of files) assert(!fs.existsSync(at(file)))
  assert(fs.existsSync(at('apps/video-tool/out/main.js')))
  assert(fs.existsSync(at('tmp/creative-harness/archive/case-Y7avL1/notes')))
})

test('workspace cleanup skips nested projects, Git worktrees, dependencies and reports', (t) => {
  const { at, write, run } = fixture(t)
  const retained = [
    'apps/video-tool/out/sub/.git/config', 'coverage/.git', '.vite/.hidden/notes',
    'tmp/project-canvas/launch-A2dRh5/host/node_modules/dependency',
    'tmp/project-canvas/launch-V2dRh5/host/result.json', 'tmp/renderer-tests/.git/config',
    'tmp/renderer-tests/audit-123abc/configuration.json', 'tmp/renderer-tests/audit-123abc/profile/cache',
    'apps/video-tool/coverage/output/image.png',
  ]
  retained.forEach(write)
  assert.deepEqual(run(), [])
  for (const file of retained) assert(fs.existsSync(at(file)), file)
})

test('workspace cleanup skips linked parents, targets and descendants', (t) => {
  const { at, write, link, run } = fixture(t)
  const retained = ['external/video-tool/out/main.js', 'external/launch-A2dRh5/host/cache', 'coverage/notes']
  retained.forEach(write)
  link('apps', 'external')
  link('.vite', 'external')
  link('coverage/deep/junction', 'external')
  link('tmp/project-canvas', 'external')
  assert.deepEqual(run(true), [])
  assert.deepEqual(run(), [])
  for (const file of retained) assert(fs.existsSync(at(file)), file)
})

test('workspace cleanup rejects an unknown CLI argument before deleting files', (t) => {
  const { invoke, write, at } = fixture(t)
  write('coverage/index.html')
  const result = invoke('--invalid')

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Usage:/u)
  assert.doesNotMatch(result.stdout, /Removed/u)
  assert(fs.existsSync(at('coverage/index.html')))
})

test('workspace cleanup never allows whole evidence or temporary roots', () => {
  for (const name of ['tmp', 'apps/tmp', 'apps/video-tool/tmp', 'output', 'apps/video-tool/output', 'tmp/project-canvas', 'tmp/renderer-tests']) {
    assert.throws(() => assertSafeCleanupTarget(path.join(REQUIRED_PROJECT_ROOT, name)), /not allowlisted/u)
  }
})

test('workspace cleanup accepts a package-manager argument separator for a safe preview', (t) => {
  const { invoke, write, at } = fixture(t)
  write('coverage/index.html')
  const result = invoke('--', '--dry-run')

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Workspace cleanup preview/u)
  assert.match(result.stdout, /Would remove coverage/u)
  assert.doesNotMatch(result.stdout, /^Removed /mu)
  assert(fs.existsSync(at('coverage/index.html')))
})

test('workspace cleanup rejects the project root and protected directories', () => {
  assert.throws(() => assertSafeCleanupTarget(REQUIRED_PROJECT_ROOT), /project root/u)

  for (const protectedPath of PROTECTED_WORKSPACE_PATHS) {
    assert.throws(() => assertSafeCleanupTarget(protectedPath), /protected|overlaps/u)
  }

  assert.throws(
    () => assertSafeCleanupTarget(path.join(REQUIRED_PROJECT_ROOT, 'apps', 'video-tool', 'node_modules')),
    /protected/u,
  )
})

test('workspace cleanup rejects the package and every ancestor that could remove it', () => {
  assert.throws(() => assertSafeCleanupTarget(WINDOWS_UNPACKED_ROOT), /overlaps/u)
  assert.throws(() => assertSafeCleanupTarget(WINDOWS_EXECUTABLE), /overlaps/u)
  assert.throws(
    () => assertSafeCleanupTarget(path.join(REQUIRED_PROJECT_ROOT, 'apps', 'video-tool', 'release')),
    /overlaps/u,
  )
})

test('workspace cleanup rejects arbitrary project files outside the allowlist', () => {
  assert.throws(
    () => assertSafeCleanupTarget(path.join(REQUIRED_PROJECT_ROOT, 'apps', 'video-tool', 'src')),
    /not allowlisted/u,
  )
  assert.throws(() => assertSafeCleanupTarget(path.join(REQUIRED_PROJECT_ROOT, 'README.md')), /not allowlisted/u)
})
