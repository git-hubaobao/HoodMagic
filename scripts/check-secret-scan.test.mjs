import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { scanTrackedTextFiles, validateSecretScanAllowlist } from './check-secret-scan.mjs'

const temporaryDirectories = []

const temporaryRepository = async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'hoodmagic-secret-scan-'))
  temporaryDirectories.push(directory)
  return directory
}

const writeRepositoryFile = async (root, relativePath, contents) => {
  const target = path.join(root, relativePath)
  await import('node:fs/promises').then(({ mkdir }) => mkdir(path.dirname(target), { recursive: true }))
  await writeFile(target, contents)
}

test.afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })))
})

test('finds only high-confidence credentials without reporting their values', async () => {
  const root = await temporaryRepository()
  const githubToken = ['ghp', 'A'.repeat(36)].join('_')
  const openAiKey = ['sk', 'B'.repeat(24)].join('-')
  await writeRepositoryFile(root, 'src/safe.ts', "const apiKey = 'test-provider-key'\n")
  await writeRepositoryFile(root, 'src/leaked.ts', `const github = '${githubToken}'\nconst openai = '${openAiKey}'\n`)

  const report = await scanTrackedTextFiles({
    root,
    paths: ['src/safe.ts', 'src/leaked.ts'],
    allowlist: { schemaVersion: 1, entries: [] },
  })

  assert.deepEqual(report.findings, [
    { path: 'src/leaked.ts', line: 1, rule: 'github_token' },
    { path: 'src/leaked.ts', line: 2, rule: 'openai_api_key' },
  ])
  assert.doesNotMatch(JSON.stringify(report), /ghp_|sk-B/u)
})

test('permits an exact documented fixture only when its hash, path, line, and rule match', async () => {
  const root = await temporaryRepository()
  const token = ['glpat', 'C'.repeat(24)].join('-')
  const line = `const fixture = '${token}'`
  await writeRepositoryFile(root, 'fixtures/contract.ts', `${line}\n`)
  const allowlist = {
    schemaVersion: 1,
    entries: [
      {
        id: 'contract-fixture-token',
        path: 'fixtures/contract.ts',
        line: 1,
        rule: 'gitlab_token',
        sha256: createHash('sha256').update(line).digest('hex'),
        reason: 'Deliberate deterministic contract-fixture token.',
      },
    ],
  }

  const accepted = await scanTrackedTextFiles({ root, paths: ['fixtures/contract.ts'], allowlist })
  assert.deepEqual(accepted.findings, [])
  assert.deepEqual(accepted.staleAllowlistEntries, [])

  await writeRepositoryFile(root, 'fixtures/contract.ts', `${line} changed\n`)
  const changed = await scanTrackedTextFiles({ root, paths: ['fixtures/contract.ts'], allowlist })
  assert.deepEqual(changed.findings, [{ path: 'fixtures/contract.ts', line: 1, rule: 'gitlab_token' }])
  assert.deepEqual(changed.staleAllowlistEntries, ['contract-fixture-token'])
})

test('rejects malformed or unused allowlist entries and ignores binary files', async () => {
  assert.throws(
    () => validateSecretScanAllowlist({ schemaVersion: 1, entries: [{ id: 'bad', path: '../x', line: 1 }] }),
    /Unknown secret scan rule/u,
  )
  const root = await temporaryRepository()
  await writeRepositoryFile(root, 'assets/blob.bin', Buffer.from([0, 1, 2, 3]))
  const report = await scanTrackedTextFiles({
    root,
    paths: ['assets/blob.bin'],
    allowlist: {
      schemaVersion: 1,
      entries: [
        {
          id: 'unused-allowance',
          path: 'assets/blob.bin',
          line: 1,
          rule: 'github_token',
          sha256: 'a'.repeat(64),
          reason: 'This intentionally proves stale entries fail.',
        },
      ],
    },
  })
  assert.equal(report.summary.skippedBinaryFiles, 1)
  assert.deepEqual(report.staleAllowlistEntries, ['unused-allowance'])
})

test('skips files deleted from the current worktree without skipping existing files', async () => {
  const root = await temporaryRepository()
  await writeRepositoryFile(root, 'src/current.ts', "const apiKey = 'test-provider-key'\n")

  const report = await scanTrackedTextFiles({
    root,
    paths: ['src/current.ts', 'src/deleted.ts'],
    allowlist: { schemaVersion: 1, entries: [] },
  })

  assert.equal(report.summary.worktreeFiles, 2)
  assert.equal(report.summary.scannedTextFiles, 1)
  assert.equal(report.summary.skippedMissingFiles, 1)
  assert.deepEqual(report.skippedMissingFiles, ['src/deleted.ts'])
  assert.deepEqual(report.findings, [])
})
