'use strict'

// Identity verification only. The caller runs pnpm run package-windows between
// these two commands, then uses the separate owned-process App acceptance runner.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const {
  REQUIRED_PROJECT_ROOT, PROJECT_TEMP_ROOT, RELEASE_ROOT, WINDOWS_UNPACKED_ROOT,
  WINDOWS_EXECUTABLE, assertProjectRoot, assertSingleReleaseEntries, isAllowedReleaseMetadata,
} = require('../lib/project-path-policy.cjs')

const repositoryRoot = assertProjectRoot(path.resolve(__dirname, '..', '..'))
const applicationRoot = path.join(repositoryRoot, 'apps', 'video-tool')
const outputRoot = path.join(applicationRoot, 'out')
const archivePath = path.join(WINDOWS_UNPACKED_ROOT, 'resources', 'app.asar')
const evidenceRoot = path.join(repositoryRoot, 'output', 'storyboard-ui-implementation-20261017')
const baselinePath = path.join(evidenceRoot, 'package-before.json')
const reportPath = path.join(evidenceRoot, 'package-verification.json')
const slash = value => value.split(path.sep).join('/')
const relativeName = value => slash(path.relative(repositoryRoot, value))
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const identityEntries = files => files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }))
const identityHash = files => sha256(Buffer.from(JSON.stringify(identityEntries(files))))
const failure = (code, message, detail) => Object.assign(new Error(message), { code, detail })
const assert = (value, code, message, detail) => { if (!value) throw failure(code, message, detail) }
const contained = (file, directory = repositoryRoot) => {
  const relative = path.relative(directory, file)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}

async function lstatIfPresent(file) {
  try { return await fsp.lstat(file) }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
}

async function assertControlledPath(file, kind) {
  assert(contained(path.resolve(file)), 'path_outside_project', 'Verification path is outside this repository.', { path: file })
  const relative = path.relative(repositoryRoot, file)
  let current = repositoryRoot
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    const entry = await fsp.lstat(current)
    assert(!entry.isSymbolicLink(), 'linked_path', 'Verification does not follow a symlink or junction.', { path: current })
  }
  const stat = await fsp.lstat(file)
  assert(kind === 'file' ? stat.isFile() : stat.isDirectory(), 'unexpected_file_kind', 'Expected a regular ' + kind + '.', { path: file })
  const canonicalRoot = await fsp.realpath(repositoryRoot), canonical = await fsp.realpath(file)
  assert(contained(canonical, canonicalRoot), 'resolved_path_outside_project', 'Resolved verification path leaves this repository.', { path: file })
  return stat
}

async function fileIdentity(file) {
  const before = await assertControlledPath(file, 'file')
  const hash = crypto.createHash('sha256')
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes)
  const after = await fsp.lstat(file)
  assert(after.isFile() && !after.isSymbolicLink() && before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs,
    'file_changed_during_read', 'A file changed while its identity was being read.', { path: file })
  return { path: relativeName(file), bytes: after.size, sha256: hash.digest('hex'), mtimeMs: after.mtimeMs, modifiedAt: after.mtime.toISOString() }
}

async function walkFiles(directory, result = []) {
  await assertControlledPath(directory, 'directory')
  const entries = await fsp.readdir(directory, { withFileTypes: true })
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  for (const entry of entries) {
    const file = path.join(directory, entry.name)
    assert(!entry.isSymbolicLink(), 'linked_source_entry', 'Source and build trees must not contain a symlink or junction.', { path: file })
    if (entry.isDirectory()) await walkFiles(file, result)
    else { assert(entry.isFile(), 'unsupported_source_entry', 'Source or build tree contains a non-file entry.', { path: file }); result.push(file) }
  }
  return result
}

async function hashFiles(paths) {
  const ordered = [...new Set(paths)].sort(), files = []
  for (let offset = 0; offset < ordered.length; offset += 8)
    files.push(...await Promise.all(ordered.slice(offset, offset + 8).map(fileIdentity)))
  return { algorithm: 'sha256', fileCount: files.length, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0), identitySha256: identityHash(files), files }
}

async function captureSource() {
  const sourceRoots = ['apps/video-tool/src'], configRoots = [], files = []
  if (await lstatIfPresent(path.join(repositoryRoot, 'src'))) sourceRoots.push('src')
  const packagesRoot = path.join(repositoryRoot, 'packages')
  await assertControlledPath(packagesRoot, 'directory')
  const packageEntries = await fsp.readdir(packagesRoot, { withFileTypes: true })
  assert(!packageEntries.some(entry => entry.isSymbolicLink()), 'linked_workspace_package', 'A workspace package entry is a symlink or junction.')
  const packageDirectories = packageEntries.filter(entry => entry.isDirectory())
  assert(packageDirectories.length, 'packages_missing', 'No workspace packages were found.')
  const configDirectories = [repositoryRoot, applicationRoot]
  for (const entry of packageDirectories) {
    const directory = path.join(packagesRoot, entry.name)
    await assertControlledPath(directory, 'directory')
    configDirectories.push(directory)
    if (await lstatIfPresent(path.join(directory, 'src'))) sourceRoots.push(relativeName(path.join(directory, 'src')))
  }
  for (const relative of sourceRoots.sort()) files.push(...await walkFiles(path.join(repositoryRoot, relative)))
  const requiredConfig = [
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
    'apps/video-tool/package.json', 'apps/video-tool/electron-builder.yml', 'apps/video-tool/electron.vite.config.ts',
    'apps/video-tool/scripts/after-pack.cjs', 'apps/video-tool/scripts/verify-main-entry.cjs',
    'apps/video-tool/build/icon.ico', 'apps/video-tool/build/FFMPEG-NOTICE.txt',
    'scripts/package-windows-contained.cjs', 'scripts/lib/project-path-policy.cjs',
    'scripts/storyboard-ui-creation/verify-package.cjs',
  ]
  for (const relative of requiredConfig) {
    const file = path.join(repositoryRoot, relative); await assertControlledPath(file, 'file'); files.push(file)
  }
  // Workspace package metadata and build/compiler configuration affect the bundle.
  const configName = /^(?:package\.json|tsconfig(?:\.[^/]+)?\.json|(?:electron\.vite|vite|vitest|rollup|tsup|webpack|babel)\.config\.[cm]?[jt]s|\.swcrc|\.browserslistrc|electron-builder\.[^/]+)$/u
  for (const directory of configDirectories) for (const entry of await fsp.readdir(directory, { withFileTypes: true })) {
    if (configName.test(entry.name)) { const file = path.join(directory, entry.name); await assertControlledPath(file, 'file'); files.push(file) }
  }
  for (const relative of ['apps/video-tool/build', 'apps/video-tool/scripts', 'patches']) {
    const directory = path.join(repositoryRoot, relative)
    if (await lstatIfPresent(directory)) { configRoots.push(relative); files.push(...await walkFiles(directory)) }
  }
  const snapshot = await hashFiles(files)
  assert(snapshot.fileCount > requiredConfig.length, 'source_empty', 'The source inventory is unexpectedly empty.')
  return { ...snapshot, sourceRoots: sourceRoots.sort(), configRoots, requiredConfig,
    scope: 'Application and workspace package source, workspace lock/configuration, compiler/build configuration, package inputs/hooks, local dependency patches and this verifier.' }
}

async function captureOut(optional = false) {
  const stat = await lstatIfPresent(outputRoot)
  if (!stat && optional) return { path: relativeName(outputRoot), exists: false, fileCount: 0, files: [] }
  assert(stat, 'out_missing', 'The current application build output is missing.', { path: outputRoot })
  const result = await hashFiles(await walkFiles(outputRoot))
  assert(result.fileCount > 0, 'out_empty', 'The current application build output is empty.')
  return { path: relativeName(outputRoot), exists: true, ...result }
}

function captureGit() {
  const run = args => {
    const result = spawnSync('git', ['--no-optional-locks', '-C', repositoryRoot, ...args], { encoding: 'utf8', windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024 })
    assert(!result.error && result.status === 0, 'git_read_failed', 'Unable to read Git ' + args.join(' ') + '.', { error: result.error?.message, stderr: result.stderr, exitCode: result.status })
    return result.stdout.trimEnd()
  }
  return { head: run(['rev-parse', 'HEAD']), branch: run(['rev-parse', '--abbrev-ref', 'HEAD']),
    statusShort: run(['status', '--short']), diffStat: run(['diff', '--stat']) }
}

function changedFiles(before, after) {
  const old = new Map(before.files.map(file => [file.path, file])), current = new Map(after.files.map(file => [file.path, file]))
  return {
    added: [...current.keys()].filter(file => !old.has(file)),
    removed: [...old.keys()].filter(file => !current.has(file)),
    modified: [...current.keys()].filter(file => old.has(file) && (old.get(file).sha256 !== current.get(file).sha256 || old.get(file).bytes !== current.get(file).bytes)),
  }
}

function assertSameFiles(before, after, code, label) {
  const differences = changedFiles(before, after)
  assert(!differences.added.length && !differences.removed.length && !differences.modified.length, code, label, differences)
  return { unchanged: true, identitySha256: after.identitySha256, fileCount: after.fileCount }
}

function installedAsar() {
  const appRequire = createRequire(path.join(applicationRoot, 'package.json'))
  const resolveAnchor = (from, name) => {
    try { return from.resolve(name + '/package.json') }
    catch (error) { if (error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error; return from.resolve(name) }
  }
  const builderAnchor = resolveAnchor(appRequire, 'electron-builder')
  const builderRequire = createRequire(builderAnchor)
  const libraryAnchor = resolveAnchor(builderRequire, 'app-builder-lib')
  const libraryRequire = createRequire(libraryAnchor)
  const asarEntry = libraryRequire.resolve('@electron/asar'), asar = libraryRequire('@electron/asar')
  for (const method of ['listPackage', 'statFile', 'extractFile'])
    assert(typeof asar[method] === 'function', 'asar_api_unavailable', 'The installed @electron/asar lacks ' + method + '.', { asarEntry })
  return { asar, dependencyChain: { electronBuilder: builderAnchor, appBuilderLib: libraryAnchor, asar: asarEntry } }
}

async function releaseInventory() {
  await assertControlledPath(RELEASE_ROOT, 'directory')
  const entries = await fsp.readdir(RELEASE_ROOT, { withFileTypes: true })
  assertSingleReleaseEntries(entries)
  for (const entry of entries) {
    assert(!entry.isSymbolicLink(), 'linked_release_entry', 'Release may not contain a symlink or junction.', { name: entry.name })
    assert(entry.isDirectory() || entry.isFile(), 'unexpected_release_entry', 'Release contains a non-file entry.', { name: entry.name })
  }
  assert(entries.some(entry => entry.name === 'win-unpacked' && entry.isDirectory()), 'unpacked_missing', 'Release does not contain the required win-unpacked directory.')
  return { root: RELEASE_ROOT, applicationDirectories: ['win-unpacked'],
    metadata: entries.filter(entry => entry.isFile() && isAllowedReleaseMetadata(entry.name)).map(entry => entry.name).sort(),
    entries: entries.map(entry => ({ name: entry.name, kind: entry.isDirectory() ? 'directory' : 'file' })).sort((a, b) => a.name.localeCompare(b.name)),
    additionalDistributionArtifacts: [] }
}

async function optionalArtifact(file) {
  return await lstatIfPresent(file) ? { exists: true, ...await fileIdentity(file) } : { exists: false, path: relativeName(file) }
}

async function compareArchive(asar, currentOut, report) {
  const rawEntries = await asar.listPackage(archivePath)
  assert(Array.isArray(rawEntries), 'asar_listing_invalid', 'The ASAR reader did not return an entry list.')
  const archiveFiles = [], archiveDirectories = [], normalized = new Set(), folded = new Set()
  for (const raw of rawEntries) {
    assert(typeof raw === 'string', 'asar_entry_invalid', 'The ASAR contains an invalid entry name.')
    const entry = raw.replace(/\\/gu, '/').replace(/^\/+/, '')
    if (entry !== 'out' && !entry.startsWith('out/')) continue
    assert(!entry.split('/').some(part => !part || part === '.' || part === '..' || part.includes(':')), 'asar_entry_invalid', 'The ASAR contains a noncanonical output path.', { entry })
    assert(!normalized.has(entry) && !folded.has(entry.toLowerCase()), 'asar_duplicate_entry', 'The ASAR contains duplicate or case-colliding output entries.', { entry })
    normalized.add(entry); folded.add(entry.toLowerCase())
    // @electron/asar resolves nested entries with the host path separator.
    // Keep report names portable, but pass native paths to its filesystem API.
    const stat = await asar.statFile(archivePath, entry.split('/').join(path.sep), false)
    assert(stat && !stat.link, 'asar_output_link', 'Packaged output must be a regular archive entry.', { entry })
    if (stat.files) archiveDirectories.push(entry)
    else {
      assert(!stat.unpacked, 'asar_output_unpacked', 'A build output file unexpectedly lives outside app.asar.', { entry })
      assert(Number.isSafeInteger(stat.size) && stat.size >= 0, 'asar_output_size_invalid', 'An archive output file has an invalid size.', { entry, size: stat.size })
      archiveFiles.push(entry)
    }
  }
  archiveFiles.sort(); archiveDirectories.sort()
  const expected = currentOut.files.map(file => 'out/' + slash(path.relative(outputRoot, path.join(repositoryRoot, file.path)))).sort()
  const expectedSet = new Set(expected), actualSet = new Set(archiveFiles)
  report.archiveOutput = { status: 'Failed', archivePath, currentOutputRoot: outputRoot, archiveDirectories,
    expectedFileCount: expected.length, archiveFileCount: archiveFiles.length,
    missing: expected.filter(file => !actualSet.has(file)), unexpected: archiveFiles.filter(file => !expectedSet.has(file)), matchedFiles: [], mismatchedFiles: [] }
  const comparison = report.archiveOutput
  // Compare every common file even when the file-set check fails so diagnostics
  // include all available byte mismatches, not only the first missing entry.
  for (const entry of expected.filter(file => actualSet.has(file))) {
    const file = path.join(applicationRoot, ...entry.split('/'))
    const statBefore = await assertControlledPath(file, 'file')
    const original = await fsp.readFile(file), packed = await asar.extractFile(archivePath, entry.split('/').join(path.sep))
    const statAfter = await fsp.lstat(file)
    assert(statBefore.size === statAfter.size && statBefore.mtimeMs === statAfter.mtimeMs && statBefore.ctimeMs === statAfter.ctimeMs,
      'out_changed_during_comparison', 'Build output changed during ASAR comparison.', { path: file })
    assert(Buffer.isBuffer(packed), 'asar_extraction_invalid', 'The ASAR reader did not return file bytes.', { entry })
    const item = { archivePath: entry, outputPath: relativeName(file), outputBytes: original.length, archiveBytes: packed.length,
      outputSha256: sha256(original), archiveSha256: sha256(packed), byteIdentical: original.equals(packed) }
    if (item.byteIdentical) comparison.matchedFiles.push(item)
    else comparison.mismatchedFiles.push(item)
  }
  assert(!comparison.missing.length && !comparison.unexpected.length && !comparison.mismatchedFiles.length,
    'asar_output_mismatch', 'app.asar/out is not exactly the current application out file set and bytes.',
    { missing: comparison.missing, unexpected: comparison.unexpected, mismatchedFiles: comparison.mismatchedFiles })
  const sourcePackage = JSON.parse(await fsp.readFile(path.join(applicationRoot, 'package.json'), 'utf8'))
  const packedPackage = JSON.parse((await asar.extractFile(archivePath, 'package.json')).toString('utf8'))
  assert(packedPackage.name === sourcePackage.name && packedPackage.version === sourcePackage.version && packedPackage.main === sourcePackage.main,
    'asar_package_identity_mismatch', 'The packaged application name, version or main entry differs from current configuration.',
    { source: { name: sourcePackage.name, version: sourcePackage.version, main: sourcePackage.main }, packed: { name: packedPackage.name, version: packedPackage.version, main: packedPackage.main } })
  assert(typeof packedPackage.main === 'string' && expectedSet.has(packedPackage.main.replace(/\\/gu, '/').replace(/^\.\//, '')),
    'asar_main_missing', 'The packaged main entry is not a verified output file.', { main: packedPackage.main })
  comparison.status = 'Passed'
  comparison.packageIdentity = { name: packedPackage.name, version: packedPackage.version, main: packedPackage.main }
  return { matchedFileCount: comparison.matchedFiles.length, packageIdentity: comparison.packageIdentity }
}

async function writeEvidence(file, report) {
  for (const directory of [path.join(repositoryRoot, 'output'), evidenceRoot, PROJECT_TEMP_ROOT]) {
    const existing = await lstatIfPresent(directory)
    if (existing) await assertControlledPath(directory, 'directory')
    else { await fsp.mkdir(directory); await assertControlledPath(directory, 'directory') }
  }
  const existing = await lstatIfPresent(file)
  if (existing) await assertControlledPath(file, 'file')
  const temporary = path.join(PROJECT_TEMP_ROOT, 'storyboard-package-verification-' + crypto.randomUUID() + '.json')
  const handle = await fsp.open(temporary, 'wx')
  try { await handle.writeFile(JSON.stringify(report, null, 2) + '\n', 'utf8'); await handle.sync() }
  finally { await handle.close() }
  try { await fsp.rename(temporary, file) }
  finally { await fsp.rm(temporary, { force: true }) }
}

async function main() {
  const phase = process.argv[2]
  assert(['before', 'after'].includes(phase) && process.argv.length === 3, 'invalid_usage', 'Usage: node scripts/storyboard-ui-creation/verify-package.cjs before|after')
  const report = { schemaVersion: 1, verificationId: crypto.randomUUID(), phase, status: 'Failed', startedAt: new Date().toISOString(),
    repositoryRoot: REQUIRED_PROJECT_ROOT, runtime: { node: process.version, platform: process.platform, architecture: process.arch },
    scope: 'Source/configuration, build output and Windows unpacked archive identity. This script does not build, install, publish or operate application processes.',
    checks: [], failures: [], applicationLaunch: { status: 'Unrun', reason: 'Owned packaged launch and cold reopen are verified separately by the App runner.' } }
  const check = async (id, action) => {
    try { const result = await action(); report.checks.push({ id, status: 'Passed' }); return result }
    catch (error) { const detail = { id, code: error.code || 'verification_failed', message: error.message, ...(error.detail === undefined ? {} : { detail: error.detail }) };
      report.checks.push({ id, status: 'Failed' }); report.failures.push(detail); return undefined }
  }
  let baseline, baselineBytes, asarReader
  if (phase === 'after') baseline = await check('baseline', async () => {
    await assertControlledPath(baselinePath, 'file'); baselineBytes = await fsp.readFile(baselinePath)
    const value = JSON.parse(baselineBytes.toString('utf8'))
    assert(value.schemaVersion === 1 && value.phase === 'before' && value.status === 'Passed' && value.repositoryRoot === repositoryRoot,
      'baseline_invalid', 'A successful before baseline for this exact repository is required.', { path: baselinePath })
    assert(value.source?.files?.length && value.git?.head && Number.isFinite(Date.parse(value.completedAt)), 'baseline_incomplete', 'The before baseline is incomplete.')
    report.baseline = { path: baselinePath, verificationId: value.verificationId, sha256: sha256(baselineBytes), completedAt: value.completedAt }
    return value
  })
  report.git = await check('git_identity', async () => captureGit())
  report.source = await check('source_inventory', captureSource)
  report.output = await check('build_output_inventory', () => captureOut(phase === 'before'))
  asarReader = await check('installed_asar_reader', async () => installedAsar())
  if (asarReader) report.asarDependencyChain = asarReader.dependencyChain
  if (phase === 'before') {
    report.packageArtifactsBefore = {
      executable: await check('previous_executable_identity', () => optionalArtifact(WINDOWS_EXECUTABLE)),
      archive: await check('previous_archive_identity', () => optionalArtifact(archivePath)),
    }
    report.outputSourceBaseline = { sourceIdentitySha256: report.source?.identitySha256, outputIdentitySha256: report.output?.identitySha256 ?? null,
      note: 'The contained package command must run after this baseline; it rebuilds out from this unchanged source/configuration before packaging.' }
  } else {
    if (baseline && report.git) await check('same_git_head_and_branch', async () => {
      assert(report.git.head === baseline.git.head && report.git.branch === baseline.git.branch, 'git_identity_changed', 'HEAD or branch changed during packaging.', { before: baseline.git, after: report.git })
      report.gitStatusChanged = report.git.statusShort !== baseline.git.statusShort
    })
    if (baseline && report.source) await check('source_unchanged', async () => { report.sourceComparison = assertSameFiles(baseline.source, report.source, 'source_changed', 'Source or package configuration changed after the before baseline.') })
    report.release = await check('single_windows_unpacked_release', releaseInventory)
    report.executable = await check('executable_identity', async () => {
      const value = await fileIdentity(WINDOWS_EXECUTABLE)
      assert(value.bytes > 2, 'executable_empty', 'HoodMagic.exe is empty.')
      const handle = await fsp.open(WINDOWS_EXECUTABLE, 'r'), bytes = Buffer.alloc(2)
      try { await handle.read(bytes, 0, 2, 0) } finally { await handle.close() }
      assert(bytes.toString('ascii') === 'MZ', 'executable_invalid', 'HoodMagic.exe does not have a Windows executable signature.')
      return { ...value, absolutePath: WINDOWS_EXECUTABLE }
    })
    report.archive = await check('archive_identity', async () => { const value = await fileIdentity(archivePath); assert(value.bytes > 8, 'archive_empty', 'app.asar is empty.'); return { ...value, absolutePath: archivePath } })
    if (asarReader && report.archive && report.output) await check('archive_output_bytes', () => compareArchive(asarReader.asar, report.output, report))
    else report.archiveOutput = { status: 'Blocked', reason: 'A current output tree, archive and installed ASAR reader are required.' }
    if (report.output) await check('output_stable_during_verification', async () => {
      const after = await captureOut(); report.outputStability = assertSameFiles(report.output, after, 'out_changed', 'Build output changed while package verification was running.')
    })
    if (report.source) await check('source_stable_during_verification', async () => {
      const after = await captureSource(); report.sourceStability = assertSameFiles(report.source, after, 'source_changed_during_verification', 'Source changed while package verification was running.')
    })
    if (report.archive) await check('archive_stable_during_verification', async () => {
      const value = await fileIdentity(archivePath)
      assert(value.sha256 === report.archive.sha256 && value.bytes === report.archive.bytes && value.mtimeMs === report.archive.mtimeMs,
        'archive_changed', 'app.asar changed while verification was running.', { before: report.archive, after: value })
    })
    if (report.executable) await check('executable_stable_during_verification', async () => {
      const value = await fileIdentity(WINDOWS_EXECUTABLE)
      assert(value.sha256 === report.executable.sha256 && value.bytes === report.executable.bytes && value.mtimeMs === report.executable.mtimeMs,
        'executable_changed', 'HoodMagic.exe changed while verification was running.', { before: report.executable, after: value })
    })
    if (baselineBytes) await check('baseline_stable_during_verification', async () => {
      assert((await fsp.readFile(baselinePath)).equals(baselineBytes), 'baseline_changed', 'The before baseline was replaced during verification.')
    })
    if (baseline) report.buildOutputSinceBaseline = baseline.output?.exists && report.output ? changedFiles(baseline.output, report.output) : { baselineOutputExisted: false }
    if (baseline && report.archive) report.archiveFreshness = { modifiedAt: report.archive.modifiedAt, baselineCompletedAt: baseline.completedAt,
      writtenAfterBaseline: report.archive.mtimeMs >= Date.parse(baseline.completedAt),
      previousSha256: baseline.packageArtifactsBefore?.archive?.sha256 ?? null,
      note: 'Timestamps are recorded as corroborating evidence; exact archive/out bytes and the caller package-command log establish this verification scope.' }
  }
  report.status = report.failures.length ? 'Failed' : 'Passed'; report.completedAt = new Date().toISOString()
  const destination = phase === 'before' ? baselinePath : reportPath
  await writeEvidence(destination, report)
  console.log(JSON.stringify({ phase, status: report.status, report: destination, verificationId: report.verificationId,
    sourceFileCount: report.source?.fileCount, outputFileCount: report.output?.fileCount, matchedArchiveFiles: report.archiveOutput?.matchedFiles?.length,
    sourceIdentitySha256: report.source?.identitySha256, executableSha256: report.executable?.sha256, archiveSha256: report.archive?.sha256 }))
  for (const error of report.failures) console.error(error.id + ': ' + error.code + ': ' + error.message + (error.detail ? ' ' + JSON.stringify(error.detail) : ''))
  if (report.status !== 'Passed') process.exitCode = 1
}

if (require.main === module) main().catch(error => { console.error((error.code || 'verification_failed') + ': ' + error.message); process.exitCode = 1 })
