import { describe, expect, it, vi } from 'vitest'
import type { StartGenerationCommand } from '@hoodmagic/generation-core'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { AudioSharedExecutionServices } from '../../features/generation/audio/audioGenerationComposition'
import { execution } from '../../features/generation/audio/AudioProtocolTestFixtures'
import { MiniMaxCoverSession } from '../../features/generation/audio/MiniMaxCoverSession'
import type { StoryboardCellInvocationFactory } from './StoryboardCellInvocationFactory'
import { StoryboardCoverService } from './StoryboardCoverService'

const target = { bookId: 'book', rowId: 'row', columnId: 'audio', cellId: 'cell' }
const request = { operationId: 'cover-1', target, expectedDraftRevision: 3 }
const hash = 'a'.repeat(64), contentId = hash + '.wav', featureId = 'main_only_cover_feature_1234567890'
const references = [{ source: { kind: 'workbench_content', contentId }, origin: 'uploaded_asset', mediaKind: 'audio', contentIdentity: 'sha256:' + hash, contentHash: hash, order: 0 }]
const lyrics = '[Verse]\nThe morning is quiet and warm'
function fixture() {
  let now = 1000, contextToken = 'saved-context', draftRevision = 3
  const operations = new Map<string, WorkbenchOperation>(), roots = new Map<string, unknown>()
  const transport = vi.fn(async (_request: { signal?: AbortSignal }) => ({ status: 200, headers: {}, elapsedMs: 1, body: Buffer.from(JSON.stringify({ base_resp: { status_code: 0 }, cover_feature_id: featureId, formatted_lyrics: lyrics, audio_duration: 7 })) }))
  const original = execution('minimax.music', 'music-cover', 'minimax_music_v1', {})
  const shared = {
    httpClient: { request: transport }, coverSessions: new MiniMaxCoverSession(() => now),
    resolveRuntimeBinding: vi.fn(async () => original.binding),
    resolveReferences: vi.fn(async () => [{ mediaKind: 'audio', durationMs: 7000, sizeBytes: 200, format: 'wav', transport: { kind: 'base64', data: 'ZmFrZQ==' } }]),
  } as unknown as AudioSharedExecutionServices
  const prepareCover = vi.fn(async () => ({ mediaKind: 'audio', inputSnapshot: { references }, configurationSnapshot: { modelConfigId: original.model.id, providerConnectionId: original.model.providerConnectionId, contractVersion: 1 }, contextToken, dependencyGuard: { cells: [{ cellId: 'cell', expectedDraftRevision: draftRevision }] }, contentIds: [contentId], diagnostics: [] }))
  const factory = { prepareCover } as unknown as StoryboardCellInvocationFactory
  const store = { workbench: vi.fn(async ({ type, input }: { type: string; input: Record<string, unknown> }) => {
    if (type === 'listOperations') return [...operations.values()].filter(item => item.state === input.state)
    if (type === 'getOperation') return operations.get(String(input.id))
    if (type === 'beginOperation') { const value = { ...input, revision: 1, createdAt: '', updatedAt: '' } as WorkbenchOperation; operations.set(value.id, value); return value }
    if (type === 'updateOperation') { const previous = operations.get(String(input.id))!; expect(input.expectedRevision).toBe(previous.revision); const value = { ...previous, ...input, revision: previous.revision + 1 } as WorkbenchOperation; operations.set(value.id, value); return value }
    if (type === 'replaceRoots') { roots.set(String(input.ownerId), input.roots); return }
    throw new Error(type)
  }) } as unknown as WorkbenchStorePort
  const create = () => new StoryboardCoverService({ factory, store, shared, now: () => now })
  const service = create()
  const command = (id = request.operationId): StartGenerationCommand => ({ type: 'start_generation', commandId: 'generation-1', workflowId: 'native-book-scope', nodeId: target.cellId, owner: { kind: 'storyboard', ...target }, mediaKind: 'audio', expectedNodeRevision: 4, submittedBy: 'user', inputSnapshot: { version: 4, coverPreparationOperationId: id, references, creation: { intent: 'music', instrumental: false, musicInputMode: 'lyrics', lyrics } }, configurationSnapshot: { modelConfigId: original.model.id, providerConnectionId: original.model.providerConnectionId, adapterId: 'minimax.music', upstreamModel: 'music-cover' } })
  return { service, create, transport, shared, original, prepareCover, command, operations, roots, setTime: (value: number) => { now = value }, changeContext: () => { contextToken = 'changed' }, changeRevision: () => { draftRevision++ } }
}

describe('native Storyboard cover preprocessing', () => {
  it('uses one provider call and a durable receipt, without exposing the feature or mutating cell content', async () => {
    const f = fixture()
    const [first, duplicate] = await Promise.all([f.service.prepare(request), f.service.prepare(request)])
    expect(first).toEqual({ operationId: request.operationId, target, draftRevision: 3, state: 'ready', lyrics })
    expect(duplicate).toEqual(first)
    expect(await f.service.prepare(request)).toEqual(first)
    expect(f.transport).toHaveBeenCalledTimes(1)
    expect(JSON.stringify([...f.operations.values()])).not.toContain(featureId)
    expect(JSON.stringify(first)).not.toMatch(/apiKey|endpoint|feature|filePath/)
    expect(f.prepareCover).toHaveBeenCalledWith(target)
    await f.service.dispose()
    expect([...f.roots.values()].every(value => Array.isArray(value) && value.length === 0)).toBe(true)
  })
  it('binds the private feature only to the originating cell, exact model and exact managed audio', async () => {
    const f = fixture(); await f.service.prepare(request)
    const command = f.command()
    await f.service.bindForSubmission(command)
    const executionInput = { ...f.original, workflowId: command.workflowId, nodeId: command.nodeId, workflowRevision: command.expectedNodeRevision, input: command.inputSnapshot }
    expect(f.shared.coverSessions.consume(executionInput)).toBe(featureId)
    expect(() => f.shared.coverSessions.consume(executionInput)).toThrow(/expired/)
    await expect(f.service.bindForSubmission({ ...command, owner: { kind: 'storyboard', ...target, cellId: 'other' }, nodeId: 'other' })).rejects.toMatchObject({ code: 'storyboard_cover_changed' })
    await expect(f.service.bindForSubmission({ ...command, inputSnapshot: { ...command.inputSnapshot, references: [] } })).rejects.toMatchObject({ code: 'storyboard_cover_changed' })
    await expect(f.service.bindForSubmission({ ...command, configurationSnapshot: { ...command.configurationSnapshot, modelConfigId: 'different-model' } })).rejects.toMatchObject({ code: 'storyboard_cover_changed' })
    await f.service.dispose()
  })
  it('rejects stale saved draft revisions before any provider call', async () => {
    const f = fixture(); f.changeRevision()
    await expect(f.service.prepare(request)).rejects.toMatchObject({ code: 'storyboard_draft_conflict' })
    expect(f.transport).not.toHaveBeenCalled(); await f.service.dispose()
  })
  it('does not repeat an unknown provider outcome on retry or after restart', async () => {
    const f = fixture(); f.transport.mockRejectedValue(new Error('Lost acknowledgement'))
    await expect(f.service.prepare(request)).rejects.toMatchObject({ code: 'storyboard_cover_outcome_unknown' })
    await expect(f.service.prepare(request)).rejects.toMatchObject({ code: 'storyboard_cover_outcome_unknown' })
    const restarted = f.create()
    await expect(restarted.prepare(request)).rejects.toMatchObject({ code: 'storyboard_cover_outcome_unknown' })
    expect(f.transport).toHaveBeenCalledTimes(1)
    await f.service.dispose(); await restarted.dispose()
  })
  it('preserves an unknown provider outcome when shutdown aborts a submitted request', async () => {
    const f = fixture()
    let submitted!: () => void
    const started = new Promise<void>(resolve => { submitted = resolve })
    f.transport.mockImplementationOnce(async ({ signal }) => {
      submitted()
      return await new Promise<never>((_resolve, reject) => {
        const abort = () => reject(new Error('Synthetic shutdown after POST'))
        if (signal?.aborted) abort()
        else signal?.addEventListener('abort', abort, { once: true })
      })
    })
    const pending = expect(f.service.prepare(request)).rejects.toMatchObject({ code: 'storyboard_cover_outcome_unknown' })
    await started
    await f.service.dispose()
    await pending
    expect([...f.operations.values()]).toMatchObject([{ state: 'submission_unknown' }])
    expect([...f.roots.values()].every(value => Array.isArray(value) && value.length === 0)).toBe(true)
    const restarted = f.create()
    await expect(restarted.prepare(request)).rejects.toMatchObject({ code: 'storyboard_cover_outcome_unknown' })
    expect(f.transport).toHaveBeenCalledTimes(1)
    await restarted.dispose()
  })
  it('expires features after restart and never silently generates with the raw reference', async () => {
    const f = fixture(); await f.service.prepare(request)
    const restarted = f.create(); await restarted.initialize()
    await expect(restarted.prepare(request)).rejects.toMatchObject({ code: 'storyboard_cover_expired' })
    await expect(restarted.bindForSubmission(f.command())).rejects.toMatchObject({ code: 'storyboard_cover_expired' })
    expect(f.transport).toHaveBeenCalledTimes(1)
    await f.service.dispose(); await restarted.dispose()
  })
  it('preserves helper ownership and rejects changed envelopes or missing lyrics', async () => {
    const f = fixture(); await f.service.prepare(request)
    await expect(f.service.prepare({ ...request, target: { ...target, rowId: 'other' } })).rejects.toMatchObject({ code: 'storyboard_command_conflict' })
    const command = f.command()
    await expect(f.service.bindForSubmission({ ...command, inputSnapshot: { ...command.inputSnapshot, creation: { intent: 'music', musicInputMode: 'description', instrumental: false } } })).rejects.toMatchObject({ code: 'storyboard_cover_lyrics_required' })
    f.setTime(24 * 60 * 60 * 1000 + 2000)
    await expect(f.service.bindForSubmission(command)).rejects.toMatchObject({ code: 'storyboard_cover_expired' })
    await f.service.dispose()
  })
})
