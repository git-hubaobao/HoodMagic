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
  cleanWorkspace,
  resolveWorkspaceCleanupTargets,
} = require('./clean-workspace.cjs')

test('workspace cleanup targets stay inside the HoodMagic project root', () => {
  const targets = resolveWorkspaceCleanupTargets()

  assert.equal(targets.length, WORKSPACE_CLEANUP_RELATIVE_TARGETS.length)
  for (const target of targets) {
    assert.equal(isPathContained(target, REQUIRED_PROJECT_ROOT), true)
    assert.equal(pathsEqual(target, REQUIRED_PROJECT_ROOT), false)
  }
})

test('workspace cleanup preview lists generated paths without removing anything', (t) => {
  const generatedPaths = new Set(resolveWorkspaceCleanupTargets())
  t.mock.method(fs, 'existsSync', candidate => generatedPaths.has(candidate))
  const removal = t.mock.method(fs, 'rmSync', () => assert.fail('Preview must not delete files'))
  const messages = []

  const paths = cleanWorkspace({ projectRoot: REQUIRED_PROJECT_ROOT, dryRun: true, log: message => messages.push(message) })

  assert.equal(removal.mock.callCount(), 0)
  assert.deepEqual(paths, WORKSPACE_CLEANUP_RELATIVE_TARGETS)
  assert(messages.includes('Would remove tmp'))
  assert(messages.includes('Would remove output'))
  assert(messages.at(-1).includes('preview'))
})

test('workspace cleanup rejects an unknown CLI argument before deleting files', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'clean-workspace.cjs'), '--invalid'], { encoding: 'utf8' })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Usage:/u)
  assert.doesNotMatch(result.stdout, /Removed/u)
})

test('workspace cleanup includes the generated evidence and temporary roots', () => {
  assert(WORKSPACE_CLEANUP_RELATIVE_TARGETS.includes('output'))
  assert(WORKSPACE_CLEANUP_RELATIVE_TARGETS.includes('tmp'))
  assert(WORKSPACE_CLEANUP_RELATIVE_TARGETS.includes(path.join('apps', 'video-tool', 'output')))
})

test('workspace cleanup accepts a package-manager argument separator for a safe preview', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'clean-workspace.cjs'), '--', '--dry-run'], { encoding: 'utf8' })

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Workspace cleanup preview/u)
  assert.doesNotMatch(result.stdout, /^Removed /mu)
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

test('workspace cleanup allowlist does not overlap protected paths', () => {
  for (const target of resolveWorkspaceCleanupTargets()) {
    for (const protectedPath of PROTECTED_WORKSPACE_PATHS) {
      assert.equal(isPathContained(target, protectedPath), false)
      assert.equal(isPathContained(protectedPath, target), false)
    }
  }
})
