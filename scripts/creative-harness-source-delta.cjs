'use strict'

// Compares recorded source manifests only. This is an audit of changed files,
// not evidence that an earlier package executed the later implementation.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output', 'creative-harness')
const beforeFile = path.resolve(root, process.argv[2] ?? 'output/creative-harness/final-source-manifest.json')
const afterFile = path.resolve(root, process.argv[3] ?? 'output/creative-harness/final-source-r10-after.json')
const output = path.resolve(root, process.argv[4] ?? 'output/creative-harness/final-repacked-PX12qK/r2-final-source-delta.json')
for (const file of [beforeFile, afterFile, output]) assert(file.startsWith(evidenceRoot + path.sep), 'Source audit files must stay in output/creative-harness.')
const relative = file => path.relative(root, file).replaceAll('\\', '/')
const read = file => {
  const bytes = fs.readFileSync(file), value = JSON.parse(bytes)
  assert(Array.isArray(value.files) && value.files.length > 0 && Number.isFinite(Date.parse(value.capturedAt)))
  assert.equal(new Set(value.files.map(row => row.path)).size, value.files.length)
  for (const row of value.files) assert(typeof row.path === 'string' && /^[a-f\d]{64}$/u.test(row.sha256))
  return { value, identity: { file: relative(file), capturedAt: value.capturedAt, sha256: createHash('sha256').update(bytes).digest('hex') } }
}
const before = read(beforeFile), after = read(afterFile)
assert(Date.parse(after.value.capturedAt) >= Date.parse(before.value.capturedAt))
assert.equal(before.value.branch, after.value.branch)
assert.equal(before.value.head, after.value.head)
const first = new Map(before.value.files.map(row => [row.path, row.sha256]))
const last = new Map(after.value.files.map(row => [row.path, row.sha256]))
const added = after.value.files.filter(row => !first.has(row.path))
const changed = after.value.files.filter(row => first.has(row.path) && first.get(row.path) !== row.sha256).map(row => ({ path: row.path, beforeSha256: first.get(row.path), afterSha256: row.sha256 }))
const removed = before.value.files.filter(row => !last.has(row.path))
const report = { status: 'Passed', generatedAt: new Date().toISOString(),
  evidenceClass: 'Comparison of post-r2 and final source snapshots. Changed native ownership, authority, recovery, transfer, archive and UI paths have separate final regressions; old package acceptance is reused only within its recorded scope.',
  before: before.identity, after: after.identity, branch: after.value.branch, head: after.value.head,
  added, changed, removed, unchanged: after.value.files.length - added.length - changed.length,
  counts: { before: first.size, after: last.size, added: added.length, changed: changed.length, removed: removed.length },
  boundary: 'A successful comparison does not mean that sources are identical or that an old App report proves changed paths.' }
fs.mkdirSync(path.dirname(output), { recursive: true })
fs.writeFileSync(output, JSON.stringify(report, null, 2))
process.stdout.write(JSON.stringify({ output, status: report.status, counts: report.counts }) + '\n')
