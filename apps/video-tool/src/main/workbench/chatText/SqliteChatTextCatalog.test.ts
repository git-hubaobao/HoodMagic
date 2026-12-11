import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CHAT_TEXT_SCHEMA_SQL } from './SqliteChatTextSchema'
import { SqliteChatTextCatalog } from './SqliteChatTextCatalog'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
function fixture(path = ':memory:') {
  const db = new DatabaseSync(path); db.exec('PRAGMA foreign_keys=ON'); db.exec(CHAT_TEXT_SCHEMA_SQL)
  cleanup.push(() => db.close())
  const catalog = new SqliteChatTextCatalog(db, () => '2026-11-07T00:00:00.000Z')
  const tx = <T>(action: () => T) => { db.exec('BEGIN IMMEDIATE'); try { const result = action(); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error } }
  return { db, catalog, tx }
}
describe('native Chat text persistence', () => {
  it('saves independent drafts/messages/versions without any Canvas or workflow table', () => {
    const f = fixture()
    f.tx(() => f.catalog.saveDraft({ operationId: 'draft-a', workspaceItemId: 'chat-a', expectedRevision: 0, text: '你好文案', modelConfigId: null }))
    expect(f.catalog.draft('chat-b').text).toBe('')
    const message = f.tx(() => f.catalog.write({ operationId: 'write-a', workspaceItemId: 'chat-a', expectedRevision: 0, role: 'assistant', text: '可编辑交付', provenance: { sessionId: 'session-a', operationId: 'write-a' } }))
    const edited = f.tx(() => f.catalog.write({ operationId: 'edit-a', workspaceItemId: 'chat-a', messageId: message.id, expectedRevision: 1, role: 'assistant', text: '人工修改' }))
    expect(edited.revision).toBe(2)
    expect(f.catalog.versions({ workspaceItemId: 'chat-a', messageId: message.id }).map(item => item.text)).toEqual(['人工修改', '可编辑交付'])
    const restored = f.tx(() => f.catalog.restore({ operationId: 'restore-a', workspaceItemId: 'chat-a', messageId: message.id, expectedRevision: 2, sourceRevision: 1 }))
    expect(restored).toMatchObject({ revision: 3, text: '可编辑交付' })
    expect(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%canvas%' OR name LIKE '%workflow%')").all()).toEqual([])
  })
  it('replays one operation but keeps two same-session writes distinct and rejects input substitution', () => {
    const f = fixture(), request = { operationId: 'op-one', workspaceItemId: 'chat-a', expectedRevision: 0, role: 'assistant' as const, text: '第一条' }
    const first = f.tx(() => f.catalog.write(request))
    expect(f.tx(() => f.catalog.write(request))).toEqual(first)
    const second = f.tx(() => f.catalog.write({ ...request, operationId: 'op-two' }))
    expect(second.id).not.toBe(first.id)
    expect(f.catalog.messages({ workspaceItemId: 'chat-a' }).total).toBe(2)
    expect(() => f.tx(() => f.catalog.write({ ...request, text: 'changed' }))).toThrow('different input')
    expect(() => f.tx(() => f.catalog.write({ ...request, operationId: 'move-message', workspaceItemId: 'chat-b', messageId: first.id }))).toThrow('another Chat')
  })
  it('preserves a human edit on stale Agent writes and rolls back partial publication', () => {
    const f = fixture(), first = f.tx(() => f.catalog.write({ operationId: 'first', workspaceItemId: 'chat', expectedRevision: 0, role: 'assistant', text: 'old' }))
    f.tx(() => f.catalog.write({ operationId: 'human', workspaceItemId: 'chat', messageId: first.id, expectedRevision: 1, role: 'assistant', text: 'human latest' }))
    expect(() => f.tx(() => f.catalog.write({ operationId: 'stale', workspaceItemId: 'chat', messageId: first.id, expectedRevision: 1, role: 'assistant', text: 'agent stale' }))).toThrow('changed')
    expect(() => f.tx(() => { f.catalog.write({ operationId: 'interrupted', workspaceItemId: 'chat', expectedRevision: 0, role: 'assistant', text: 'never published' }); throw new Error('injected termination') })).toThrow('injected')
    expect(f.catalog.messages({ workspaceItemId: 'chat' }).items.map(item => item.text)).toEqual(['human latest'])
    expect(f.db.prepare("SELECT * FROM chat_text_receipts WHERE operation_id='interrupted'").all()).toEqual([])
  })
  it('paginates with owner-bound cursors, rejects deleted owners, and persists through a real database reopen', async () => {
    const parent = resolve('../../tmp/creative-harness'); await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'chat-text-')); cleanup.push(() => rm(directory, { recursive: true, force: true }))
    const path = join(directory, 'chat.sqlite'), f = fixture(path)
    for (let i = 0; i < 3; i++) f.tx(() => f.catalog.write({ operationId: `write-${i}`, workspaceItemId: 'chat-a', expectedRevision: 0, role: 'assistant', text: String(i) }))
    const page = f.catalog.messages({ workspaceItemId: 'chat-a', limit: 2 })
    expect(page.items).toHaveLength(2); expect(page.nextCursor).toBeDefined()
    expect(f.catalog.messages({ workspaceItemId: 'chat-a', cursor: page.nextCursor! }).items).toHaveLength(1)
    expect(() => f.catalog.messages({ workspaceItemId: 'chat-b', cursor: page.nextCursor! })).toThrow('does not belong')
    f.db.close(); cleanup.pop()
    const reopened = new DatabaseSync(path); cleanup.push(() => reopened.close())
    const catalog = new SqliteChatTextCatalog(reopened, () => '2026-11-07T00:00:01.000Z')
    expect(catalog.messages({ workspaceItemId: 'chat-a' }).total).toBe(3)
    catalog.deleteScope({ operationId: 'delete-owner', workspaceItemId: 'chat-a' })
    expect(() => catalog.write({ operationId: 'after-delete', workspaceItemId: 'chat-a', expectedRevision: 0, role: 'assistant', text: 'forbidden' })).toThrow('deleted')
  })
})
