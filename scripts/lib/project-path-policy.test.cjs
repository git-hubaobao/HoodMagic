'use strict'

const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

const {
  PROJECT_TEMP_ROOT,
  PROJECT_WORKTREE_ROOT,
  REQUIRED_PROJECT_ROOT,
  WINDOWS_UNPACKED_ROOT,
  assertProjectContainedPath,
  assertWindowsUnpackedRoot,
  isPathContained,
  pathsEqual,
} = require('./project-path-policy.cjs')

test('working directories are relative to the current checkout', () => {
  assert.equal(REQUIRED_PROJECT_ROOT, path.resolve(__dirname, '..', '..'))
  assert.equal(isPathContained(PROJECT_TEMP_ROOT), true)
  assert.equal(isPathContained(PROJECT_WORKTREE_ROOT), true)
  assert.equal(isPathContained(WINDOWS_UNPACKED_ROOT), true)
  assert.equal(pathsEqual(assertProjectContainedPath(PROJECT_TEMP_ROOT), PROJECT_TEMP_ROOT), true)
})

test('the path policy rejects sibling worktrees and package directories', () => {
  const siblingWorktree = path.resolve(REQUIRED_PROJECT_ROOT, '..', 'HoodMagic-temporary-worktree')
  const siblingPackage = path.resolve(REQUIRED_PROJECT_ROOT, '..', 'HoodMagic-package', 'win-unpacked')

  assert.equal(isPathContained(siblingWorktree), false)
  assert.throws(() => assertProjectContainedPath(siblingWorktree, 'Worktree'), /must stay inside/u)
  assert.throws(() => assertWindowsUnpackedRoot(siblingPackage), /must update only/u)
})

test('the package policy accepts only the canonical win-unpacked directory', () => {
  assert.equal(pathsEqual(assertWindowsUnpackedRoot(WINDOWS_UNPACKED_ROOT), WINDOWS_UNPACKED_ROOT), true)
  assert.throws(
    () =>
      assertWindowsUnpackedRoot(
        path.join(REQUIRED_PROJECT_ROOT, 'apps', 'video-tool', 'release-manual', 'win-unpacked'),
      ),
    /must update only/u,
  )
})
