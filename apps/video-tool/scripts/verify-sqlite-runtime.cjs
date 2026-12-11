const { spawnSync } = require('node:child_process')

const SQLITE_SMOKE_PROGRAM = `
(async () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const { DatabaseSync, backup } = require('node:sqlite')
  const base = path.join(os.tmpdir(), 'hoodmagic-packaged-sqlite-' + process.pid)
  const sourcePath = base + '-source.db'
  const backupPath = base + '-backup.db'
  const removeDatabase = (databasePath) => {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(databasePath + suffix)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
    }
  }

  try {
    const database = new DatabaseSync(sourcePath)
    const journal = database.prepare('PRAGMA journal_mode=WAL').get()
    database.exec(
      'PRAGMA foreign_keys=ON;' +
      'CREATE TABLE runs(id TEXT PRIMARY KEY, revision INTEGER NOT NULL);' +
      'CREATE TABLE bindings(' +
        'provider TEXT NOT NULL,' +
        'account_id TEXT NOT NULL,' +
        'task_id TEXT NOT NULL,' +
        'run_id TEXT NOT NULL REFERENCES runs(id),' +
        'UNIQUE(provider, account_id, task_id)' +
      ');'
    )
    database.prepare('INSERT INTO runs VALUES(?, ?)').run('run-1', 1)
    database.prepare('INSERT INTO bindings VALUES(?, ?, ?, ?)').run('p', 'a', 't', 'run-1')
    const cas = database
      .prepare('UPDATE runs SET revision = revision + 1 WHERE id = ? AND revision = ?')
      .run('run-1', 1)
    let uniqueConstraint = 'missing'
    try {
      database.prepare('INSERT INTO bindings VALUES(?, ?, ?, ?)').run('p', 'a', 't', 'run-1')
    } catch (error) {
      uniqueConstraint = error?.code ?? 'unknown'
    }
    const foreignKeys = database.prepare('PRAGMA foreign_keys').get()
    const integrity = database.prepare('PRAGMA integrity_check').get()
    const pages = await backup(database, backupPath, { rate: 1 })
    database.close()

    const copy = new DatabaseSync(backupPath, { readOnly: true })
    const copiedRow = copy.prepare('SELECT revision FROM runs WHERE id = ?').get('run-1')
    const copiedIntegrity = copy.prepare('PRAGMA integrity_check').get()
    copy.close()

    console.log(JSON.stringify({
      versions: {
        electron: process.versions.electron,
        node: process.versions.node,
        sqlite: process.versions.sqlite
      },
      journalMode: journal?.journal_mode,
      foreignKeys: foreignKeys?.foreign_keys,
      integrity: integrity?.integrity_check,
      casChanges: Number(cas.changes),
      uniqueConstraint,
      backupPages: pages,
      copiedRevision: copiedRow?.revision,
      copiedIntegrity: copiedIntegrity?.integrity_check
    }))
  } finally {
    removeDatabase(sourcePath)
    removeDatabase(backupPath)
  }
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
`

function assertSqliteEvidence(evidence) {
  const valid =
    typeof evidence?.versions?.electron === 'string' &&
    typeof evidence.versions.node === 'string' &&
    typeof evidence.versions.sqlite === 'string' &&
    evidence.journalMode === 'wal' &&
    evidence.foreignKeys === 1 &&
    evidence.integrity === 'ok' &&
    evidence.casChanges === 1 &&
    evidence.uniqueConstraint === 'ERR_SQLITE_ERROR' &&
    Number.isInteger(evidence.backupPages) &&
    evidence.backupPages > 0 &&
    evidence.copiedRevision === 2 &&
    evidence.copiedIntegrity === 'ok'
  if (!valid) {
    throw new Error(`Packaged SQLite smoke invariants failed: ${JSON.stringify(evidence)}`)
  }
  return evidence
}

function verifySqliteRuntime(executablePath) {
  const result = spawnSync(executablePath, ['-e', SQLITE_SMOKE_PROGRAM], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
    },
    stdio: 'pipe',
    timeout: 30_000,
    windowsHide: true,
  })

  if (result.error) {
    throw new Error(`Packaged SQLite smoke could not start: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(
      `Packaged SQLite smoke failed with exit ${result.status}: ` +
        `${result.stderr || result.stdout || 'no diagnostic output'}`,
    )
  }

  const output = result.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1)
  let evidence
  try {
    evidence = JSON.parse(output)
  } catch {
    throw new Error(`Packaged SQLite smoke returned invalid evidence: ${output || '<empty>'}`)
  }

  return assertSqliteEvidence(evidence)
}

if (require.main === module) {
  const executablePath = process.argv[2]
  if (!executablePath) {
    throw new Error('Usage: node verify-sqlite-runtime.cjs <packaged-electron-executable>')
  }
  console.log(JSON.stringify(verifySqliteRuntime(executablePath), null, 2))
}

module.exports = { SQLITE_SMOKE_PROGRAM, assertSqliteEvidence, verifySqliteRuntime }
