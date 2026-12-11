import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(import.meta.url)
const verifier = require(join(appRoot, 'scripts', 'verify-sqlite-runtime.cjs')) as {
  SQLITE_SMOKE_PROGRAM: string
  assertSqliteEvidence: (evidence: unknown) => unknown
}

const validEvidence = {
  versions: {
    electron: '41.2.1',
    node: '24.14.1',
    sqlite: '3.51.2',
  },
  journalMode: 'wal',
  foreignKeys: 1,
  integrity: 'ok',
  casChanges: 1,
  uniqueConstraint: 'ERR_SQLITE_ERROR',
  backupPages: 5,
  copiedRevision: 2,
  copiedIntegrity: 'ok',
}

describe('Windows built-in SQLite packaging', () => {
  it('runs the packaged SQLite smoke from the Windows afterPack gate', () => {
    const afterPack = readFileSync(join(appRoot, 'scripts', 'after-pack.cjs'), 'utf8')

    expect(afterPack).toContain("require('./verify-sqlite-runtime.cjs')")
    expect(afterPack).toContain('verifySqliteRuntime(exePath)')
  })

  it('exercises the required packaged runtime capabilities', () => {
    expect(verifier.SQLITE_SMOKE_PROGRAM).toContain("require('node:sqlite')")
    expect(verifier.SQLITE_SMOKE_PROGRAM).toContain('PRAGMA journal_mode=WAL')
    expect(verifier.SQLITE_SMOKE_PROGRAM).toContain('PRAGMA foreign_keys=ON')
    expect(verifier.SQLITE_SMOKE_PROGRAM).toContain('UNIQUE(provider, account_id, task_id)')
    expect(verifier.SQLITE_SMOKE_PROGRAM).toContain('WHERE id = ? AND revision = ?')
    expect(verifier.SQLITE_SMOKE_PROGRAM).toContain('await backup(')
    expect(verifier.SQLITE_SMOKE_PROGRAM).toContain('PRAGMA integrity_check')
  })

  it('accepts complete evidence from the packaged runtime', () => {
    expect(verifier.assertSqliteEvidence(validEvidence)).toBe(validEvidence)
  })

  it.each([
    ['missing Electron version', { versions: { ...validEvidence.versions, electron: undefined } }],
    ['disabled WAL', { journalMode: 'delete' }],
    ['disabled foreign keys', { foreignKeys: 0 }],
    ['failed integrity', { integrity: 'corrupt' }],
    ['failed CAS', { casChanges: 0 }],
    ['missing unique constraint', { uniqueConstraint: 'missing' }],
    ['empty backup', { backupPages: 0 }],
    ['stale backup', { copiedRevision: 1 }],
    ['corrupt backup', { copiedIntegrity: 'corrupt' }],
  ])('rejects %s evidence', (_case, override) => {
    const evidence = {
      ...validEvidence,
      ...override,
      versions: {
        ...validEvidence.versions,
        ...('versions' in override ? override.versions : {}),
      },
    }

    expect(() => verifier.assertSqliteEvidence(evidence)).toThrow(/Packaged SQLite smoke invariants failed/u)
  })
})
