import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join, toNamespacedPath } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { RuntimeMessage } from './contracts'

type Session = { id: string; title: string; parentId?: string }
export const newId = (prefix: string) => prefix + '_' + randomUUID().replaceAll('-', '')

/** Main-owned per-binding journal. The previous managed profile is read only.
 * No extension code, config, remote URLs or tools are imported from it. */
export class NativeAgentStore {
  private readonly db: DatabaseSync
  constructor(profile: string) {
    this.db = new DatabaseSync(toNamespacedPath(join(profile, 'agent.sqlite')))
    try {
      this.db.exec(`
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, title TEXT NOT NULL, parent TEXT);
        CREATE TABLE IF NOT EXISTS messages(session TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(session,id));
        CREATE TABLE IF NOT EXISTS imports(source TEXT PRIMARY KEY);
      `)
      const legacy = join(profile, 'data', 'opencode', 'opencode.db')
      if (existsSync(legacy) && !this.db.prepare("SELECT 1 FROM imports WHERE source='legacy'").get()) this.importLegacy(legacy)
    } catch (error) { this.db.close(); throw error }
  }
  private importLegacy(path: string) {
    const source = new DatabaseSync(toNamespacedPath(path), { readOnly: true })
    try {
      source.exec('BEGIN')
      this.db.exec('BEGIN IMMEDIATE')
      const messages = source.prepare('SELECT id,data FROM message WHERE session_id=? ORDER BY time_created,id')
      const parts = source.prepare('SELECT id,data FROM part WHERE session_id=? AND message_id=? ORDER BY time_created,id')
      for (const session of source.prepare('SELECT id,title,parent_id FROM session WHERE time_archived IS NULL').iterate()) {
        this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(session.id!, session.title!, session.parent_id!)
        for (const row of messages.iterate(session.id!)) {
          const info = JSON.parse(String(row.data))
          const data = parts.all(session.id!, row.id!).map(part => ({ ...JSON.parse(String(part.data)), id: part.id }))
          this.insert(String(session.id), { id: String(row.id), role: info.role, parts: data, agent: info.agent, mode: info.mode,
            parentId: info.parentID, error: info.error, summary: info.summary === true, completed: !!info.time?.completed })
        }
      }
      this.db.exec("INSERT INTO imports VALUES('legacy'); COMMIT")
    } finally { source.close() }
  }
  list(): Session[] {
    return this.db.prepare('SELECT * FROM sessions ORDER BY rowid').all().map(row => ({ id: String(row.id), title: String(row.title), ...(row.parent ? { parentId: String(row.parent) } : {}) }))
  }
  create(input: Omit<Session, 'id'>) {
    const id = newId('ses')
    this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(id, input.title, input.parentId ?? null)
    return id
  }
  has(session: string, id: string) { return !!this.db.prepare('SELECT 1 FROM messages WHERE session=? AND id=?').get(session, id) }
  read(session: string): RuntimeMessage[] {
    return this.db.prepare('SELECT data FROM messages WHERE session=? ORDER BY rowid DESC LIMIT 200').all(session).reverse().map(row => JSON.parse(String(row.data)))
  }
  insert(session: string, message: RuntimeMessage) {
    this.db.prepare('INSERT INTO messages VALUES(?,?,?)').run(session, message.id, JSON.stringify(message))
  }
  update(session: string, message: RuntimeMessage) {
    this.db.prepare('UPDATE messages SET data=? WHERE session=? AND id=?').run(JSON.stringify(message), session, message.id)
  }
  close() { this.db.close() }
}
