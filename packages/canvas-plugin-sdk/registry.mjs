import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, lstatSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { compareVersions, requirePlugin as check, validId, definePlugin, validateManifest, exact } from './index.mjs'

const documents = ['README.md', 'CHANGELOG.md', 'LICENSE', 'TESTING.md']
const limit = 512 * 1024
export function readFile(path) {
  const stat = lstatSync(path)
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size <= limit, 'expected regular file up to 512 KiB')
  return readFileSync(path, 'utf8')
}
function declaration(src) {
  check(typeof src === 'string' && src.startsWith('export default '), 'invalid declarative entry')
  try {
    return JSON.parse(src.slice(15).trim().replace(/;$/, ''))
  } catch {
    throw new Error('only a JSON default export is permitted')
  }
}
function names(m) {
  return ['plugin.json', ...documents, m.entry.client, ...(m.entry.main ? [m.entry.main] : [])]
}
export function pack(path) {
  const m = validateManifest(JSON.parse(readFile(join(path, 'plugin.json'))))
  check(!lstatSync(join(path, 'dist')).isSymbolicLink(), 'unsafe dist')
  const files = Object.fromEntries(names(m).map((name) => [name, readFile(join(path, name))]))
  const blob = JSON.stringify({ format: 'hoodmagic.canvas.package/v1', files })
  unpack(blob)
  return blob
}
export function unpack(blob) {
  check(typeof blob === 'string' && Buffer.byteLength(blob) <= limit, 'package too large')
  const pkg = JSON.parse(blob)
  check(
    exact(pkg, ['format', 'files']) &&
      pkg.format === 'hoodmagic.canvas.package/v1' &&
      typeof pkg.files?.['plugin.json'] === 'string',
    'missing plugin.json',
  )
  const m = validateManifest(JSON.parse(pkg.files['plugin.json']))
  check(
    exact(pkg.files, names(m)) && Object.values(pkg.files).every((s) => typeof s === 'string' && s.trim()),
    'invalid package files',
  )
  const client = declaration(pkg.files[m.entry.client])
  if (m.entry.main) {
    const main = declaration(pkg.files[m.entry.main])
    check(
      exact(main, ['tools', 'generation']) && exact(client, ['nodes', 'panels', 'toolbar', 'adapters']),
      'invalid Main declaration',
    )
    return definePlugin(m, { ...client, ...main })
  }
  return definePlugin(m, client)
}
const hash = (blob) => createHash('sha256').update(blob).digest('hex')
export function pluginSummary(plugin) {
  const { id, name, description, version, permissions } = plugin.manifest
  return { id, name, description, version, permissions, nodes: plugin.nodes.map(n => n.title.zh) }
}
const verified = (row) => {
  check(hash(row.blob) === row.digest, 'package integrity failure')
  const plugin = unpack(row.blob)
  check(plugin.manifest.id === row.id, 'plugin identity mismatch')
  return plugin
}
function audit(db, id, action, status, digest) {
  const op = { operationId: randomUUID(), id, action, status, digest, date: new Date().toISOString() }
  db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').run(op.operationId, id, action, status, digest, op.date)
  return op
}
export function registry(directory, action = 'list', input) {
  const file = join(directory, 'registry.sqlite')
  if (action === 'list' && !existsSync(file)) return { plugins: [], statuses: [], audit: [] }
  mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec(
      'PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS plugins(id TEXT PRIMARY KEY,blob TEXT,digest TEXT,status TEXT,previous TEXT,priorDigest TEXT); CREATE TABLE IF NOT EXISTS audit(operationId TEXT PRIMARY KEY,id TEXT,action TEXT,status TEXT,digest TEXT,date TEXT); BEGIN IMMEDIATE',
    )
    if (action === 'list') {
      const plugins = [],
        statuses = []
      for (const row of db.prepare('SELECT * FROM plugins ORDER BY id').all()) {
        let canRollback = false
        if (row.previous) {
          try {
            verified({ id: row.id, blob: row.previous, digest: row.priorDigest })
            canRollback = true
          } catch { /* Keep a valid current installation available if its backup is corrupt. */ }
        }
        try {
          const p = verified(row)
          if (row.status === 'enabled') plugins.push(p)
          statuses.push({ ...pluginSummary(p), status: row.status, canRollback })
        } catch {
          if (row.status !== 'quarantined') {
            db.prepare("UPDATE plugins SET status='quarantined' WHERE id=?").run(row.id)
            audit(db, row.id, 'load', 'quarantined', row.digest)
          }
          statuses.push({ id: row.id, status: 'quarantined', diagnostic: 'invalid package or integrity check failed', canRollback })
        }
      }
      const history = db.prepare('SELECT * FROM audit ORDER BY rowid DESC LIMIT 100').all()
      db.exec('COMMIT')
      return { plugins, statuses, audit: history }
    }
    const pkg = ['install', 'update'].includes(action) ? unpack(input) : null
    const id = pkg?.manifest.id ?? input
    check(validId(id), 'invalid id')
    const old = db.prepare('SELECT * FROM plugins WHERE id=?').get(id)
    let digest = old?.digest,
      status = old?.status
    if (action === 'install') {
      check(!old, 'already installed')
      digest = hash(input)
      status = 'enabled'
      db.prepare('INSERT INTO plugins VALUES(?,?,?,?,NULL,NULL)').run(id, input, digest, status)
    } else {
      check(old, 'unknown installation')
      if (action === 'update') {
        if (status !== 'quarantined') {
          const before = verified(old)
          check(compareVersions(pkg.manifest.version, before.manifest.version) > 0, 'not a newer version')
          for (const node of before.nodes) {
            const next = pkg.nodes.find((n) => n.id === node.id)
            check(
              next &&
                next.schemaVersion >= node.schemaVersion &&
                next.schema.properties.text.maxLength >= node.schema.properties.text.maxLength &&
                JSON.stringify(next.migrations.slice(0, node.migrations.length)) === JSON.stringify(node.migrations),
              'incompatible node migration',
            )
          }
        } else status = 'disabled'
        digest = hash(input)
        db.prepare('UPDATE plugins SET previous=blob,priorDigest=digest,blob=?,digest=?,status=? WHERE id=?').run(
          input,
          digest,
          status,
          id,
        )
      } else if (action === 'rollback') {
        check(old.previous, 'no previous package')
        verified({ id, blob: old.previous, digest: old.priorDigest })
        digest = old.priorDigest
        if (status === 'quarantined') status = 'disabled'
        db.prepare(
          'UPDATE plugins SET blob=previous,digest=priorDigest,previous=NULL,priorDigest=NULL,status=? WHERE id=?',
        ).run(status, id)
      } else if (action === 'uninstall') {
        db.prepare('DELETE FROM plugins WHERE id=?').run(id)
        status = 'uninstalled'
      } else {
        check(action === 'enable' || action === 'disable', 'invalid action')
        verified(old)
        status = action === 'enable' ? 'enabled' : 'disabled'
        db.prepare('UPDATE plugins SET status=? WHERE id=?').run(status, id)
      }
    }
    const result = audit(db, id, action, status, digest)
    db.exec('COMMIT')
    return result
  } finally {
    db.close()
  }
}
