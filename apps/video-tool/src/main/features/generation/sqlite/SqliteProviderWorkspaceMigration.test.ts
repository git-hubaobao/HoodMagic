import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { SqliteChatAudioCatalog } from '../../../workbench/chatAudio/SqliteChatAudioCatalog'
import { CHAT_AUDIO_SCHEMA_V13_SQL, CHAT_AUDIO_SCHEMA_V13_MIGRATION } from '../../../workbench/chatAudio/SqliteChatAudioSchema'
import { migrateGenerationDatabaseLifecycle } from './SqliteGenerationDatabaseLifecycle'
import { createGenerationDatabaseMigrationPlan } from './SqliteGenerationMigrationPlan'
import { PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION } from './SqliteProviderWorkspaceMigration'
import {
  GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V1_SQL, GENERATION_DATABASE_SCHEMA_VERSION, migrateGenerationDatabase,
} from './SqliteGenerationSchema'

const now = '2026-10-16T14:00:00.000Z'
const v13FileChecksum = '4caa2cbdf0b07010330fab34c931c5ce80b4c73fe045939be6a7b860d0d2ed01'
const v13Checksum = 'e8e8fb996201c25d01e0c7385eda9f407b6ef62e99595eab46cb277e868d3221'
const plan = createGenerationDatabaseMigrationPlan({
  applicationId: GENERATION_DATABASE_APPLICATION_ID,
  initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
  initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL,
  version: 18,
})
const legacyDraft = {
  version: 1, mode: 'music',
  speech: { prompt: 'Saved speech draft', modelConfigId: 'old-speech', references: [], lyrics: '', instrumental: false, musicInputMode: 'description', speechInstruction: '' },
  music: { prompt: 'Saved music draft', modelConfigId: 'old-music', references: [], lyrics: 'Keep this lyric', instrumental: true, musicInputMode: 'lyrics', speechInstruction: '' },
}
const oldSoundSnapshot = {
  version: 3, prompt: 'Historical sound speech', audioIntent: 'sound',
  modelConfigId: 'legacy-sound-model', references: [],
  audioContent: { modePrompts: { speech: 'Dormant speech', sound: 'Dormant sound' } },
}
const insertRun = (db: DatabaseSync, id: string, scope: string, node: string, snapshot: unknown) => {
  db.prepare(`INSERT INTO generation_runs (
    id,workflow_id,node_id,media_kind,status,revision,submission_sequence,event_sequence,
    command_id,command_fingerprint,input_snapshot_json,configuration_snapshot_json,
    submitted_by,expected_node_revision,accepted_at,updated_at,completed_at,purpose
  ) VALUES (?,?,?,'audio','succeeded',6,1,0,?,?,?,'{}','user',0,?,?,?,'generation')`)
    .run(id, scope, node, id + '-command', id + '-fingerprint', JSON.stringify(snapshot), now, now, now)
}
const insertMessage = (db: DatabaseSync, mode: string) => {
  const id = 'message-' + mode, runId = 'run-' + mode
  insertRun(db, runId, 'chat-scope', id, { version: 4, prompt: 'Saved ' + mode, creation: { intent: mode }, references: [] })
  db.prepare(`INSERT INTO chat_audio_messages (
    id,workspace_item_id,execution_scope_id,first_run_id,revision,mode,prompt,lyrics,created_at,updated_at
  ) VALUES (?,'chat-workspace','chat-scope',?,2,?,?,?,?,?)`)
    .run(id, runId, mode, 'Saved ' + mode, mode === 'music' ? 'Saved lyric' : '', now, now)
}
const fixture = (foreignKeys = true) => {
  const root = resolve(process.cwd(), '..', '..', 'tmp')
  mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(join(root, 'provider-workspace-v17-'))
  const databasePath = join(directory, 'generation.sqlite')
  const db = new DatabaseSync(databasePath)
  migrateGenerationDatabaseLifecycle(db, {
    ...plan, version: 17, migrations: plan.migrations.filter(m => m.version <= 17),
  }, now)
  db.exec('PRAGMA foreign_keys=' + (foreignKeys ? 'ON' : 'OFF'))
  db.prepare('INSERT INTO workflows(id,created_at,updated_at) VALUES(?,?,?)').run('chat-scope', now, now)
  db.prepare('INSERT INTO workflows(id,created_at,updated_at) VALUES(?,?,?)').run('legacy-canvas', now, now)
  db.prepare("INSERT INTO generation_execution_scopes(id,kind,workspace_item_id,created_at) VALUES('chat-scope','chat','chat-workspace',?)").run(now)
  db.prepare('INSERT INTO chat_audio_drafts VALUES(?,?,?,?,?)').run('chat-workspace', 'chat-scope', 7, JSON.stringify(legacyDraft), now)
  insertMessage(db, 'speech'); insertMessage(db, 'music')
  insertRun(db, 'legacy-sound', 'legacy-canvas', 'legacy-audio-node', oldSoundSnapshot)
  db.prepare(`INSERT INTO artifacts (
    id,workflow_id,run_id,node_id,media_kind,role,output_index,is_primary,availability,
    locator_kind,locator_value,content_identity,metadata_json,created_at,origin
  ) VALUES ('legacy-audio','legacy-canvas','legacy-sound','legacy-audio-node','audio','audio',0,1,
    'available','controlled_local','hoodmagic-media://artifact/legacy-audio',?,'{"mimeType":"audio/mpeg"}',?,'provider_generation')`)
    .run('sha256:' + 'a'.repeat(64), now)
  db.prepare('INSERT INTO run_artifact_refs VALUES(?,?,?,?,0)').run('legacy-sound', 'legacy-audio', 'legacy-canvas', 'legacy-audio-node')
  return { db, databasePath }
}
const snapshot = (db: DatabaseSync) => Object.fromEntries([
  'generation_runs', 'chat_audio_messages', 'chat_audio_drafts', 'generation_execution_scopes', 'run_artifact_refs',
].map(table => [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY 1').all().map(row =>
  table === 'generation_execution_scopes' ? { book_id: null, ...row } : row,
)]))

describe('provider workspace V17 populated database migration', () => {
  it('keeps the original applied V13 SQL and checksum immutable', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/main/workbench/chatAudio/SqliteChatAudioSchema.ts'))
    expect(createHash('sha256').update(source).digest('hex')).toBe(v13FileChecksum)
    expect(createHash('sha256').update(CHAT_AUDIO_SCHEMA_V13_SQL).digest('hex')).toBe(v13Checksum)
    expect(CHAT_AUDIO_SCHEMA_V13_MIGRATION.checksum).toBe(v13Checksum)
    expect(PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION.version).toBe(18)
  })

  it.each([true, false])('preserves speech/music, legacy sound history, ownership, drafts and restart with foreign keys=%s', foreignKeys => {
    const f = fixture(foreignKeys)
    try {
      const before = snapshot(f.db)
      const applied = f.db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()
      migrateGenerationDatabase(f.db, now)
      expect(snapshot(f.db)).toEqual(before)
      expect(f.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: GENERATION_DATABASE_SCHEMA_VERSION })
      expect(f.db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: foreignKeys ? 1 : 0 })
      expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      expect(f.db.prepare('SELECT * FROM schema_migrations WHERE version<=17 ORDER BY version').all()).toEqual(applied)
      expect(f.db.prepare("SELECT associated_artifacts_json,media_kind FROM artifacts WHERE id='legacy-audio'").get())
        .toEqual({ associated_artifacts_json: null, media_kind: 'audio' })
      const catalog = new SqliteChatAudioCatalog(f.db, () => now)
      expect(catalog.message('chat-workspace', 'message-speech')?.mode).toBe('speech')
      expect(catalog.message('chat-workspace', 'message-music')?.mode).toBe('music')
      expect(catalog.state('chat-workspace')?.draft).toMatchObject({
        revision: 7, draft: { version: 2, mode: 'music', speech: legacyDraft.speech, music: legacyDraft.music,
          video_to_sound: { prompt: '', modelConfigId: null }, text_to_sound: { prompt: '', modelConfigId: null } },
      })
      // Historical sound stays historical data, not the new video operation.
      expect(JSON.parse(String(f.db.prepare("SELECT input_snapshot_json FROM generation_runs WHERE id='legacy-sound'").get()?.input_snapshot_json)))
        .toEqual(oldSoundSnapshot)
      f.db.close()
      const reopened = new DatabaseSync(f.databasePath)
      try {
        migrateGenerationDatabase(reopened, now)
        expect(snapshot(reopened)).toEqual(before)
        expect(reopened.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get()).toEqual({ total: GENERATION_DATABASE_SCHEMA_VERSION })
        expect(reopened.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
      } finally { reopened.close() }
    } finally { if (f.db.isOpen) f.db.close() }
  })

  it('accepts new modes and companion JSON without relaxing primary media ownership', () => {
    const f = fixture(true)
    try {
      expect(() => f.db.exec("UPDATE chat_audio_messages SET mode='video_to_sound' WHERE id='message-speech'")).toThrow(/CHECK/u)
      migrateGenerationDatabase(f.db, now)
      insertMessage(f.db, 'video_to_sound'); insertMessage(f.db, 'text_to_sound')
      const catalog = new SqliteChatAudioCatalog(f.db, () => now)
      expect(catalog.message('chat-workspace', 'message-video_to_sound')?.mode).toBe('video_to_sound')
      expect(catalog.message('chat-workspace', 'message-text_to_sound')?.mode).toBe('text_to_sound')
      const associated = [{
        version: 1, id: 'audio-video-' + 'b'.repeat(48), parentArtifactId: 'legacy-audio',
        runId: 'legacy-sound', workflowId: 'legacy-canvas', nodeId: 'legacy-audio-node',
        mediaKind: 'video', role: 'soundtrack_video', availability: 'available', createdAt: now,
        locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-video-' + 'b'.repeat(48) },
        contentIdentity: 'sha256:' + 'c'.repeat(64),
        metadata: { mimeType: 'video/mp4', sha256: 'c'.repeat(64), sizeBytes: 512, storage: 'managed_local' },
      }]
      f.db.prepare("UPDATE artifacts SET associated_artifacts_json=? WHERE id='legacy-audio'").run(JSON.stringify(associated))
      expect(() => f.db.prepare("UPDATE artifacts SET associated_artifacts_json=? WHERE id='legacy-audio'").run('{broken')).toThrow(/CHECK/u)
      expect(() => f.db.exec("UPDATE artifacts SET media_kind='video' WHERE id='legacy-audio'")).toThrow(/FOREIGN KEY/u)
      expect(() => f.db.exec("UPDATE chat_audio_messages SET mode='sound' WHERE id='message-speech'")).toThrow(/CHECK/u)
      f.db.close()
      const reopened = new DatabaseSync(f.databasePath)
      try {
        migrateGenerationDatabase(reopened, now)
        const row = reopened.prepare("SELECT media_kind,associated_artifacts_json FROM artifacts WHERE id='legacy-audio'").get()!
        expect(row.media_kind).toBe('audio')
        expect(JSON.parse(String(row.associated_artifacts_json))).toEqual(associated)
        expect(reopened.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      } finally { reopened.close() }
    } finally { if (f.db.isOpen) f.db.close() }
  })

  it('rolls back the table replacement and companion column together on failure', () => {
    const f = fixture(true)
    try {
      const before = snapshot(f.db)
      const schema = f.db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY name').all()
      const failingPlan = { ...plan, migrations: plan.migrations.map(m => m.version === 18
        ? { ...m, apply: () => { throw new Error('injected provider-workspace migration failure') } } : m) }
      expect(() => migrateGenerationDatabaseLifecycle(f.db, failingPlan, now)).toThrow('injected provider-workspace')
      expect(f.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 17 })
      expect(snapshot(f.db)).toEqual(before)
      expect(f.db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY name').all()).toEqual(schema)
      expect(f.db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
      migrateGenerationDatabase(f.db, now)
      expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally { f.db.close() }
  })
})
