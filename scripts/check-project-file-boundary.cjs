'use strict'

const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const {
  RELEASE_ROOT,
  REQUIRED_PROJECT_ROOT,
  WINDOWS_EXECUTABLE,
  WINDOWS_UNPACKED_ROOT,
  assertProjectContainedPath,
  assertProjectRoot,
  assertSingleReleaseEntries,
  assertWindowsUnpackedRoot,
  pathsEqual,
} = require('./lib/project-path-policy.cjs')

const repositoryRoot = path.resolve(__dirname, '..')
assertProjectRoot(repositoryRoot)

const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8'))

const policy = readJson('config/project-file-boundary.json')
assert.equal(policy.format, 'hoodmagic-project-file-boundary-v1')
assert.equal(path.resolve(repositoryRoot, policy.projectRoot), REQUIRED_PROJECT_ROOT)
assert.equal(policy.containment, 'strict')
assert.equal(policy.allowAdditionalWindowsPackages, false)
assertWindowsUnpackedRoot(path.join(repositoryRoot, policy.windowsUnpackedDirectory))
assert(pathsEqual(path.join(repositoryRoot, policy.windowsExecutable), WINDOWS_EXECUTABLE))

for (const field of ['temporaryDirectory', 'worktreeDirectory', 'evidenceDirectory', 'releaseDirectory']) {
  assertProjectContainedPath(path.join(repositoryRoot, policy[field]), `Policy field ${field}`)
}

const rootPackage = readJson('package.json')
const appPackage = readJson('apps/video-tool/package.json')
assert.equal(rootPackage.scripts['check:project-boundary'], 'node scripts/check-project-file-boundary.cjs')
assert.equal(rootPackage.scripts['package-windows'], 'node scripts/package-windows-contained.cjs')
assert.equal(rootPackage.scripts.package, 'node scripts/package-windows-contained.cjs')
assert.equal(rootPackage.scripts['package-windows-preview'], 'node scripts/windows-preview/build.cjs')
assert.equal(appPackage.scripts.package, 'node ../../scripts/package-windows-contained.cjs')
assert.equal(appPackage.scripts.dist, 'node ../../scripts/package-windows-contained.cjs')

const builderConfig = fs.readFileSync(path.join(repositoryRoot, 'apps', 'video-tool', 'electron-builder.yml'), 'utf8')
assert.match(builderConfig, /directories:\r?\n\s+output:\s+release\s*(?:\r?\n|$)/u)

const scriptFiles = fs
  .readdirSync(path.join(repositoryRoot, 'scripts'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.[cm]?js$/u.test(entry.name))
  .map((entry) => path.join(entry.parentPath, entry.name))

const outputOverrides = scriptFiles.flatMap((filePath) => {
  const allowedOverrides = ['check-project-file-boundary.cjs', 'package-windows-contained.cjs', 'windows-preview/build.cjs']
  if (allowedOverrides.includes(path.relative(__dirname, filePath).split(path.sep).join('/'))) return []
  const source = fs.readFileSync(filePath, 'utf8')
  return source.includes('--config.directories.output=') ? [path.relative(repositoryRoot, filePath)] : []
})
assert.deepEqual(outputOverrides, [], `Only the two explicit Windows packaging wrappers may override Electron Builder output.`)

const worktreeOutput = childProcess.execFileSync('git', ['worktree', 'list', '--porcelain'], {
  cwd: repositoryRoot,
  encoding: 'utf8',
})
const worktrees = worktreeOutput
  .split(/\r?\n/u)
  .filter((line) => line.startsWith('worktree '))
  .map((line) => line.slice('worktree '.length))

for (const worktree of worktrees) assertProjectContainedPath(worktree, 'Git worktree')

assertWindowsUnpackedRoot(WINDOWS_UNPACKED_ROOT)
if (fs.existsSync(RELEASE_ROOT)) assertSingleReleaseEntries(fs.readdirSync(RELEASE_ROOT, { withFileTypes: true }))

console.log(`Project boundary passed: ${REQUIRED_PROJECT_ROOT}`)
console.log(`Single Windows package target: ${WINDOWS_UNPACKED_ROOT}`)
