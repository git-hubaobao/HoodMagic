'use strict'

const assert = require('node:assert/strict')
const path = require('node:path')

const REQUIRED_PROJECT_ROOT = path.resolve(__dirname, '..', '..')
const PROJECT_TEMP_ROOT = path.join(REQUIRED_PROJECT_ROOT, 'tmp')
const PROJECT_WORKTREE_ROOT = path.join(REQUIRED_PROJECT_ROOT, '.worktrees')
const PROJECT_EVIDENCE_ROOT = path.join(REQUIRED_PROJECT_ROOT, 'output')
const RELEASE_ROOT = path.join(REQUIRED_PROJECT_ROOT, 'apps', 'video-tool', 'release')
const WINDOWS_UNPACKED_ROOT = path.join(RELEASE_ROOT, 'win-unpacked')
const WINDOWS_EXECUTABLE = path.join(WINDOWS_UNPACKED_ROOT, 'HoodMagic.exe')

const normalizedPath = (value) =>
  path
    .resolve(value)
    .replace(/[\\/]+$/u, '')
    .toLowerCase()

const pathsEqual = (left, right) => normalizedPath(left) === normalizedPath(right)

const isPathContained = (candidate, root = REQUIRED_PROJECT_ROOT) => {
  const relative = path.relative(path.resolve(root), path.resolve(candidate))
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

const assertProjectRoot = (candidate) => {
  assert(
    pathsEqual(candidate, REQUIRED_PROJECT_ROOT),
    `HoodMagic must run from ${REQUIRED_PROJECT_ROOT}. Received: ${candidate}`,
  )
  return path.resolve(candidate)
}

const assertProjectContainedPath = (candidate, label = 'Project path') => {
  assert(isPathContained(candidate), `${label} must stay inside ${REQUIRED_PROJECT_ROOT}. Received: ${candidate}`)
  return path.resolve(candidate)
}

const assertWindowsUnpackedRoot = (candidate) => {
  assert(
    pathsEqual(candidate, WINDOWS_UNPACKED_ROOT),
    `Windows packaging must update only ${WINDOWS_UNPACKED_ROOT}. Received: ${candidate}`,
  )
  return path.resolve(candidate)
}

const isAllowedReleaseMetadata = (entryName) => /^builder-(?:debug|effective-config)\.ya?ml$/u.test(entryName)

const assertSingleReleaseEntries = (entries) => {
  const violations = entries.filter((entry) => {
    if (entry.isDirectory()) return entry.name !== 'win-unpacked'
    return !isAllowedReleaseMetadata(entry.name)
  })
  assert.deepEqual(
    violations.map((entry) => entry.name),
    [],
    `Release must contain only win-unpacked and Electron Builder metadata. Unexpected entries: ${violations
      .map((entry) => entry.name)
      .join(', ')}`,
  )
}

module.exports = {
  PROJECT_EVIDENCE_ROOT,
  PROJECT_TEMP_ROOT,
  PROJECT_WORKTREE_ROOT,
  RELEASE_ROOT,
  REQUIRED_PROJECT_ROOT,
  WINDOWS_EXECUTABLE,
  WINDOWS_UNPACKED_ROOT,
  assertProjectContainedPath,
  assertProjectRoot,
  assertSingleReleaseEntries,
  assertWindowsUnpackedRoot,
  isAllowedReleaseMetadata,
  isPathContained,
  pathsEqual,
}
