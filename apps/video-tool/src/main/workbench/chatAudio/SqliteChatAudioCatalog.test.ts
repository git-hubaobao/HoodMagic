import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAcceptedGenerationRun, createGenerationRunEvent, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it } from 'vitest'
import { createChatAudioDraft } from '../../../shared/workbench/chatAudioValidation'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const time = '2026-09-30T00:00:00.000Z'
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-chat-audio-ownership-')); cleanup.push(() => rm(root, { force: true, recursive: true }))
  const databasePath = join(root, 'generation.sqlite')
  let db = new SqliteGenerationRepository(databasePath, { now: () => time }); cleanup.push(() => db.close())
  const initial = await db.workbench({ type: 'chatAudioEnsure', input: { workspaceItemId: 'chat-A', proposedExecutionScopeId: 'execution-A' } })
  const draft = { ...initial.draft.draft, speech: { ...initial.draft.draft.speech, prompt: 'Speak original A', modelConfigId: 'model-A' } }
  await db.workbench({ type: 'chatAudioSaveDraft', input: { operationId: 'save-first', workspaceItemId: 'chat-A', expectedRevision: 0, draft } })
  const command = (id: string, sequence = 1, overrides: Partial<StartGenerationCommand> = {}): GenerationRun => createAcceptedGenerationRun({ type: 'start_generation', commandId: `command-${id}`, workflowId: 'execution-A', nodeId: `message-${id}`, mediaKind: 'audio', owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: `message-${id}` }, inputSnapshot: { version: 4, prompt: 'Speak original A', creation: { intent: 'speech', speechText: 'Speak original A' }, references: [] }, configurationSnapshot: { modelConfigId: 'model-A' }, expectedNodeRevision: 1, submittedBy: 'user', ...overrides }, sequence, { clock: { now: () => time }, ids: { nextId: () => id } })
  const accept = async (run: GenerationRun, failAt?: 'after-claim' | 'after-owner' | 'after-events') => db.transact(run.workflowId, async (unit) => {
    const decision = await unit.claimCommand({ commandId: run.commandId, fingerprint: run.commandFingerprint, runId: run.id, claimedAt: time })
    if (decision.kind === 'conflict') throw decision.error
    if (decision.kind === 'replay') return unit.getRun(decision.runId)
    if (failAt === 'after-claim') throw new Error('Injected after command claim')
    await unit.insertRun(run)
    if (failAt === 'after-owner') throw new Error('Injected after owner publication')
    await unit.appendEvents([createGenerationRunEvent({ workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, type: 'run.accepted', revision: run.revision, payload: { mediaKind: 'audio', submittedBy: run.submittedBy } }, { clock: { now: () => time }, ids: { nextId: () => `event-${run.id}` } })])
    if (failAt === 'after-events') throw new Error('Injected after initial events')
    return run
  })
  return { root, get db() { return db }, draft, command, accept, reopen: async () => { await db.close(); db = new SqliteGenerationRepository(databasePath, { now: () => time }); return db } }
}

describe('atomic Chat audio ownership and independent drafts', () => {
  it('persists explicit Chat partitions and A/B speech/music drafts without creating a Canvas document', async () => {
    const f = await fixture()
    const b = await f.db.workbench({ type: 'chatAudioEnsure', input: { workspaceItemId: 'chat-B', proposedExecutionScopeId: 'arbitrary-partition-no-prefix' } })
    expect(b.scope).toMatchObject({ id: 'arbitrary-partition-no-prefix', kind: 'chat', workspaceItemId: 'chat-B' })
    expect(b.draft.draft).toEqual(createChatAudioDraft())
    const next = { ...b.draft.draft, mode: 'music' as const, music: { ...b.draft.draft.music, prompt: 'Music B', lyrics: '[Verse]\nB lyrics', instrumental: false, musicInputMode: 'lyrics' as const } }
    await f.db.workbench({ type: 'chatAudioSaveDraft', input: { operationId: 'save-B', workspaceItemId: 'chat-B', expectedRevision: 0, draft: next } })
    await f.reopen()
    expect((await f.db.workbench({ type: 'chatAudioState', input: { workspaceItemId: 'chat-A' } }))?.draft.draft.speech.prompt).toBe('Speak original A')
    expect((await f.db.workbench({ type: 'chatAudioState', input: { workspaceItemId: 'chat-B' } }))?.draft.draft.music.lyrics).toBe('[Verse]\nB lyrics')
    expect((await f.db.workbench({ type: 'chatAudioState', input: { workspaceItemId: 'chat-B' } }))?.draft.draft.speech.prompt).toBe('')
    expect((await readdir(f.root)).some((name) => name.includes('workflow') || name.includes('canvas'))).toBe(false)
  })
  it('replays a draft save without overwriting newer edits and rejects same-operation retargeting', async () => {
    const f = await fixture(), request = { operationId: 'save-first', workspaceItemId: 'chat-A', expectedRevision: 0, draft: f.draft }
    const newer = { ...f.draft, speech: { ...f.draft.speech, prompt: 'Later draft' } }
    await f.db.workbench({ type: 'chatAudioSaveDraft', input: { operationId: 'save-later', workspaceItemId: 'chat-A', expectedRevision: 1, draft: newer } })
    expect((await f.db.workbench({ type: 'chatAudioSaveDraft', input: request })).revision).toBe(1)
    expect((await f.db.workbench({ type: 'chatAudioState', input: { workspaceItemId: 'chat-A' } }))?.draft.draft.speech.prompt).toBe('Later draft')
    await expect(f.db.workbench({ type: 'chatAudioSaveDraft', input: { ...request, draft: newer } })).rejects.toMatchObject({ code: 'operation_conflict' })
  })
  it.each(['after-claim', 'after-owner', 'after-events'] as const)('rolls back command, run, owner, message, events and retained references together at %s', async (phase) => {
    const f = await fixture(), run = f.command('run-A')
    await expect(f.accept(run, phase)).rejects.toThrow('Injected')
    expect(await f.db.workbench({ type: 'chatAudioAcceptance', input: { workspaceItemId: 'chat-A', commandId: run.commandId } })).toBeUndefined()
    expect(await f.db.workbench({ type: 'chatAudioMessage', input: { workspaceItemId: 'chat-A', messageId: run.nodeId } })).toBeUndefined()
    expect(await f.db.transact(run.workflowId, (unit) => unit.getRun(run.id))).toBeUndefined()
    expect((await f.db.readAtomicProjection(run.workflowId)).runs).toEqual([])
    await f.accept(run); await f.reopen()
    expect((await f.db.transact(run.workflowId, (unit) => unit.getRun(run.id)))?.owner).toEqual(run.owner)
    expect((await f.db.workbench({ type: 'chatAudioMessages', input: { workspaceItemId: 'chat-A' } })).total).toBe(1)
    await f.accept(run)
    expect((await f.db.workbench({ type: 'chatAudioMessage', input: { workspaceItemId: 'chat-A', messageId: run.nodeId } }))?.attemptCount).toBe(1)
  })
  it('does not accept an invocation after its draft changed, even if it passed an earlier preflight', async () => {
    const f = await fixture(), run = f.command('run-stale')
    await f.db.workbench({ type: 'chatAudioSaveDraft', input: { operationId: 'newer-draft', workspaceItemId: 'chat-A', expectedRevision: 1, draft: { ...f.draft, speech: { ...f.draft.speech, prompt: 'New words' } } } })
    await expect(f.accept(run)).rejects.toMatchObject({ code: 'chat_audio_draft_conflict' })
    expect((await f.db.workbench({ type: 'chatAudioMessages', input: { workspaceItemId: 'chat-A' } })).total).toBe(0)
    expect(await f.db.workbench({ type: 'chatAudioAcceptance', input: { workspaceItemId: 'chat-A', commandId: run.commandId } })).toBeUndefined()
  })
  it('rejects an owner pointing to another Chat or a forged execution partition', async () => {
    const f = await fixture()
    await f.db.workbench({ type: 'chatAudioEnsure', input: { workspaceItemId: 'chat-B', proposedExecutionScopeId: 'execution-B' } })
    await expect(f.accept(f.command('run-forged', 1, { owner: { kind: 'chat', workspaceItemId: 'chat-B', messageId: 'message-run-forged' } }))).rejects.toMatchObject({ code: 'generation_owner_invalid' })
    await expect(f.accept(f.command('run-forged-scope', 1, { workflowId: 'not-the-registered-scope' }))).rejects.toMatchObject({ code: 'generation_owner_invalid' })
    expect((await f.db.workbench({ type: 'chatAudioMessages', input: { workspaceItemId: 'chat-A' } })).total).toBe(0)
  })
  it('retains frozen reference originals atomically and rejects missing content before any acceptance', async () => {
    const f = await fixture(), hash = 'a'.repeat(64), contentId = `${hash}.wav`
    const ref = { source: { kind: 'workbench_content', contentId }, origin: 'uploaded_asset', mediaKind: 'audio', contentHash: hash, contentIdentity: `sha256:${hash}`, order: 0 }
    const run = f.command('with-reference', 1, { inputSnapshot: { version: 4, prompt: 'Speak original A', creation: { intent: 'speech', speechText: 'Speak original A' }, references: [ref] } })
    await expect(f.accept(run)).rejects.toMatchObject({ code: 'chat_audio_reference_invalid' })
    await f.db.workbench({ type: 'putManagedContent', input: { content: { id: contentId, sha256: hash, relativePath: `blobs/${contentId}`, mimeType: 'audio/wav', sizeBytes: 44, contentKind: 'audio', originalName: 'reference.wav', createdAt: time } } })
    await expect(f.accept(run, 'after-events')).rejects.toThrow('Injected')
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toEqual([])
    await f.accept(run)
    expect((await f.db.workbench({ type: 'listManagedRoots', input: {} })).map((content) => content.id)).toEqual([contentId])
  })
  it('preserves the message on retries, tombstones deletions and does not resurrect deleted Chats', async () => {
    const f = await fixture(), first = f.command('initial')
    const owner = first.owner
    if (!owner || owner.kind !== 'chat') throw new Error('This fixture must have an explicit Chat owner.')
    await f.accept(first)
    const retry = f.command('retry', 2, { nodeId: first.nodeId, owner, submittedBy: 'retry', retryMode: 'same_snapshot', retrySourceRunId: first.id })
    await f.accept(retry)
    const message = (await f.db.workbench({ type: 'chatAudioMessage', input: { workspaceItemId: 'chat-A', messageId: first.nodeId } }))!
    expect(message).toMatchObject({ firstRunId: first.id, latestRunId: retry.id, attemptCount: 2 })
    const trashed = await f.db.workbench({ type: 'chatAudioTrashMessage', input: { operationId: 'trash-message', workspaceItemId: 'chat-A', messageId: first.nodeId, expectedRevision: message.revision } })
    await expect(f.accept(f.command('late-retry', 3, { nodeId: first.nodeId, owner, submittedBy: 'retry', retryMode: 'same_snapshot', retrySourceRunId: retry.id }))).rejects.toMatchObject({ code: 'chat_audio_message_deleted' })
    expect((await f.db.workbench({ type: 'chatAudioMessages', input: { workspaceItemId: 'chat-A', trash: true } })).total).toBe(1)
    await f.db.workbench({ type: 'chatAudioTrashMessage', input: { operationId: 'restore-message', workspaceItemId: 'chat-A', messageId: first.nodeId, expectedRevision: trashed.revision, restore: true } })
    const deletion = await f.db.workbench({ type: 'chatAudioDeleteScope', input: { operationId: 'delete-chat', workspaceItemId: 'chat-A' } })
    expect(new Set(deletion.activeRunIds)).toEqual(new Set([first.id, retry.id]))
    await expect(f.accept(f.command('after-chat-delete'))).rejects.toMatchObject({ code: 'chat_audio_owner_deleted' })
    await expect(f.db.workbench({ type: 'chatAudioEnsure', input: { workspaceItemId: 'chat-A', proposedExecutionScopeId: 'new-scope' } })).rejects.toMatchObject({ code: 'chat_audio_owner_deleted' })
    expect(await f.db.workbench({ type: 'chatAudioAcceptance', input: { workspaceItemId: 'chat-A', commandId: first.commandId } })).toMatchObject({ runId: first.id })
    expect(await f.db.workbench({ type: 'chatAudioAcceptance', input: { workspaceItemId: 'chat-B', commandId: first.commandId } })).toBeUndefined()
  })
  it('uses bounded keyset message and attempt pages instead of cloning full history', async () => {
    const f = await fixture()
    for (let index = 0; index < 23; index++) await f.accept(f.command(`message-${String(index).padStart(3, '0')}`))
    const first = await f.db.workbench({ type: 'chatAudioMessages', input: { workspaceItemId: 'chat-A', limit: 10 } })
    const second = await f.db.workbench({ type: 'chatAudioMessages', input: { workspaceItemId: 'chat-A', limit: 10, cursor: first.nextCursor! } })
    expect(first.total).toBe(23); expect(first.items).toHaveLength(10); expect(second.items).toHaveLength(10)
    expect(new Set([...first.items, ...second.items].map((message) => message.id)).size).toBe(20)
    await expect(f.db.workbench({ type: 'chatAudioMessages', input: { workspaceItemId: 'chat-B', cursor: first.nextCursor! } })).rejects.toMatchObject({ code: 'invalid_chat_audio_cursor' })
    const message = first.items[0]!, attempt = await f.db.workbench({ type: 'chatAudioAttempts', input: { workspaceItemId: 'chat-A', messageId: message.id, limit: 1 } })
    expect(attempt.runIds).toEqual([message.firstRunId])
  })
})
