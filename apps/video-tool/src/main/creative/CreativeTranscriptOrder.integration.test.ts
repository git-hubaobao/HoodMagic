import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { CreativeMessage, CreativeSession } from '../../shared/creative/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

async function fixture() {
  const parent = path.resolve('../../tmp/creative-assistant-ux-2026-11-09/transcript-order')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(root, 'generation.sqlite')
  let repository = new SqliteGenerationRepository(databasePath)
  const data = new VideoToolDataStore(path.join(root, 'data.json'))
  let projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'create', title: 'Transcript ordering', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const other = await projects.createSession({ operationId: 'other', projectId: created.projectId, title: 'Independent conversation' }) as { sessionId: string }
  cleanup.push(() => repository.close())
  return { created, other, get projects() { return projects }, get repository() { return repository }, async reopen() { await repository.close(); repository = new SqliteGenerationRepository(databasePath); projects = new CreativeProjectService(repository, data) } }
}

const message = (id: string, role: CreativeMessage['role'], turnId?: string): CreativeMessage => ({ id, role, text: 'Identical text does not establish ownership', createdAt: '2026-11-12T00:00:00.000Z', ...(turnId ? { turnId } : {}) })
const ids = (messages: readonly CreativeMessage[]) => messages.map(value => value.id)

describe('Main transcript turn ordering and message-ID pagination', () => {
  it('projects an old append-ordered history before slicing without mutating stored content, revisions, or another session', async () => {
    const f = await fixture(), { projectId, sessionId } = f.created
    const users = Array.from({ length: 75 }, (_, index) => message(`user-${index}`, 'user', `turn-${index}`))
    const answers = Array.from({ length: 75 }, (_, index) => ({ ...message(`answer-${index}`, 'assistant', `turn-${index}`), refs: [{ kind: 'document', id: `document-${index}`, revision: index + 1 }] }))
    const legacy = message('legacy-without-turn', 'system'), appended = [legacy, ...users, ...answers]
    const session = await f.projects.session(sessionId), sibling = await f.projects.session(f.other.sessionId)
    // Seed the old durable append shape directly through the formal worker port;
    // no helper or service read is allowed to silently migrate the stored JSON.
    await f.repository.workbench({ type: 'creativeCommit', input: { operationId: 'old-append-history', fingerprint: creativeFingerprint('old-append-history'), mutations: [{ kind: 'session', id: sessionId, projectId, expectedRevision: session.revision, value: { ...session.value, draft: 'Human draft remains unchanged', messages: appended } }], result: null } })
    const stored = await f.projects.get<CreativeSession['value']>('session', sessionId)
    const expected = [legacy, ...users.flatMap((user, index) => [user, answers[index]!])]
    const snapshot = (await f.projects.snapshot(projectId)).sessions.find(value => value.id === sessionId)!
    expect(ids(snapshot.value.messages)).toEqual(ids(expected.slice(-100)))
    expect(snapshot.value.messageCount).toBe(expected.length)
    expect((await f.projects.session(sessionId)).value.messages).toEqual(expected)
    const pages: CreativeMessage[][] = []; let beforeId: string | undefined
    do {
      const page = await f.projects.sessionMessages({ sessionId, limit: 17, ...(beforeId ? { beforeId } : {}) })
      expect(page.revision).toBe(stored!.revision); expect(page.total).toBe(expected.length)
      pages.unshift([...page.items]); beforeId = page.hasMore ? page.items[0]!.id : undefined
    } while (beforeId)
    expect(pages.flat()).toEqual(expected)
    expect(new Set(ids(pages.flat())).size).toBe(expected.length)
    const contextPage = await f.projects.contextSessionMessages(projectId, { sessionId, beforeId: 'user-74', limit: 3 })
    expect(ids(contextPage.items as CreativeMessage[])).toEqual(['answer-72', 'user-73', 'answer-73'])
    expect(contextPage.items.map(value => value.turnId)).toEqual(['turn-72', 'turn-73', 'turn-73'])
    expect(await f.projects.get('session', sessionId)).toEqual(stored)
    expect(await f.projects.session(f.other.sessionId)).toEqual(sibling)
    await f.reopen()
    expect((await f.projects.session(sessionId)).value.messages).toEqual(expected)
    expect(await f.projects.get('session', sessionId)).toEqual(stored)
  })

  it('persists each late answer within its original turn, keeps same-turn order and original receipts, and never replays a duplicate append', async () => {
    const f = await fixture(), { sessionId, projectId } = f.created
    const session = await f.projects.session(sessionId)
    await f.projects.commit('queued-inputs', {}, [{ kind: 'session', id: sessionId, projectId, expectedRevision: session.revision, value: { ...session.value, draft: 'Protected next draft', draftContext: [{ kind: 'object', objectKind: 'document', id: 'source', revision: 4 }], messages: [message('u1', 'user', 't1'), message('u2', 'user', 't2')] } }], null)
    const first = { ...message('a1', 'assistant', 't1'), refs: [{ kind: 'document', id: 'source', revision: 4 }] }, { createdAt: _, ...appendFirst } = first
    await f.projects.appendMessage(sessionId, appendFirst, 'append-a1')
    await f.projects.appendMessage(sessionId, { id: 'a2', role: 'assistant', turnId: 't2', text: 'Second answer' }, 'append-a2')
    const recent = await f.projects.sessionMessages({ sessionId, limit: 2 })
    expect(ids(recent.items)).toEqual(['u2', 'a2'])
    const savedBeforeId = recent.items[0]!.id
    await f.projects.appendMessage(sessionId, { id: 'a1-followup', role: 'assistant', turnId: 't1', text: 'Late tool result', refs: first.refs }, 'append-a1-followup')
    const stored = (await f.projects.get<CreativeSession['value']>('session', sessionId))!
    expect(ids(stored.value.messages)).toEqual(['u1', 'a1', 'a1-followup', 'u2', 'a2'])
    expect(stored.value).toMatchObject({ draft: 'Protected next draft', draftContext: [{ id: 'source', revision: 4 }] })
    expect(stored.value.messages.find(value => value.id === 'a1')?.refs).toEqual(first.refs)
    const receipt = await f.projects.replay('append-a1', { sessionId, message: appendFirst })
    expect(receipt).toEqual({ result: { messageId: 'a1' } })
    await f.projects.appendMessage(sessionId, appendFirst, 'append-a1')
    expect(await f.projects.get('session', sessionId)).toEqual(stored)
    const anchor = await f.projects.sessionMessages({ sessionId, beforeId: savedBeforeId, limit: 2 })
    expect(ids(anchor.items)).toEqual(['a1', 'a1-followup'])
    expect(anchor.hasMore).toBe(true)
    expect(anchor.revision).toBeGreaterThan(recent.revision)
    await f.reopen()
    expect((await f.projects.session(sessionId)).value.messages).toEqual(stored.value.messages)
  })
  it('places durable reanswers with an old source across the recent window, exclusive cursors, and cold reopen', async () => {
    const f = await fixture(), { sessionId, projectId } = f.created
    const users = Array.from({ length: 65 }, (_, index) => message(`user-${index}`, 'user', `turn-${index}`))
    const answers = users.map((_, index) => message(`answer-${index}`, 'assistant', `turn-${index}`))
    const sourceRefs = [{ kind: 'document', id: 'source-document', revision: 5 }]
    const source = { ...answers[0]!, refs: sourceRefs }
    const recentRows = users.slice(1).flatMap((user, index) => [user, answers[index + 1]!])
    const session = await f.projects.session(sessionId)
    await f.projects.commit('seed-older-source', {}, [{
      kind: 'session', id: sessionId, projectId, expectedRevision: session.revision,
      value: { ...session.value, draft: 'Independent draft', messages: [users[0]!, source, ...recentRows] },
    }], null)
    const before = await f.projects.sessionMessages({ sessionId, limit: 100 })
    const beforeId = before.items[0]!.id

    const first = { id: 'reanswer-1', role: 'assistant', text: 'First rewrite', turnId: 'operation-1', answerSourceTurnId: 'turn-0', status: 'completed' } as const
    const second = { ...first, id: 'reanswer-2', text: 'Second rewrite', turnId: 'operation-2' } as const
    await f.projects.appendMessage(sessionId, first, 'persist-reanswer-1')
    await f.projects.appendMessage(sessionId, second, 'persist-reanswer-2')
    const stored = (await f.projects.get<CreativeSession['value']>('session', sessionId))!
    const expectedIds = [users[0]!.id, source.id, first.id, second.id, ...ids(recentRows)]
    expect(ids(stored.value.messages)).toEqual(expectedIds)
    expect(stored.value.draft).toBe('Independent draft')
    expect(stored.value.messages[1]).toEqual(source)
    expect(stored.value.messages[2]).toMatchObject(first)
    expect(stored.value.messages[3]).toMatchObject(second)
    expect(stored.value.messages.slice(2, 4).every(value => value.refs === undefined)).toBe(true)
    const snapshot = (await f.projects.snapshot(projectId)).sessions.find(value => value.id === sessionId)!
    expect(snapshot.value.messageCount).toBe(expectedIds.length)
    expect(snapshot.value.messages).toEqual(before.items)

    // Split the source group across the oldest two pages. The cursor is a
    // persisted message ID captured before the reanswers changed the count.
    const older = await f.projects.sessionMessages({ sessionId, beforeId, limit: 31 })
    expect(ids(older.items)).toEqual(expectedIds.slice(1, -100))
    expect(older.hasMore).toBe(true)
    const oldest = await f.projects.sessionMessages({ sessionId, beforeId: older.items[0]!.id, limit: 31 })
    expect(ids(oldest.items)).toEqual([users[0]!.id])
    expect(oldest.hasMore).toBe(false)
    expect(ids([...oldest.items, ...older.items, ...before.items])).toEqual(expectedIds)

    await f.reopen()
    expect(await f.projects.sessionMessages({ sessionId, beforeId, limit: 31 })).toEqual(older)
    expect((await f.projects.session(sessionId)).value.messages).toEqual(stored.value.messages)
  })
})
