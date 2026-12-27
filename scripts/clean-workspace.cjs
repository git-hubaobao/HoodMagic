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
  'coverage',
  '.vite',
  path.join('apps', 'video-tool', 'out'),
  path.join('apps', 'video-tool', 'coverage'),
  path.join('apps', 'video-tool', '.vite'),
  path.join('apps', 'video-tool', 'tsconfig.tsbuildinfo'),
  path.join('apps', 'video-tool', 'release', 'builder-debug.yml'),
  path.join('apps', 'video-tool', 'release', 'builder-effective-config.yml'),
  path.join('apps', 'video-tool', 'release', 'builder-effective-config.yaml'),
])

// Match both the mkdtemp name and a fixture-specific artifact. Unknown temp
// directories and all evidence roots are outside the cleanup policy.
const fixtureRules = new Map([
  ['tmp', [
    [/^(?:c1-file-edits|edit-projects|edit-deliveries|shot-assembly|edit-foreign|editing-export-jobs)$/u, 'edit-projects'],
    [/^timeline-repository$/u, path.join('workflows', 'workflow-sequence-test-primary.json')],
    [/^(?:speech-contract|audio-async-scope|audio-async-restart)$/u, path.join('private-results', 'audio-result-receipts.sqlite')],
    [/^voice-clone$/u, 'voice-resources.json'],
    [/^image-batch-evidence$/u, 'artifacts'],
    [/^(?:hoodmagic-template-services|c1-edits-archive)$/u, 'profile'],
    [/^(?:c2-animations|exact-audio-public)$/u, 'generation.sqlite'],
    [/^expanded-official-voices$/u, ['voice-resources.json', 'synthetic-source.wav']],
    [/^e1-plugins$/u, ['sample.hoodtemplate', 'untrusted.hoodtemplate', 'edit-projects']],
    [/^(?:music-production|seed-installation-lifecycle|audio-service-scope|audio-result-recovery)$/u, 'synthetic-credentials.json'],
    [/^canvas-audio-(?:failure|lifecycle)$/u, 'generation-v2'],
    [/^project-worker$/u, 'worker.hoodcreative'],
    [/^agentic$/u, 'Director.hoodcreative'],
    [/^(?:director-menu|plugin-import)$/u, path.join('app', 'profile')],
    [/^(?:catalog|storyboard-panels)$/u, path.join('audit', 'profile')],
  ]],
  [path.join('tmp', 'creative-harness', 'archive'), [[/^case$/u, 'profile']]],
  [path.join('tmp', 'delegation-state'), [[/^test$/u, 'test.sqlite']]],
  [path.join('tmp', 'creative-runtime', 'builtin-skills'), [[/^profile$/u, 'creative.sqlite']]],
  ...[
    'native-goal-contracts/admission', 'native-goal-contracts/harness', 'native-goal-contracts/profiles',
    'autonomy-r2-validation/fact-boundaries', 'autonomy-r2-validation/goal-policy',
    'autonomy-r2-validation/goal-repair', 'autonomy-r2-validation/input-claim',
    'autonomy-r2-validation/mcp-recovery', 'autonomy-r2-validation/media-goal-boundaries',
    'autonomy-r2-validation/progress-store', 'autonomy-r2-validation/receipt-recovery',
    'autonomy-r2-validation/root-progress-budget', 'autonomy-r2-validation/runtime-connection',
    'autonomy-r2-validation/worker-input-settlement',
    'creative-runtime/production', 'creative-runtime/continuations',
    'creative-runtime/observation-reviews', 'creative-runtime/continuation-admission',
  ].map(parent => [path.join('tmp', parent), [[/^profile$/u, 'generation.sqlite']]]),
  [path.join('tmp', 'renderer-tests'), [[/^[a-z0-9][a-z0-9-]{0,70}$/u, 'configuration.json']]],
  [path.join('tmp', 'project-canvas'), [
    [/^legacy$/u, 'generation.sqlite'],
    [/^(?:app|generation|launch|materials-app|offline)$/u, 'host'],
    [/^(?:anim-library|classic-app|heavy|library-tools|plan)$/u, 'source'],
    [/^(?:cutover|desktop-app|interrupted)$/u, 'home'],
    [/^legacy-app$/u, 'migrated'],
    [/^remotion$/u, 'restored'],
    [/^shots$/u, 'shots.hoodcreative'],
  ]],
])

const fixtureMarker = (relative) => {
  const prefix = /^(.+)-[a-zA-Z0-9]{6}$/u.exec(path.basename(relative))?.[1]
  return prefix && fixtureRules.get(path.dirname(relative))?.find(([pattern]) => pattern.test(prefix))?.[1]
}

const PROTECTED_WORKSPACE_PATHS = Object.freeze([
  path.join(REQUIRED_PROJECT_ROOT, '.git'),
  path.join(REQUIRED_PROJECT_ROOT, '.worktrees'),
  path.join(REQUIRED_PROJECT_ROOT, 'node_modules'),
  WINDOWS_UNPACKED_ROOT,
])

const pathsOverlap = (left, right) => isPathContained(left, right) || isPathContained(right, left)

// Do not even enumerate a directory through a symlink or Windows junction.
const inspectPath = (relative) => {
  let current = REQUIRED_PROJECT_ROOT
  let stat
  for (const segment of relative.split(path.sep)) {
    if (stat && !stat.isDirectory()) return null
    current = path.join(current, segment)
    stat = fs.lstatSync(current, { throwIfNoEntry: false })
    if (!stat || stat.isSymbolicLink() || !pathsEqual(fs.realpathSync.native(current), current)) return null
    if (stat.isDirectory() && fs.lstatSync(path.join(current, '.git'), { throwIfNoEntry: false })) return null
  }
  return stat
}

const canRemoveTree = (directory) => fs.readdirSync(directory, { withFileTypes: true }).every((entry) => {
  if (entry.isSymbolicLink() || /^(?:\.|node_modules$|output$|reports?$|(?:report|result|audit)\.json$)/iu.test(entry.name)) return false
  if (/(?:credentials?|secrets?|api[-_]?key|\.bak(?:\.|$)|备份|API配置|\.pem$|\.key$)/iu.test(entry.name)
    && !(entry.isFile() && /^(?:synthetic|(?:native-media|media-dependency|runtime-image)-fixture)-credentials\.json$/u.test(entry.name))) return false
  if (entry.isFile() && /backup/iu.test(entry.name)) return false
  return entry.isFile() || (entry.isDirectory() && canRemoveTree(path.join(directory, entry.name)))
})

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

  const marker = fixtureMarker(relative)
  assert(
    WORKSPACE_CLEANUP_RELATIVE_TARGETS.includes(relative) || marker,
    `Workspace cleanup target is not allowlisted: ${resolvedCandidate}`,
  )

  return resolvedCandidate
}

const resolveWorkspaceCleanupTargets = (projectRoot = REQUIRED_PROJECT_ROOT) => {
  const resolvedRoot = assertProjectRoot(projectRoot)
  const candidates = [...WORKSPACE_CLEANUP_RELATIVE_TARGETS]
  for (const parent of fixtureRules.keys()) {
    if (!inspectPath(parent)?.isDirectory()) continue
    for (const name of fs.readdirSync(path.join(resolvedRoot, parent))) {
      const relative = path.join(parent, name)
      if (fixtureMarker(relative)) candidates.push(relative)
    }
  }
  return candidates.map((relativeTarget) =>
    assertSafeCleanupTarget(path.join(resolvedRoot, relativeTarget), resolvedRoot),
  )
}

const cleanWorkspace = ({ projectRoot = process.cwd(), log = console.log, dryRun = false, testsOnly = false } = {}) => {
  const resolvedRoot = assertProjectRoot(projectRoot)
  const removed = []

  for (const target of resolveWorkspaceCleanupTargets(resolvedRoot)) {
    const relative = path.relative(resolvedRoot, target)
    const marker = fixtureMarker(relative)
    if (testsOnly && !marker) continue
    const stat = inspectPath(relative)
    if (!stat) continue
    const file = /\.(?:tsbuildinfo|ya?ml)$/u.test(relative)
    if (file ? !stat.isFile() : !stat.isDirectory()) continue
    if (marker) {
      const markers = Array.isArray(marker) ? marker : [marker]
      if (!markers.some(name => {
        const artifact = inspectPath(path.join(relative, name))
        return path.extname(name) ? artifact?.isFile() : artifact?.isDirectory()
      })) continue
      if (marker === 'artifacts' && !inspectPath(path.join(relative, 'data.json'))?.isFile()) continue
      if (marker === 'configuration.json' && !inspectPath(path.join(relative, 'profile'))?.isDirectory()) continue
      if (path.dirname(relative) === path.join('tmp', 'project-canvas') && marker === 'generation.sqlite'
        && !inspectPath(path.join(relative, 'image-a-0.png'))?.isFile()) continue
    }
    if (!file && !canRemoveTree(target)) continue
    if (!dryRun) fs.rmSync(target, { force: true, maxRetries: 3, recursive: !file, retryDelay: 100 })
    removed.push(relative)
    log(`${dryRun ? 'Would remove' : 'Removed'} ${relative}`)
  }

  const unpacked = inspectPath(path.relative(resolvedRoot, WINDOWS_UNPACKED_ROOT))
  if (unpacked) assert(unpacked.isDirectory(), `${WINDOWS_UNPACKED_ROOT} must remain a directory`)

  log(`Workspace cleanup ${dryRun ? 'preview' : 'complete'}. ${dryRun ? 'Selected' : 'Removed'} ${removed.length} generated path(s).`)
  return removed
}

if (require.main === module) {
  const args = process.argv.slice(2)
  if (args[0] === '--') args.shift()
  assert(args.every(arg => ['--dry-run', '--tests-only'].includes(arg)), 'Usage: node scripts/clean-workspace.cjs [--dry-run] [--tests-only]')
  cleanWorkspace({ dryRun: args.includes('--dry-run'), testsOnly: args.includes('--tests-only') })
}

module.exports = {
  PROTECTED_WORKSPACE_PATHS,
  WORKSPACE_CLEANUP_RELATIVE_TARGETS,
  assertSafeCleanupTarget,
  cleanWorkspace,
  resolveWorkspaceCleanupTargets,
}
