import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { dirname, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const evidenceRoot = resolve(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 64 * 1024 * 1024, windowsHide: true })
const names = (...args) => git('ls-files', '-z', ...args).toString('utf8').split('\0').filter(Boolean)
const within = (parent, file) => { const rel = relative(parent, file); return !!rel && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../') && !isAbsolute(rel) }
const production = file => /^(?:apps\/video-tool\/src\/|packages\/[^/]+\/src\/)/u.test(file) && !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(file) && !/\/(?:test-support|__tests__)\//u.test(file)
  || /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|apps\/video-tool\/(?:package\.json|electron-builder\.yml|electron\.vite\.config\.ts)|packages\/[^/]+\/package\.json)$/u.test(file)
async function describe(file) {
  try { const bytes = await readFile(resolve(root, file)); return { path: file, exists: true, bytes: bytes.length, sha256: sha(bytes) } }
  catch (error) { if (error.code === 'ENOENT') return { path: file, exists: false }; throw error }
}
async function exportedLiteral(file, name) {
  const source = await readFile(resolve(root, file), 'utf8')
  const result = new RegExp(`export const ${name} = (?:'([^']+)'|([0-9]+))`, 'u').exec(source)
  if (!result) throw Error(`Export ${name} is unavailable in ${file}`)
  return { file, export: name, value: result[1] ?? Number(result[2]), sourceSha256: sha(source) }
}
export async function createAutonomySourceManifest({ label = 'current', output = evidenceRoot, database, runtimeExecutable, verifyRuntime = false, baseline = resolve(evidenceRoot, 'baseline.json') } = {}) {
  if (!/^[a-z0-9-]+$/u.test(label)) throw Error('Use a plain evidence label')
  output = resolve(output)
  if (output !== evidenceRoot && !within(evidenceRoot, output)) throw Error('Evidence output must remain in this execution directory')
  const all = [...new Set([...names(), ...names('--others', '--exclude-standard')])].sort()
  const runtimeFiles = await Promise.all(all.filter(production).map(describe))
  const changed = [...new Set([...names('-m'), ...names('--others', '--exclude-standard')])].filter(file => !/^(tmp|output)\//u.test(file)).sort()
  const dirtyFiles = await Promise.all(changed.map(describe))
  let baselineComparison
  if (baseline) {
    baseline = resolve(baseline)
    if (!within(evidenceRoot, baseline)) throw Error('Use this execution root baseline only')
    try {
      const bytes = await readFile(baseline), original = JSON.parse(bytes), before = new Map(original.files.map(item => [item.file ?? item.path, item]))
      const now = await Promise.all(all.filter(file => !/^(tmp|output)\//u.test(file)).map(describe)), current = new Map(now.map(item => [item.path, item]))
      const differences = []
      for (const name of [...new Set([...before.keys(), ...current.keys()])].sort()) {
        const a = before.get(name), b = current.get(name)
        if (!!a?.exists === !!b?.exists && a?.sha256 === b?.sha256) continue
        differences.push({ path: name, change: !a?.exists ? 'added' : !b?.exists ? 'missing' : 'changed', baseline: a ?? null, current: b ?? null })
      }
      baselineComparison = { file: baseline, sha256: sha(bytes), recordedAt: original.recordedAt, HEAD: original.head ?? original.HEAD, baselineFileCount: before.size, currentFileCount: current.size, differenceCount: differences.length, differences,
        boundary: 'Hash differences compare the parent agent\'s original root snapshot to current files, including pre-existing untracked source. A changed initial dirty file can contain both original and current work; this comparison makes no authorship or automatic preservation claim.' }
    } catch (error) { if (error.code === 'ENOENT') baselineComparison = { file: baseline, status: 'Unrun', reason: 'The requested original root snapshot is unavailable.' }; else throw error }
  }
  const versions = {}
  for (const [name, file] of Object.entries({ app: 'apps/video-tool/package.json', electron: 'apps/video-tool/node_modules/electron/package.json', mcpSdk: 'apps/video-tool/node_modules/@modelcontextprotocol/sdk/package.json', openCodeSdk: 'apps/video-tool/node_modules/@opencode-ai/sdk/package.json', openCodePlugin: 'apps/video-tool/node_modules/@opencode-ai/plugin/package.json' })) {
    const bytes = await readFile(resolve(root, file)); versions[name] = { version: JSON.parse(bytes).version, file, packageJsonSha256: sha(bytes) }
  }
  const exports = await Promise.all([
    exportedLiteral('apps/video-tool/src/shared/nativeTools/contracts.ts', 'NATIVE_TOOL_CONTRACT_VERSION'),
    exportedLiteral('apps/video-tool/src/main/features/generation/sqlite/SqliteGenerationSchema.ts', 'GENERATION_DATABASE_SCHEMA_VERSION'),
    exportedLiteral('apps/video-tool/src/main/creative/runtime/contracts.ts', 'OPENCODE_VERSION'),
    exportedLiteral('apps/video-tool/src/main/creative/runtime/contracts.ts', 'OPENCODE_WINDOWS_EXE_SHA256'),
    exportedLiteral('apps/video-tool/src/main/creative/runtime/contracts.ts', 'OPENCODE_WINDOWS_ZIP_SHA256'),
  ])
  const binaries = await Promise.all(['apps/video-tool/release/win-unpacked/HoodMagic.exe', 'apps/video-tool/release/win-unpacked/resources/app.asar', 'apps/video-tool/release/win-unpacked/resources/creative-runtime/opencode-windows-x64.zip'].map(describe))
  let actualDatabase
  if (database) {
    database = resolve(database)
    if (!within(resolve(root, 'tmp'), database)) throw Error('Only explicitly named isolated tmp databases may be inspected')
    await stat(database)
    const db = new DatabaseSync(database, { readOnly: true })
    try { actualDatabase = { file: database, pragmaUserVersion: db.prepare('PRAGMA user_version').get(), migrations: db.prepare('SELECT version, name, checksum_sha256, app_version FROM schema_migrations ORDER BY version').all() } }
    finally { db.close() }
  }
  let runtime
  if (runtimeExecutable) {
    runtimeExecutable = resolve(runtimeExecutable)
    if (!within(resolve(root, 'tmp'), runtimeExecutable)) throw Error('Use the named reusable isolated runtime under tmp')
    runtime = await describe(runtimeExecutable)
    const expected = exports.find(item => item.export === 'OPENCODE_WINDOWS_EXE_SHA256').value
    runtime.hashMatchesPinnedExecutable = runtime.sha256 === expected
    if (verifyRuntime && runtime.hashMatchesPinnedExecutable) runtime.reportedVersion = execFileSync(runtimeExecutable, ['--version'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 20000 }).trim()
  }
  const diff = git('diff', '--binary', '--no-ext-diff')
  const manifest = { recordedAt: new Date().toISOString(), label, branch: git('branch', '--show-current').toString().trim(), HEAD: git('rev-parse', 'HEAD').toString().trim(), status: git('status', '--short').toString(), diffStat: git('diff', '--stat').toString(), trackedDiffSha256: sha(diff), dirtyFiles, runtimeFiles, runtimeFingerprint: sha(JSON.stringify(runtimeFiles)), binaries, versions, exports, ...(baselineComparison ? { baselineComparison } : {}), ...(runtime ? { runtime } : {}), ...(actualDatabase ? { actualDatabase } : {}), boundary: 'Source values are read from actual exported constants. SQLite migrations, when supplied, are read from that isolated live database. EXE alone does not identify business code; app.asar is hashed separately. No Git mutation, credentials, user daily profile, model or supplier calls.' }
  await mkdir(output, { recursive: true })
  const target = resolve(output, `source-${label}-manifest.json`)
  await writeFile(target, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  await writeFile(resolve(output, `source-${label}.diff`), diff, { flag: 'wx' })
  return { target, runtimeFingerprint: manifest.runtimeFingerprint, sourceFiles: runtimeFiles.length, baselineComparison: baselineComparison ? { file: baselineComparison.file, baselineFileCount: baselineComparison.baselineFileCount, currentFileCount: baselineComparison.currentFileCount, differenceCount: baselineComparison.differenceCount } : undefined, binaries, versions, exports, runtime }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), label = args[0] ?? 'current'
  const named = name => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1] }
  console.log(JSON.stringify(await createAutonomySourceManifest({ label, output: named('--output'), database: named('--database'), runtimeExecutable: named('--runtime'), verifyRuntime: args.includes('--verify-runtime'), ...(named('--baseline') ? { baseline: named('--baseline') } : {}) }), null, 2))
}
