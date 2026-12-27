import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { LegacyToolSummary } from '../../../shared/creative/legacyMigration'
import { ordinaryPath } from './LegacyAccess'
import { legacyProse } from './LegacyHistory'

// This is a read-only inventory for the selected old profile. A row is not a
// project binding. Only the selected project's verified capture can create one.
const queries = {
  storyboard: ['storyboard_books', 'title', '(SELECT COUNT(*) FROM storyboard_rows r WHERE r.book_id = s.id AND r.deleted_at IS NULL)'],
  director: ['director_scenes', 'title', 'shot_count'],
  animation: ['animation_documents', "json_extract(content_json, '$.title')", "json_extract(content_json, '$.frameCount')"],
} as const
const limit = 100
function record(title: unknown, revision: unknown, units: unknown) {
  if (typeof title !== 'string' || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
      typeof units !== 'number' || !Number.isSafeInteger(units) || units < 0) throw new Error('Invalid tool record.')
  return { title: legacyProse(title).slice(0, 160), revision, units }
}
export type ToolGrant = {kind: LegacyToolSummary['kind']; id: string; revision: number; title: string; stamp: string}
export type ToolGrants = Map<string,ToolGrant>
export const toolStamp = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function issue(grants: ToolGrants, kind: ToolGrant['kind'], id: unknown, summary: ReturnType<typeof record>, stamp: string) {
  if (typeof id !== 'string' || !id || legacyProse(id) !== id || !/^[a-zA-Z0-9_.:-]{1,256}$/u.test(id)) return summary
  const token = randomUUID()
  grants.set(token,{ kind, id, revision:summary.revision, title:summary.title, stamp })
  return {...summary, token, suffix: id.slice(-8)}
}
export function sourceTools(db: DatabaseSync, grants: ToolGrants) {
  const result: LegacyToolSummary[] = []
  for (const kind of Object.keys(queries) as (keyof typeof queries)[]) {
    const [table, title, units] = queries[kind]
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table)) continue
    let count = 0
    try {
      count = Number(db.prepare('SELECT COUNT(*) AS n FROM ' + table + ' WHERE deleted_at IS NULL').get()?.n)
      if (!count) continue
      const rows = db.prepare('SELECT id, updated_at, ' + title + ' AS label, revision, ' + units + ' AS units FROM ' + table +
        ' s WHERE deleted_at IS NULL ORDER BY updated_at DESC, id LIMIT ?').all(limit)
      result.push({ kind, count, records: rows.map(r => issue(grants,kind,r.id,record(r.label, r.revision, r.units),toolStamp(r.updated_at))) })
    } catch { result.push({ kind, count, records: [], unreadable: true }) }
  }
  return result
}
export async function editIndex(profile: string) {
  const folder = join(profile, 'edit-projects'), file = join(folder, 'projects.json')
  await ordinaryPath(folder, true)
  if ((await ordinaryPath(file)).size > 128 * 1024 ** 2) throw new Error('Edit index too large.')
  const store = JSON.parse(await readFile(file, 'utf8'))
  if (store?.version !== 1 || !Array.isArray(store.projects)) throw new Error('Unsupported edit store.')
  return store.projects as import('../../../shared/ipc/editProjects').EditProject[]
}
export async function sourceEdits(profile: string, grants: ToolGrants): Promise<LegacyToolSummary | undefined> {
  let count = 0
  try {
    const projects = await editIndex(profile)
    count = projects.length
    if (!count) return
    const records = []
    for (const p of projects.slice(0, limit)) {
      if (!Array.isArray(p?.sequence?.tracks)) throw new Error('Incomplete edit project.')
      records.push(issue(grants,'editing',p.id,record(p.name, p.revision, p.sequence.tracks.length),toolStamp(p)))
    }
    return { kind:'editing', count, records }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
    return { kind:'editing', count, records:[], unreadable:true }
  }
}
