'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {
  REQUIRED_PROJECT_ROOT,
  WINDOWS_UNPACKED_ROOT,
  assertProjectContainedPath,
  assertProjectRoot,
  isPathContained,
  pathsEqual,
} = require('./lib/project-path-policy.cjs')

const WORKSPACE_CLEANUP_RELATIVE_TARGETS = Object.freeze([
  '.playwright-cli',
  'output',
  'tmp',
  'coverage',
  '.vite',
  path.join('apps', 'tmp'),
  path.join('apps', 'video-tool', 'out'),
  path.join('apps', 'video-tool', 'tmp'),
  path.join('apps', 'video-tool', 'output'),
  path.join('apps', 'video-tool', 'coverage'),
  path.join('apps', 'video-tool', '.vite'),
  path.join('apps', 'video-tool', 'tsconfig.tsbuildinfo'),
  path.join('apps', 'video-tool', 'release', 'builder-debug.yml'),
  path.join('apps', 'video-tool', 'release', 'builder-effective-config.yml'),
  path.join('apps', 'video-tool', 'release', 'builder-effective-config.yaml'),
])

const PROTECTED_WORKSPACE_PATHS = Object.freeze([
  path.join(REQUIRED_PROJECT_ROOT, '.git'),
  path.join(REQUIRED_PROJECT_ROOT, '.worktrees'),
  path.join(REQUIRED_PROJECT_ROOT, 'node_modules'),
  WINDOWS_UNPACKED_ROOT,
])

const normalizedRelativePath = (value) => path.normalize(value).replaceAll('/', path.sep).toLowerCase()

const pathsOverlap = (left, right) => isPathContained(left, right) || isPathContained(right, left)

const assertSafeCleanupTarget = (candidate, projectRoot = REQUIRED_PROJECT_ROOT) => {
  const resolvedRoot = assertProjectRoot(projectRoot)
  const resolvedCandidate = assertProjectContainedPath(candidate, 'Workspace cleanup target')

  assert(!pathsEqual(resolvedCandidate, resolvedRoot), 'Workspace cleanup must never remove the project root')

  const relative = path.relative(resolvedRoot, resolvedCandidate)
  const segments = relative.split(path.sep).map((segment) => segment.toLowerCase())
  assert(
    !segments.some((segment) => segment === '.git' || segment === '.worktrees' || segment === 'node_modules'),
    `Workspace cleanup target is protected: ${resolvedCandidate}`,
  )

  for (const protectedPath of PROTECTED_WORKSPACE_PATHS) {
    assert(!pathsOverlap(resolvedCandidate, protectedPath), `Workspace cleanup target overlaps ${protectedPath}`)
  }

  const normalizedRelative = normalizedRelativePath(relative)
  assert(
    WORKSPACE_CLEANUP_RELATIVE_TARGETS.some(
      (allowedRelative) => normalizedRelativePath(allowedRelative) === normalizedRelative,
    ),
    `Workspace cleanup target is not allowlisted: ${resolvedCandidate}`,
  )

  return resolvedCandidate
}

const resolveWorkspaceCleanupTargets = (projectRoot = REQUIRED_PROJECT_ROOT) => {
  const resolvedRoot = assertProjectRoot(projectRoot)
  return WORKSPACE_CLEANUP_RELATIVE_TARGETS.map((relativeTarget) =>
    assertSafeCleanupTarget(path.join(resolvedRoot, relativeTarget), resolvedRoot),
  )
}

const cleanWorkspace = ({ projectRoot = process.cwd(), log = console.log, dryRun = false } = {}) => {
  const resolvedRoot = assertProjectRoot(projectRoot)
  const removed = []

  for (const target of resolveWorkspaceCleanupTargets(resolvedRoot)) {
    if (!fs.existsSync(target)) continue

    if (!dryRun) fs.rmSync(target, { force: true, maxRetries: 3, recursive: true, retryDelay: 100 })
    const relative = path.relative(resolvedRoot, target)
    removed.push(relative)
    log(`${dryRun ? 'Would remove' : 'Removed'} ${relative}`)
  }

  if (fs.existsSync(WINDOWS_UNPACKED_ROOT)) {
    assert(fs.statSync(WINDOWS_UNPACKED_ROOT).isDirectory(), `${WINDOWS_UNPACKED_ROOT} must remain a directory`)
  }

  log(`Workspace cleanup ${dryRun ? 'preview' : 'complete'}. ${dryRun ? 'Selected' : 'Removed'} ${removed.length} generated path(s).`)
  return removed
}

if (require.main === module) {
  const args = process.argv.slice(2)
  if (args[0] === '--') args.shift()
  assert(args.every(arg => arg === '--dry-run'), 'Usage: node scripts/clean-workspace.cjs [--dry-run]')
  cleanWorkspace({ dryRun: args.includes('--dry-run') })
}

module.exports = {
  PROTECTED_WORKSPACE_PATHS,
  WORKSPACE_CLEANUP_RELATIVE_TARGETS,
  assertSafeCleanupTarget,
  cleanWorkspace,
  resolveWorkspaceCleanupTargets,
}
