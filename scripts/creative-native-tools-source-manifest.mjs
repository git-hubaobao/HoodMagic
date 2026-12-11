import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = resolve(root, 'output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12')
const label = process.argv[2] ?? 'current'
if (!/^[a-z0-9-]+$/u.test(label)) throw new Error('Use a plain evidence label.')
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 32 * 1024 * 1024 })
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const files = (...args) => git('ls-files', '-z', ...args).toString('utf8').split('\0').filter(Boolean)
const describe = async path => { const bytes = await readFile(resolve(root, path)); return { path, bytes: bytes.length, sha256: sha(bytes) } }
const changed = [...new Set([...files('-m'), ...files('--others', '--exclude-standard')])].sort()
const modifiedAndUntrackedFiles = await Promise.all(changed.map(describe))
const owned = [...new Set([...files(), ...files('--others', '--exclude-standard')])].filter(path =>
  /^(?:apps\/video-tool\/src\/|packages\/.*\/src\/)/u.test(path) && !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path) && !/\/(?:test-support|__tests__)\//u.test(path)
  || /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|apps\/video-tool\/(?:package\.json|electron-builder\.yml|electron\.vite\.config\.ts)|packages\/[^/]+\/package\.json)$/u.test(path)
).sort()
const runtimeFiles = await Promise.all(owned.map(describe))
const diff = git('diff', '--binary', '--no-ext-diff')
const binaryPaths = ['apps/video-tool/release/win-unpacked/HoodMagic.exe', 'apps/video-tool/release/win-unpacked/resources/app.asar', 'apps/video-tool/release/win-unpacked/resources/creative-runtime/opencode-windows-x64.zip']
const binaries = await Promise.all(binaryPaths.map(describe))
const versions = {}
for (const [name, path] of Object.entries({ app: 'apps/video-tool/package.json', electron: 'apps/video-tool/node_modules/electron/package.json', mcpSdk: 'apps/video-tool/node_modules/@modelcontextprotocol/sdk/package.json', openCodeSdk: 'apps/video-tool/node_modules/@opencode-ai/sdk/package.json', openCodePlugin: 'apps/video-tool/node_modules/@opencode-ai/plugin/package.json' })) {
  versions[name] = JSON.parse(await readFile(resolve(root, path), 'utf8')).version
}
await mkdir(output, { recursive: true })
await writeFile(resolve(output, `source-${label}.diff`), diff)
const manifest = { recordedAt: new Date().toISOString(), branch: git('branch', '--show-current').toString().trim(), HEAD: git('rev-parse', 'HEAD').toString().trim(), nativeContractVersion: '2026-11-12.1', databaseVersion: 26, versions, trackedDiffSha256: sha(diff), modifiedAndUntrackedFiles, runtimeFiles, runtimeFingerprint: sha(JSON.stringify(runtimeFiles)), binaries, status: git('status', '--short').toString(), diffStat: git('diff', '--stat').toString(), note: 'HEAD is the baseline only. Runtime fingerprint covers current production sources/configuration, including untracked files, excluding tests and test-support. Documentation/tests have separate file hashes. No staging, commit or branch mutation.' }
await writeFile(resolve(output, `source-${label}-manifest.json`), JSON.stringify(manifest, null, 2) + '\n')
process.stdout.write(JSON.stringify({ output: `source-${label}-manifest.json`, runtimeFiles: runtimeFiles.length, runtimeFingerprint: manifest.runtimeFingerprint, binaries, versions }, null, 2) + '\n')
