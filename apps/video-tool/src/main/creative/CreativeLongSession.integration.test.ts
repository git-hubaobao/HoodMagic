import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { afterAll, describe, expect, it } from 'vitest'
import { createWorkspaceItem } from '@hoodmagic/storage'
import type { CreativeMessage, CreativeMutation } from '../../shared/creative/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'

const count = 1105, messageCount = 2407, eventCount = 1207
const evidence: Record<string, unknown> = { status: 'Unrun' }
const output = path.resolve('../../output/creative-harness/u04-main-pagination-proof.json')

afterAll(async () => { await mkdir(path.dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(evidence, null, 2)) })

describe('U04 production Main large project pagination', () => {
  it('reads beyond storage page boundaries, pages all messages/events without loss, and restores exactly after reopening SQLite', async () => {
    const parent = path.resolve('../../tmp/creative-harness/u04'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(root, 'generation.sqlite')
    let repository = new SqliteGenerationRepository(databasePath)
    try {
      const data = new VideoToolDataStore(path.join(root, 'data.json')); await data.read()
      let projects = new CreativeProjectService(repository, data)
      const created = await projects.createProject({ operationId: 'u04-project', title: 'Long project / 长项目', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
      const other = await projects.createProject({ operationId: 'u04-other', title: 'Other project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
      const messages: CreativeMessage[] = Array.from({ length: messageCount }, (_, index) => ({ id: `message-${String(index).padStart(5, '0')}`, role: index % 2 ? 'assistant' : 'user', text: `${index}: saved native primary context ${'长会话 '.repeat(30)}`, createdAt: new Date(1_700_000_000_000 + index).toISOString() }))
      const session = await projects.session(created.sessionId)
      await projects.commit('u04-history', { sessionId: session.id }, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages } }], null)
      // Bulk fixture seeding uses the same formal Main commit and JSON transaction
      // APIs. These records are history fixtures, not claims of Agent execution.
      await data.transact(current => {
        let next = current
        for (let index = 0; index < count; index++) next = createWorkspaceItem(next, { kind: index % 2 ? 'chat' : 'canvas', title: `Saved task ${index}` }, { id: `u04-native-${String(index).padStart(5, '0')}`, createdAt: messages[index]!.createdAt }).data
        return next
      })
      const mutations: CreativeMutation[] = []
      for (let index = 0; index < count; index++) {
        const suffix = String(index).padStart(5, '0')
        mutations.push(
          { kind: 'task', id: `u04-task-${suffix}`, projectId: created.projectId, expectedRevision: 0, value: { workspaceItemId: `u04-native-${suffix}`, taskKind: index % 2 ? 'chat' : 'canvas', sortOrder: index, operationId: `fixture-task-${suffix}`, phase: 'committed' } },
          { kind: 'work', id: `u04-work-${suffix}`, projectId: created.projectId, expectedRevision: 0, value: { objective: `Saved Agent work ${suffix}`, state: 'succeeded', runtimeSessionId: `fixture-session-${suffix}`, deliveries: [`u04-document-${suffix}`] } },
          { kind: 'document', id: `u04-document-${suffix}`, projectId: created.projectId, expectedRevision: 0, value: { title: `Saved document ${suffix}`, text: `Original editable document ${suffix}\n${'A long saved line / 已保存长文档 '.repeat(40)}` } },
          { kind: 'link', id: `u04-link-${suffix}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'task', objectId: `u04-native-${suffix}`, relation: 'owned', access: 'write' } },
        )
      }
      for (let offset = 0; offset < mutations.length; offset += 400) await projects.commit(`u04-seed-${offset}`, { offset }, mutations.slice(offset, offset + 400), null)
      await projects.commit('u04-other-document', {}, [{ kind: 'document', id: 'u04-other-document', projectId: other.projectId, expectedRevision: 0, value: { title: 'Foreign project', text: 'Must remain outside the project-scoped snapshot.' } }], null)
      for (let index = 0; index < eventCount; index++) await projects.commit(`u04-event-${index}`, { index }, [], null, { projectId: created.projectId, sessionId: created.sessionId, type: 'fixture_activity', data: { index } })

      const started = performance.now(), snapshot = await projects.snapshot(created.projectId)
      const scopedSnapshotMs = performance.now() - started, snapshotBytes = Buffer.byteLength(JSON.stringify(snapshot))
      expect(snapshot.tasks).toHaveLength(count); expect(snapshot.work).toHaveLength(count); expect(snapshot.documents).toHaveLength(count); expect(snapshot.links).toHaveLength(count)
      expect(snapshot.tasks.map(task => task.value.workspaceItemId)).toEqual((await data.read()).workspaceItems.map(item => item.id))
      const snapshotSession = snapshot.sessions.find(item => item.id === created.sessionId)!
      expect(snapshotSession.value.messages.map(message => message.id)).toEqual(messages.slice(-100).map(message => message.id))
      expect(snapshotSession.value.messageCount).toBe(messageCount)
      expect(snapshot.documents.some(document => document.id === 'u04-other-document')).toBe(false)
      const allStarted = performance.now(), global = await projects.snapshot()
      const globalSnapshotMs = performance.now() - allStarted
      expect(global.documents).toHaveLength(count + 1); expect(global.sessions).toHaveLength(2)

      const history: CreativeMessage[][] = []; let beforeId: string | undefined
      do {
        const page = await projects.sessionMessages({ sessionId: created.sessionId, ...(beforeId ? { beforeId } : {}), limit: 100 })
        expect(page.items.length).toBeLessThanOrEqual(100); expect(page.total).toBe(messageCount)
        history.unshift([...page.items]); beforeId = page.hasMore ? page.items[0]!.id : undefined
      } while (beforeId)
      expect(history.flat()).toEqual(messages)
      expect(new Set(history.flat().map(message => message.id)).size).toBe(messageCount)
      await expect(projects.sessionMessages({ sessionId: created.sessionId, beforeId: 'missing-cursor', limit: 100 })).rejects.toThrow('cursor')
      await expect(projects.sessionMessages({ sessionId: created.sessionId, limit: 101 })).rejects.toThrow('1–100')

      const events = [...snapshot.events]; let afterSequence = snapshot.lastSequence, eventPages = 1
      for (;;) {
        const page = await projects.snapshot(created.projectId, afterSequence); eventPages++
        expect(page.events.every(event => event.sequence > afterSequence)).toBe(true)
        if (!page.events.length) { expect(page.lastSequence).toBe(afterSequence); break }
        events.push(...page.events); afterSequence = page.lastSequence
      }
      expect(events.filter(event => event.type === 'fixture_activity').map(event => (event.data as { index: number }).index)).toEqual(Array.from({ length: eventCount }, (_, index) => index))
      expect(new Set(events.map(event => event.sequence)).size).toBe(events.length)
      expect(events.every((event, index) => !index || event.sequence > events[index - 1]!.sequence)).toBe(true)
      const digest = createHash('sha256').update(JSON.stringify({ tasks: snapshot.tasks, work: snapshot.work, documents: snapshot.documents, links: snapshot.links, messages, events })).digest('hex')
      await repository.close(); repository = new SqliteGenerationRepository(databasePath); projects = new CreativeProjectService(repository, data)
      const restarted = await projects.snapshot(created.projectId)
      expect(restarted.tasks).toEqual(snapshot.tasks); expect(restarted.work).toEqual(snapshot.work); expect(restarted.documents).toEqual(snapshot.documents); expect(restarted.links).toEqual(snapshot.links)
      expect((await projects.session(created.sessionId)).value.messages).toEqual(messages)
      const sourceFiles = ['src/main/creative/CreativeProjectService.ts', 'src/main/creative/CreativeStore.ts']
      evidence.status = 'Passed'; Object.assign(evidence, {
        observedAt: new Date().toISOString(), evidenceClass: 'Production CreativeProjectService + SqliteGenerationRepository + atomic workspace JSON; Node only, no Electron or rendered App.',
        fixture: { root, projects: 2, nativeTaskRecords: count, agentHistoryRecords: count, documentRecords: count, linkRecords: count, primaryMessages: messageCount, addedEvents: eventCount, agentExecutionClaim: false },
        actual: { scopedSnapshotMs, globalSnapshotMs, scopedSnapshotBytes: snapshotBytes, scopedMessageTail: snapshotSession.value.messages.length, historyPages: history.length, completeMessageCount: history.flat().length, eventPagesIncludingEmpty: eventPages, completeEventCount: events.length, storageEntityPageLimit: 1000, durableDigest: digest, reopenedExactly: true },
        limitations: ['Entity storage pagination is complete, but snapshot transports complete task/work/document/link lists on every refresh.', 'Every primary-session record stores and parses its full message JSON before projecting its last 100 messages.', 'History fixtures exercise real persistence/query paths; they do not represent 1105 running Agents or generated deliveries.', 'Browser scroll position, horizontal overflow, layout cost, IME and packaged App operability remain Unrun in this evidence.'],
        sourceFingerprints: await Promise.all(sourceFiles.map(async file => ({ file: `apps/video-tool/${file}`, sha256: createHash('sha256').update(await readFile(file)).digest('hex') }))),
      })
    } catch (error) { evidence.status = 'Failed'; evidence.error = error instanceof Error ? error.message : String(error); throw error }
    finally { await repository.close() }
  }, 90_000)
})
