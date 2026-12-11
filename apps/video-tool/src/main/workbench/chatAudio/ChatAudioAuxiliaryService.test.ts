import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChatAudioModeDraft, ChatAudioReferenceSelection } from '../../../shared/workbench/chatAudio'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { execution } from '../../features/generation/audio/AudioProtocolTestFixtures'
import { chatAudioFixture, CHAT_AUDIO_FIXTURE_MP3 } from './ChatAudioTestFixture'
import { CanonicalUsageService } from '../../usage/CanonicalUsageService'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { chatAudioAuxiliaryId } from './ChatAudioAuxiliaryService'

type Fixture = Awaited<ReturnType<typeof chatAudioFixture>>
const fixtures: Fixture[] = []
const create = async () => { const f = await chatAudioFixture(); fixtures.push(f); return f }
afterEach(async () => { for (const fixture of fixtures.splice(0).reverse()) await fixture.close() })
const response = (body: unknown) => ({ status: 200, headers: {}, elapsedMs: 1, body: Buffer.from(JSON.stringify(body)) })
const lyrics = '[Verse]\nThe original morning song\n[Chorus]\nA quiet road ahead'
const featureId = 'private_cover_feature_1234567890'
async function music(f: Fixture, model: 'music-3.0' | 'music-2.6' | 'music-cover' = 'music-3.0', workspaceItemId = 'chat-A', patch: Partial<ChatAudioModeDraft> = {}) {
  const modelConfigId = `model-${model}-${workspaceItemId}`
  f.bindings.set(modelConfigId, { ...execution('minimax.music', model, 'minimax_music_v1', {}).binding, modelConfigId, providerConnectionId: `music-connection-${workspaceItemId}` })
  const service = f.current().service, current = await service.draft(workspaceItemId)
  return service.saveDraft({ operationId: `music-draft-${workspaceItemId}-${current.revision}`, workspaceItemId, expectedRevision: current.revision, draft: { ...current.draft, mode: 'music', music: { ...current.draft.music, modelConfigId, prompt: 'A gentle acoustic morning arrangement', lyrics: '', instrumental: false, musicInputMode: 'lyrics', parameterState: { schemaId: 'minimax_music_v1', values: { format: 'mp3' } }, ...patch } } })
}
async function reference(f: Fixture): Promise<ChatAudioReferenceSelection> {
  const dataBytes = 7 * 16_000 * 2, wav = Buffer.alloc(44 + dataBytes)
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16_000, 24); wav.writeUInt32LE(32_000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(dataBytes, 40)
  const path = join(f.root, 'seven-seconds.wav'); await writeFile(path, wav)
  const a = f.current(); await a.library.initialize()
  const { content } = await a.library.managed.importFile(path)
  const [record] = await a.db.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: content.id }, contentKind: 'audio', title: 'Seven seconds', createdAt: content.createdAt, metadata: { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes }, placements: [{ scope: { kind: 'local' } }] }] } })
  return { entryId: record!.entry.id, placementId: record!.placements[0]!.id, expectedRevision: record!.entry.revision }
}

describe('explicit Chat audio helper operations without hidden Canvas or automatic billing retries', () => {
  it('projects actual helper actions independently into history, without inventing final audio or tokens', async () => {
    const f = await create(), draft = await music(f), a = f.current()
    const data = createDefaultVideoToolData()
    const usage = new CanonicalUsageService({ store: a.db, dataDirectory: f.root, dataPath: join(f.root, 'data.json'), readData: async () => data, getWorkflow: f.getWorkflow, getArtifacts: async () => [] })
    await usage.initialize()
    try {
      f.request.mockResolvedValue(response({ base_resp: { status_code: 0 }, lyrics, secret: 'never-project-this' }))
      const request = { operationId: 'history-lyrics', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }
      await a.auxiliary.generateLyrics(request)
      await a.auxiliary.generateLyrics(request)
      const page = await usage.query({ timezone: 'UTC' })
      expect(page.items).toHaveLength(1)
      expect(page.items[0]).toMatchObject({ operation: 'chat_audio_lyrics', auxiliaryWorkspaceItemId: 'chat-A', connectionId: 'music-connection-chat-A', status: 'succeeded', owner: null })
      expect(page.items[0]?.runId).toBeUndefined()
      expect(page.summary).toMatchObject({ totalAttempts: 1, confirmedTokens: 0, unavailableAttempts: 1 })
      expect(JSON.stringify(page)).not.toMatch(/never-project-this|baseUrl|endpointConfig|original morning|apiKey/)
      expect(f.request).toHaveBeenCalledOnce()
      expect((await a.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(0)
    } finally { await usage.dispose() }
  })
  it('backfills Cover and final audio separately, preserves provider duration through expiration/restart', async () => {
    const f = await create(), ref = await reference(f), draft = await music(f, 'music-cover', 'chat-A', { references: [ref], lyrics }), a = f.current()
    f.request.mockImplementation(async input => response(String(input.url).endsWith('/music_cover_preprocess')
      ? { base_resp: { status_code: 0 }, cover_feature_id: featureId, audio_duration: 7, extra_info: { music_duration: 999999 } }
      : { base_resp: { status_code: 0 }, data: { status: 2, audio: CHAT_AUDIO_FIXTURE_MP3.toString('hex') } }))
    const prepared = await a.auxiliary.prepareCover({ operationId: 'usage-cover', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
    const accepted = await a.service.submit({ commandId: 'usage-final-audio', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision, coverPreparationOperationId: prepared.operationId })
    await a.host.waitForRun(accepted.run.id)
    const historyTarget = { workspaceItemId:'chat-A', messageId:accepted.messageId, runId:accepted.run.id }
    const restored = await a.service.recipe(historyTarget)
    expect(restored.draft.references).toEqual([ref])
    expect(restored.unavailableReferenceCount).toBe(0)
    expect(JSON.stringify(restored)).not.toMatch(/contentHash|filePath|sha256/)
    const original = await a.db.workbench({type:'getEntry',input:{entryId:ref.entryId}})
    await a.library.mutate({type:'trash_placements',operationId:'trash-history-reference',placementIds:[ref.placementId],expectedRevisions:[original!.placements[0]!.revision]})
    const missing = await a.service.recipe(historyTarget)
    expect(missing.draft.references).toEqual([])
    expect(missing.unavailableReferenceCount).toBe(1)
    await a.auxiliary.cancel({ operationId: prepared.operationId, workspaceItemId: 'chat-A' })
    const after = await f.restart(); await after.host.recoverOnStartup()
    const usage = new CanonicalUsageService({ store: after.db, dataDirectory: f.root, dataPath: join(f.root, 'data.json'), readData: async () => f.data, getWorkflow: f.getWorkflow, getArtifacts: async () => [] })
    await usage.initialize()
    try {
      for (let replay = 0; replay < 3; replay++) {
        const page = await usage.query({ timezone: 'UTC', workspaceItemId: 'chat-A' })
        expect(page.items).toHaveLength(2)
        expect(page.summary).toMatchObject({ totalAttempts: 2, succeededAttempts: 2, confirmedTokens: 0, unavailableAttempts: 2 })
        const helper = page.items.find(row => row.operation === 'chat_audio_cover')!
        expect(helper.runId).toBeUndefined()
        expect(helper.metrics).toContainEqual({ name: 'audio_duration_ms', value: 7000, completeness: 'complete', evidence: { kind: 'reported', sourcePath: 'audio_duration (seconds × 1000)', receiptRevision: 'usage-cover' } })
        expect(page.items.find(row => row.runId === accepted.run.id)?.metrics).not.toContainEqual(expect.objectContaining({ value: 7000 }))
        expect(JSON.stringify(page)).not.toContain(featureId)
      }
      expect(f.request).toHaveBeenCalledTimes(2)
    } finally { await usage.dispose() }
  })
  it.each(['invalid-response', 'local-save'])('retains native Cover evidence when %s fails', async failure => {
    const f = await create(), ref = await reference(f), draft = await music(f, 'music-cover', 'chat-A', { references: [ref], lyrics }), a = f.current()
    f.request.mockResolvedValue(response({ base_resp: { status_code: 0 }, cover_feature_id: failure === 'invalid-response' ? 'invalid' : featureId, audio_duration: 7 }))
    if (failure === 'local-save') f.failNextAcceptanceJournal()
    await expect(a.auxiliary.prepareCover({ operationId: 'bad-cover', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })).rejects.toThrow()
    const usage = new CanonicalUsageService({ store: a.db, dataDirectory: f.root, dataPath: join(f.root, 'data.json'), readData: async () => f.data, getWorkflow: f.getWorkflow, getArtifacts: async () => [] })
    await usage.initialize()
    try {
      const page = await usage.query({ timezone: 'UTC' })
      expect(page.items).toHaveLength(1)
      expect(page.items[0]).toMatchObject({ operation: 'chat_audio_cover', status: 'submission_unknown' })
      expect(page.items[0]?.metrics).toContainEqual(expect.objectContaining({ name: 'audio_duration_ms', value: 7000 }))
      expect(page.summary).toMatchObject({ confirmedTokens: 0, unavailableAttempts: 1 })
    } finally { await usage.dispose() }
  })
  it('generates lyrics once, keeps the original draft revision, and replays the receipt after restart', async () => {
    const f = await create(), draft = await music(f), a = f.current()
    f.request.mockResolvedValue(response({ base_resp: { status_code: 0 }, lyrics }))
    const request = { operationId: 'lyrics-once', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }
    const [first, second] = await Promise.all([a.auxiliary.generateLyrics(request), a.auxiliary.generateLyrics(request)])
    expect(first).toEqual({ operationId: request.operationId, workspaceItemId: 'chat-A', draftRevision: draft.revision, lyrics }); expect(second).toEqual(first)
    expect((await a.service.draft('chat-A')).draft.music.lyrics).toBe('')
    expect(f.request).toHaveBeenCalledOnce(); expect(f.getWorkflow).not.toHaveBeenCalled()
    expect(String(f.request.mock.calls[0]![0].url)).toContain('/v1/lyrics_generation')
    expect((await a.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(0)
    const after = await f.restart(); await after.host.recoverOnStartup()
    expect(await after.auxiliary.generateLyrics(request)).toEqual(first)
    expect(f.request).toHaveBeenCalledOnce(); expect(f.getWorkflow).not.toHaveBeenCalled()
  })
  it('does not repeat a POST after a lost provider result, across retries or restart', async () => {
    const f = await create(), draft = await music(f), a = f.current()
    f.request.mockRejectedValue(new Error('Lost provider reply after acceptance'))
    const request = { operationId: 'unknown-lyrics', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }
    await expect(a.auxiliary.generateLyrics(request)).rejects.toThrow('Lost provider reply')
    await expect(a.auxiliary.generateLyrics(request)).rejects.toMatchObject({ code: 'chat_audio_helper_outcome_unknown' })
    const after = await f.restart(); await after.host.recoverOnStartup()
    await expect(after.auxiliary.generateLyrics(request)).rejects.toMatchObject({ code: 'chat_audio_helper_outcome_unknown' })
    expect(f.request).toHaveBeenCalledOnce()
  })
  it('does not apply a late lyrics result into a newer draft or another Chat', async () => {
    const f = await create(), draft = await music(f), a = f.current()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    f.request.mockImplementation(async () => { await gate; return response({ base_resp: { status_code: 0 }, lyrics }) })
    const pending = a.auxiliary.generateLyrics({ operationId: 'delayed', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce())
    const newer = await music(f, 'music-3.0', 'chat-A', { prompt: 'Next draft must survive', lyrics: 'User wrote new lyrics' })
    await music(f, 'music-3.0', 'chat-B', { lyrics: 'Chat B stays separate' })
    release(); const result = await pending
    expect(result.draftRevision).toBe(draft.revision); expect(result.draftRevision).not.toBe(newer.revision)
    expect((await a.service.draft('chat-A')).draft.music.lyrics).toBe('User wrote new lyrics')
    expect((await a.service.draft('chat-B')).draft.music.lyrics).toBe('Chat B stays separate')
    expect(f.getWorkflow).not.toHaveBeenCalled()
  })
  it('cancels only the named helper and keeps cancellation sticky under repeated delivery', async () => {
    const f = await create(), draft = await music(f), a = f.current()
    f.request.mockImplementation(async (input) => new Promise((_resolve, reject) => {
      const abort = () => reject(new Error('Synthetic cancelled provider transport'))
      if (input.signal?.aborted) abort(); else input.signal?.addEventListener('abort', abort, { once: true })
    }))
    const request = { operationId: 'cancel-me', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }
    const pending = a.auxiliary.generateLyrics(request), rejected = expect(pending).rejects.toThrow('cancelled')
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce())
    await expect(a.auxiliary.cancel({ operationId: request.operationId, workspaceItemId: 'chat-B' })).rejects.toMatchObject({ code: 'generation_owner_invalid' })
    await a.auxiliary.cancel({ operationId: request.operationId, workspaceItemId: 'chat-A' }); await rejected
    await expect(a.auxiliary.generateLyrics(request)).rejects.toMatchObject({ code: 'chat_audio_helper_cancelled' })
    expect(f.request).toHaveBeenCalledOnce()
  })
  it('rejects an operation reused for a different helper, owner or revision before a second call', async () => {
    const f = await create(), draft = await music(f), a = f.current()
    f.request.mockResolvedValue(response({ base_resp: { status_code: 0 }, lyrics }))
    const request = { operationId: 'bound-helper', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }
    await a.auxiliary.generateLyrics(request)
    await expect(a.auxiliary.prepareCover(request)).rejects.toMatchObject({ code: 'operation_conflict' })
    await expect(a.auxiliary.generateLyrics({ ...request, workspaceItemId: 'chat-B' })).rejects.toMatchObject({ code: 'operation_conflict' })
    await expect(a.auxiliary.generateLyrics({ ...request, expectedDraftRevision: draft.revision + 1 })).rejects.toMatchObject({ code: 'operation_conflict' })
    expect(f.request).toHaveBeenCalledOnce()
  })
  it('preprocesses a real immutable audio original, then explicitly confirms its use for one Chat submission', async () => {
    const f = await create(), ref = await reference(f), draft = await music(f, 'music-cover', 'chat-A', { references: [ref], prompt: '', lyrics: '' }), a = f.current()
    f.request.mockImplementation(async (input) => response(String(input.url).includes('music_cover_preprocess')
      ? { base_resp: { status_code: 0 }, cover_feature_id: featureId, formatted_lyrics: lyrics, audio_duration: 7 }
      : { base_resp: { status_code: 0 }, data: { status: 2, audio: CHAT_AUDIO_FIXTURE_MP3.toString('hex') } }))
    const result = await a.auxiliary.prepareCover({ operationId: 'cover-reference', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
    expect(result).toMatchObject({ state: 'ready', lyrics, draftRevision: draft.revision })
    expect(JSON.stringify(result)).not.toContain(featureId)
    const revised = await music(f, 'music-cover', 'chat-A', { references: [ref], lyrics })
    const accepted = await a.service.submit({ commandId: 'confirmed-cover', workspaceItemId: 'chat-A', expectedDraftRevision: revised.revision, coverPreparationOperationId: result.operationId })
    await a.host.waitForRun(accepted.run.id)
    expect((await a.host.queries.requireRun(accepted.run.id)).status).toBe('succeeded')
    expect(f.request).toHaveBeenCalledTimes(2)
    const body = JSON.parse(f.request.mock.calls[1]![0].body as string)
    expect(body.cover_feature_id).toBe(featureId); expect(body.audio_base64).toBeUndefined()
    expect(JSON.stringify(accepted.run)).not.toContain(featureId)
    expect(f.getWorkflow).not.toHaveBeenCalled()
    const operation = await a.db.workbench({ type: 'getOperation', input: { id: chatAudioAuxiliaryId(result.operationId) } })
    expect(JSON.stringify(operation)).not.toContain(featureId)
    expect(JSON.stringify(operation)).not.toContain('fixture-key')
  })
  it('does not reuse an expired preparation after restart or silently fall back to a new audio upload', async () => {
    const f = await create(), ref = await reference(f), draft = await music(f, 'music-cover', 'chat-A', { references: [ref], lyrics }), a = f.current()
    f.request.mockResolvedValue(response({ base_resp: { status_code: 0 }, cover_feature_id: featureId, formatted_lyrics: lyrics }))
    const request = { operationId: 'expires-on-restart', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }
    await a.auxiliary.prepareCover(request)
    const after = await f.restart(); await after.host.recoverOnStartup()
    await expect(after.auxiliary.prepareCover(request)).rejects.toMatchObject({ code: 'chat_audio_cover_expired' })
    await expect(after.service.submit({ commandId: 'do-not-fallback', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision, coverPreparationOperationId: request.operationId })).rejects.toMatchObject({ code: 'chat_audio_cover_expired' })
    expect(f.request).toHaveBeenCalledOnce()
    expect((await after.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(0)
    const page = await after.db.canonicalUsage({ type: 'scanAuxiliary', input: {} })
    expect(page.observations).toHaveLength(1)
    expect(page.observations[0]?.record).toMatchObject({ operation: 'chat_audio_cover', status: 'succeeded', auxiliaryWorkspaceItemId: 'chat-A' })
  })
  it('rejects stale draft and unsupported speech helper actions without accepting any provider operation', async () => {
    const f = await create(), a = f.current(), draft = await a.save()
    await expect(a.auxiliary.generateLyrics({ operationId: 'speech-helper', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })).rejects.toMatchObject({ code: 'chat_audio_draft_conflict' })
    const changed = await music(f)
    await expect(a.auxiliary.generateLyrics({ operationId: 'stale-helper', workspaceItemId: 'chat-A', expectedDraftRevision: changed.revision - 1 })).rejects.toMatchObject({ code: 'chat_audio_draft_conflict' })
    expect(f.request).not.toHaveBeenCalled(); expect(f.getWorkflow).not.toHaveBeenCalled()
  })
})
