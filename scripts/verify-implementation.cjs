#!/usr/bin/env node
'use strict'

// A reproducible, UTF-8 evidence runner. It never edits source, user profiles, or Git state.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const root = path.resolve(__dirname, '..')
const [label, mode, ...extra] = process.argv.slice(2)
if (!label || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(label)) throw new Error('Choose an evidence label using letters, numbers and hyphens.')
const commands = {
  typecheck: ['run', 'typecheck'],
  'app-typecheck': ['--filter', 'video-tool', 'typecheck'],
  test: ['run', 'test'],
  'app-test': ['--filter', 'video-tool', 'exec', 'vitest', 'run'],
  'storage-test': ['--filter', '@hoodmagic/storage', 'exec', 'vitest', 'run'],
  'generation-test': ['--filter', '@hoodmagic/generation-core', 'exec', 'vitest', 'run'],
  'video-test': ['--filter', '@hoodmagic/video-core', 'exec', 'vitest', 'run'],
  build: ['run', 'build'],
  check: ['run', 'check'],
  'workspace-test': ['run', 'test:workspace'],
  'package-windows': ['run', 'package-windows'],
}
if (!commands[mode]) throw new Error('Unknown verification command.')
if (extra.some((arg) => !/^[a-zA-Z0-9_./:=@-]+$/.test(arg))) throw new Error('Verification arguments must be plain paths or flags, not shell expressions.')
const args = [...commands[mode], ...extra]
const base = path.join(root, 'output', 'verification')
fs.mkdirSync(base, { recursive: true })
const logPath = path.join(base, `${label}.log`)
const resultPath = path.join(base, `${label}.json`)
// Never silently replace an earlier failure or successful evidence run.
if (fs.existsSync(logPath) || fs.existsSync(resultPath)) throw new Error('That evidence label already exists; choose a new one.')
const git = (args) => cp.execFileSync('git', args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })
const productFingerprint = () => {
  const hash = crypto.createHash('sha256')
  const names = [...new Set(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).toString('utf8').split('\0').filter(Boolean))].sort()
  for (const name of names) {
    if (!/^(?:apps\/|packages\/|scripts\/|[^/]+\.(?:json|ya?ml|cjs|mjs))/.test(name)) continue
    const file = path.join(root, name)
    hash.update(name)
    if (fs.existsSync(file) && fs.lstatSync(file).isFile()) hash.update(fs.readFileSync(file))
    else hash.update('<absent>')
  }
  return hash.digest('hex')
}
const hash = crypto.createHash('sha256')
hash.update(git(['diff', '--binary', 'HEAD']))
const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']).toString('utf8').split('\0').filter(Boolean).sort()
for (const name of untracked) { hash.update(name); const file = path.join(root, name); if (fs.lstatSync(file).isFile()) hash.update(fs.readFileSync(file)) }
const started = Date.now()
const evidence = { label, command: ['pnpm', ...args], cwd: root, startedAt: new Date(started).toISOString(), node: process.version, head: git(['rev-parse', 'HEAD']).toString('utf8').trim(), worktreeSha256: hash.digest('hex'), productSha256: productFingerprint(), log: path.relative(root, logPath) }
const fd = fs.openSync(logPath, 'wx')
fs.writeSync(fd, `${JSON.stringify(evidence)}\n\n`)
const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }
const child = process.platform === 'win32'
  ? cp.spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `pnpm ${args.join(' ')}`], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  : cp.spawn('pnpm', args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
let spawnError
// Keep the durable complete log while exposing real progress to the operation receipt.
const append = (bytes) => { fs.writeSync(fd, bytes); process.stdout.write(bytes) }
child.stdout.on('data', append)
child.stderr.on('data', append)
child.on('error', (error) => { spawnError = error.message; append(Buffer.from(`\n${error.message}\n`)) })
child.on('close', (code, signal) => {
  fs.fsyncSync(fd); fs.closeSync(fd)
  const productSha256After = productFingerprint()
  const result = { ...evidence, finishedAt: new Date().toISOString(), durationMs: Date.now() - started, exitCode: code, signal, productSha256After, sourceUnchanged: evidence.productSha256 === productSha256After, ...(spawnError ? { error: spawnError } : {}) }
  fs.writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx', encoding: 'utf8' })
  console.log(`\nEVIDENCE ${JSON.stringify(result)}`)
  process.exitCode = code === 0 && !spawnError ? 0 : code || 1
})
