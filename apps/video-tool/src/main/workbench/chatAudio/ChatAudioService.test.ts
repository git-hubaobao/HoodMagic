import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createAcceptedGenerationRun, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioGenerationInvocationCompiler } from '../../features/generation/audio/AudioGenerationInvocation'
import { chatAudioFixture, chatAudioFixtureBinding, CHAT_AUDIO_FIXTURE_MP3 } from './ChatAudioTestFixture'
import { CanonicalUsageService } from '../../usage/CanonicalUsageService'
import { CHAT_AUDIO_DRAFT_VIDEO_MP4 } from './ChatAudioVideoDraftTestFixture'
import { officialExpandedAudioPresets } from '../../media/registry/officialExpandedAudioContract'

const fixtures: Awaited<ReturnType<typeof chatAudioFixture>>[] = []
const create = async () => { const f = await chatAudioFixture(); fixtures.push(f); return f }
afterEach(async () => { for (const fixture of fixtures.splice(0).reverse()) await fixture.close() })

async function publishVideoDraftOriginal(f: Awaited<ReturnType<typeof chatAudioFixture>>) {
  const a = f.current(), filePath = join(f.root, 'video-draft-fixture.mp4')
  await writeFile(filePath, CHAT_AUDIO_DRAFT_VIDEO_MP4)
  await a.library.initialize()
  const { content } = await a.library.managed.importFile(filePath)
  const [stored] = await a.db.workbench({ type: 'syncSources', input: { sources: [{
    source: { kind: 'managed_file', fileId: content.id }, title: 'Synthetic grey video', contentKind: 'video',
    createdAt: content.createdAt, metadata: { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes },
    placements: [{ scope: { kind: 'local' }, folderId: null }],
  }] } })
  const placement = stored!.placements.find((item) => item.scope.kind === 'local' && !item.deletedAt)!
  return { content, stored: stored!, reference: { entryId: stored!.entry.id, placementId: placement.id, expectedRevision: stored!.entry.revision } }
}

describe('Main video-to-sound draft admission without a selected model', () => {
  it('compiles an immutable registered Kling video snapshot through mocked reference validation, and rejects an empty input first', async () => {
    const f = await create(), a = f.current(), video = await publishVideoDraftOriginal(f)
    const preset = officialExpandedAudioPresets().find((item) => item.adapterId === 'kling.video-to-audio' && item.upstreamModel === 'kling-video-to-audio')!
    const modelConfigId = 'video-sound-model'
    f.bindings.set(modelConfigId, { ...chatAudioFixtureBinding(modelConfigId), adapterId: preset.adapterId, upstreamModel: preset.upstreamModel,
      endpointSchemaId: 'endpoint.kling.v1', endpointConfig: { baseUrl: 'https://api-beijing.klingai.com' },
      capabilitySchemaId: preset.capabilitySchemaId, capabilityValues: preset.capabilityValues })
    const model = await a.factory.describe(modelConfigId, 'Kling video sound')
    const before = await a.service.draft('chat-A')
    const empty = await a.service.saveDraft({ operationId: 'configured-empty-video', workspaceItemId: 'chat-A', expectedRevision: before.revision,
      draft: { ...before.draft, mode: 'video_to_sound', video_to_sound: { ...before.draft.video_to_sound, modelConfigId, prompt: 'Ambient rain', parameterState: { schemaId: model.parameters.schemaId, values: {} } } } })
    await expect(a.service.submit({ commandId: 'reject-empty-before-provider', workspaceItemId: 'chat-A', expectedDraftRevision: empty.revision })).rejects.toMatchObject({ code: 'chat_audio_reference_invalid' })
    await a.service.saveDraft({ operationId: 'configured-single-video', workspaceItemId: 'chat-A', expectedRevision: empty.revision,
      draft: { ...empty.draft, video_to_sound: { ...empty.draft.video_to_sound, references: [video.reference] } } })
    // This is the explicitly simulated resolver seam, not a supplier acceptance.
    const validation = vi.spyOn(a.factory.dependencies, 'validateReferences').mockResolvedValue([])
    const command = await a.factory.compile({ commandId: 'freeze-video-original', messageId: 'video-message', state: await a.service.owners.state('chat-A'), signal: new AbortController().signal })
    expect(command.configurationSnapshot).toMatchObject({ adapterId: 'kling.video-to-audio', upstreamModel: 'kling-video-to-audio', modelConfigId })
    expect(command.inputSnapshot.references).toEqual([expect.objectContaining({ mediaKind: 'video', contentHash: video.content.sha256, source: { kind: 'workbench_content', contentId: video.content.id } })])
    expect(validation).toHaveBeenCalledOnce()
    expect(command).not.toHaveProperty('graphSnapshot')
    expect(f.getWorkflow).not.toHaveBeenCalled()
    expect(f.request).not.toHaveBeenCalled()
  })
  it('publishes exact Main import placement and revision receipts that survive library edits and restart', async () => {
    const f = await create(), a = f.current(), filePath = join(f.root, 'imported-video.mp4')
    await writeFile(filePath, CHAT_AUDIO_DRAFT_VIDEO_MP4)
    await a.library.initialize()
    const target = { scope: { kind: 'local' as const }, folderId: null }
    await a.library.batches.start('import-video-receipt', target, [{ name: 'imported-video.mp4', filePath }])
    await vi.waitFor(async () => expect((await a.library.batches.get('import-video-receipt')).state).toBe('completed'))
    const receipt = await a.library.batches.get('import-video-receipt'), item = receipt.items[0]!
    const stored = await a.library.sources.requireEntry(item.entryId!)
    expect(item).toMatchObject({ state: 'succeeded', placementId: stored.placements.find((placement) => placement.scope.kind === 'local')!.id, entryRevision: stored.entry.revision })
    await a.library.mutate({ type: 'rename_entry', operationId: 'rename-imported-video', entryId: stored.entry.id, expectedRevision: stored.entry.revision, title: 'Renamed after import' })
    expect((await a.library.sources.requireEntry(item.entryId!)).entry.revision).toBeGreaterThan(item.entryRevision!)
    expect(await a.library.batches.start('import-video-receipt', target, [{ name: 'imported-video.mp4', filePath }])).toEqual(receipt)
    const restarted = await f.restart(); await restarted.library.initialize()
    expect(await restarted.library.batches.get('import-video-receipt')).toEqual(receipt)
    expect(f.request).not.toHaveBeenCalled()
  })
  it('saves one real local original, reopens it independently of Canvas and still blocks generation without a model', async () => {
    const f = await create(), a = f.current(), { reference } = await publishVideoDraftOriginal(f)
    const before = await a.service.draft('chat-A')
    const request = { operationId: 'save-unconfigured-video', workspaceItemId: 'chat-A', expectedRevision: before.revision,
      draft: { ...before.draft, mode: 'video_to_sound' as const, video_to_sound: { ...before.draft.video_to_sound, prompt: 'Footsteps in the rain', references: [reference] } } }
    const saved = await a.service.saveDraft(request)
    expect(saved.draft.video_to_sound).toMatchObject({ modelConfigId: null, references: [reference] })
    expect(f.resolveBinding).not.toHaveBeenCalled()
    expect(f.request).not.toHaveBeenCalled()
    const restarted = await f.restart()
    expect(await restarted.service.draft('chat-A')).toEqual(saved)
    await expect(restarted.service.submit({ commandId: 'no-model-video', workspaceItemId: 'chat-A', expectedDraftRevision: saved.revision })).rejects.toMatchObject({ code: 'chat_audio_model_required' })
    expect(f.getWorkflow).not.toHaveBeenCalled()
    expect(f.request).not.toHaveBeenCalled()
  })
  it('rejects a second input, wrong media, removed placement and missing original without replacing the saved draft', async () => {
    const f = await create(), a = f.current(), video = await publishVideoDraftOriginal(f)
    const before = await a.service.draft('chat-A')
    const save = (references: typeof before.draft.video_to_sound.references, operationId: string) => a.service.saveDraft({
      operationId, workspaceItemId: 'chat-A', expectedRevision: before.revision,
      draft: { ...before.draft, mode: 'video_to_sound', video_to_sound: { ...before.draft.video_to_sound, references } },
    })
    await expect(save([video.reference, { ...video.reference, entryId: 'second-video' }], 'reject-two')).rejects.toMatchObject({ code: 'chat_audio_reference_invalid' })
    await expect(save([{ ...video.reference, expectedRevision: video.reference.expectedRevision + 1 }], 'reject-stale')).rejects.toMatchObject({ code: 'chat_audio_reference_changed' })
    await expect(save([{ ...video.reference, placementId: 'removed-placement' }], 'reject-placement')).rejects.toMatchObject({ code: 'chat_audio_reference_changed' })
    const lookup = vi.spyOn(a.library.sources, 'requireEntry')
    for (const contentKind of ['audio', 'image'] as const) {
      lookup.mockResolvedValueOnce({ ...video.stored, entry: { ...video.stored.entry, contentKind } })
      await expect(save([video.reference], `reject-${contentKind}`)).rejects.toMatchObject({ code: 'chat_audio_reference_invalid' })
    }
    lookup.mockRestore()
    await rm((await a.library.managed.resolve(video.content.id)).filePath)
    await expect(save([video.reference], 'reject-missing-original')).rejects.toThrow()
    expect(await a.service.draft('chat-A')).toEqual(before)
    expect(f.resolveBinding).not.toHaveBeenCalled()
    expect(f.request).not.toHaveBeenCalled()
  })
  it('replays an acknowledged save after an original disappears and allows editing other fields without discarding the reference', async () => {
    const f = await create(), a = f.current(), video = await publishVideoDraftOriginal(f)
    const before = await a.service.draft('chat-A')
    const request = { operationId: 'acknowledged-video-draft', workspaceItemId: 'chat-A', expectedRevision: before.revision,
      draft: { ...before.draft, mode: 'video_to_sound' as const, video_to_sound: { ...before.draft.video_to_sound, references: [video.reference] } } }
    const saved = await a.service.saveDraft(request)
    await rm((await a.library.managed.resolve(video.content.id)).filePath)
    const next = await a.service.saveDraft({ operationId: 'edit-missing-video-prompt', workspaceItemId: 'chat-A', expectedRevision: saved.revision,
      draft: { ...saved.draft, video_to_sound: { ...saved.draft.video_to_sound, prompt: 'Keep this description editable' } } })
    expect(next.draft.video_to_sound.references).toEqual([video.reference])
    expect(await a.service.saveDraft(request)).toEqual(saved)
    expect(await a.service.draft('chat-A')).toEqual(next)
    expect(f.request).not.toHaveBeenCalled()
  })
})

describe('standalone Chat audio from authoritative draft through the shared durable executor', () => {
  it('pages real SQLite message and attempt history with returned opaque cursors longer than identity limits without a provider call', async () => {
    const f = await chatAudioFixture({ temporaryDirectory: resolve('../../tmp/creative-harness') }); fixtures.push(f)
    const a = f.current(), saved = await a.save(), state = await a.service.owners.state('chat-A')
    const messageId = `native-page-message-${'m'.repeat(140)}`, firstRunId = `native-page-run-0-${'r'.repeat(110)}`
    const base = await a.factory.compile({ commandId: 'native-page-compiled', messageId, state, signal: new AbortController().signal })
    for (let index = 0; index < 22; index++) {
      const sibling = index === 21, nodeId = sibling ? `native-sibling-${'s'.repeat(140)}` : messageId
      const command: StartGenerationCommand = { ...base, commandId: `native-page-command-${index}`, nodeId, owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: nodeId },
        ...(index > 0 && !sibling ? { submittedBy: 'retry', retryMode: 'same_snapshot', retrySourceRunId: firstRunId } : {}) }
      const at = `2026-11-07T00:00:${String(index).padStart(2, '0')}.000Z`
      // Recorded local failures exercise real ownership, messages and attempts;
      // no runtime start/retry or mock HTTP supplier is invoked to seed them.
      const run: GenerationRun = { ...createAcceptedGenerationRun(command, index + 1, { clock: { now: () => at }, ids: { nextId: () => `native-page-run-${index}-${'r'.repeat(110)}` } }),
        status: 'failed', completedAt: at, error: { code: 'local_history_fixture', message: 'Synthetic recorded failure; no provider submitted.', retryable: false } }
      await a.db.transact(run.workflowId, async unit => {
        expect((await unit.claimCommand({ commandId: run.commandId, fingerprint: run.commandFingerprint, runId: run.id, claimedAt: at })).kind).toBe('claim')
        await unit.insertRun(run)
      })
    }
    const first = await a.service.messages({ workspaceItemId: 'chat-A', limit: 1 })
    expect(first.nextCursor!.length).toBeGreaterThan(256)
    const second = await a.service.messages({ workspaceItemId: 'chat-A', limit: 1, cursor: first.nextCursor! })
    expect(second.items).toHaveLength(1); expect(second.nextCursor).toBeUndefined()
    expect(new Set([...first.items, ...second.items].map(item => item.message.id)).size).toBe(2)
    const target = { workspaceItemId: 'chat-A', messageId }, recent = await a.service.message(target)
    expect(recent.generation.runs).toHaveLength(20); expect(recent.nextAttemptCursor!.length).toBeGreaterThan(256)
    const older = await a.service.message({ ...target, cursor: recent.nextAttemptCursor! })
    expect(older.generation.runs.map(run => run.id)).toEqual([firstRunId]); expect(older.nextAttemptCursor).toBeUndefined()
    const foreignCursor = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(first.nextCursor!, 'base64url').toString('utf8')), workspace: 'chat-B' })).toString('base64url')
    await expect(a.service.messages({ workspaceItemId: 'chat-A', cursor: foreignCursor })).rejects.toMatchObject({ code: 'invalid_chat_audio_cursor' })
    for (const cursor of ['', 'x'.repeat(2049)]) {
      await expect(a.service.messages({ workspaceItemId: 'chat-A', cursor })).rejects.toMatchObject({ code: 'invalid_chat_audio_cursor' })
      await expect(a.service.message({ ...target, cursor })).rejects.toMatchObject({ code: 'invalid_chat_audio_cursor' })
    }
    await expect(a.service.draft('x'.repeat(257))).rejects.toMatchObject({ code: 'generation_owner_invalid' })
    expect(await a.service.draft('chat-A')).toEqual(saved)
    expect(f.request).not.toHaveBeenCalled(); expect(f.getWorkflow).not.toHaveBeenCalled()
  })

  it('regenerates into a new message exactly once and preserves the current draft', async () => {
    const f = await create(), a = f.current(), draft = await a.save()
    const first = await a.service.submit({ commandId: 'original-message', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
    await a.host.waitForRun(first.run.id)
    const before = await a.service.draft('chat-A')
    const target = { workspaceItemId: 'chat-A', messageId: first.messageId, runId: first.run.id }
    const recipe = await a.service.recipe(target)
    expect(recipe.draft.prompt).toBe(first.run.inputSnapshot.prompt)
    expect(JSON.stringify(recipe)).not.toMatch(/contentHash|filePath|apiKey/)
    const [second, duplicate] = await Promise.all([a.service.regenerate({...target, commandId:'new-message'}), a.service.regenerate({...target, commandId:'new-message'})])
    expect(second.messageId).not.toBe(first.messageId)
    expect(second.run.id).toBe(duplicate.run.id)
    await a.host.waitForRun(second.run.id)
    expect((await a.service.messages({workspaceItemId:'chat-A'})).items).toHaveLength(2)
    expect(await a.service.draft('chat-A')).toEqual(before)
    expect(f.request).toHaveBeenCalledTimes(2)
    await expect(a.service.regenerate({...target, workspaceItemId:'chat-B', commandId:'wrong-owner'})).rejects.toThrow()
  })
  it('does not claim remote cancellation and keeps a late confirmed result and usage without resubmission', async () => {
    const f = await create(), a = f.current()
    let release!: () => void
    f.setGate(new Promise<void>((resolve) => { release = resolve }))
    const usage = new CanonicalUsageService({ store: a.db, dataDirectory: f.root, dataPath: join(f.root, 'data.json'), readData: async () => f.data, getWorkflow: f.getWorkflow, getArtifacts: (id) => a.host.queries.getArtifacts(id) })
    try {
      await usage.initialize()
      const draft = await a.save(), accepted = await a.service.submit({ commandId: 'cancel-with-usage', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
      await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce())
      await expect(a.service.cancel({ workspaceItemId: 'chat-A', messageId: accepted.messageId, runId: accepted.run.id, commandId: 'cancel-this-run' })).rejects.toMatchObject({ code: 'cancel_unknown' })
      release(); await a.host.waitForIdle()
      const page = await usage.query({ timezone: 'UTC' })
      expect(page.summary).toMatchObject({ totalAttempts: 1, cancelledAttempts: 0, succeededAttempts: 1 })
      expect(page.items[0]!.metrics).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'characters', value: 17 })]))
      expect(await a.host.queries.requireRun(accepted.run.id)).toMatchObject({ status: 'succeeded' })
      const completed = await a.host.queries.requireRun(accepted.run.id)
      expect(completed.artifactIds).toHaveLength(1)
      await usage.dispose()
      const reopened = await f.restart()
      await reopened.host.recoverOnStartup()
      await reopened.host.waitForIdle()
      expect(await reopened.host.queries.requireRun(accepted.run.id)).toMatchObject({ status: 'succeeded', artifactIds: completed.artifactIds })
      expect(f.request).toHaveBeenCalledOnce()
    } finally { release(); await usage.dispose() }
  })
  it('persists provider usage before local saving fails and recovers after restart without another POST', async () => {
    const f = await create(), a = f.current()
    const openUsage = () => {
      const current = f.current()
      return new CanonicalUsageService({ store: current.db, dataDirectory: f.root, dataPath: join(f.root, 'data.json'), readData: async () => f.data, getWorkflow: f.getWorkflow, getArtifacts: (id) => current.host.queries.getArtifacts(id) })
    }
    let usage = openUsage()
    try {
      await usage.initialize()
      const saving = vi.spyOn(a.artifactStore, 'createStagedSink').mockImplementationOnce(async () => {
        const recorded = await usage.query({ timezone: 'UTC' })
        expect(recorded.items[0]!.metrics).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'characters', value: 17 })]))
        throw new Error('Injected output disk failure')
      })
      const draft = await a.save()
      const accepted = await a.service.submit({ commandId: 'audio-save-fails', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
      await a.host.waitForRun(accepted.run.id)
      expect(saving).toHaveBeenCalledOnce()
      expect(await a.host.queries.requireRun(accepted.run.id)).toMatchObject({ status: 'failed', error: { code: 'audio_result_save_failed' } })
      const first = await usage.query({ timezone: 'UTC' })
      expect(first.items[0]!.metrics).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'characters', value: 17 })]))
      await usage.dispose()
      const restarted = await f.restart()
      usage = openUsage(); await usage.initialize()
      const recovered = await restarted.service.recover({ workspaceItemId: 'chat-A', messageId: accepted.messageId, runId: accepted.run.id, commandId: 'restore-audio-only' })
      await restarted.host.waitForIdle()
      expect(await restarted.host.queries.requireRun(recovered.run.id)).toMatchObject({ status: 'succeeded', submittedBy: 'recovery', retrySourceRunId: accepted.run.id })
      expect((await usage.query({ timezone: 'UTC' })).items.find((item) => item.runId === accepted.run.id)!.metrics).toEqual(first.items[0]!.metrics)
      expect((await usage.query({ timezone: 'UTC' })).summary.totalAttempts).toBe(1)
      expect(f.request).toHaveBeenCalledOnce()
    } finally { await usage.dispose() }
  })
  it('retains reported native usage when the provider result is invalid', async () => {
    const f = await create(), a = f.current()
    f.request.mockResolvedValueOnce({ status: 200, headers: {}, elapsedMs: 1, body: Buffer.from(JSON.stringify({ base_resp: { status_code: 0 }, data: { status: 2, audio: 'invalid-hex' }, extra_info: { usage_characters: 17, audio_length: 26 } })) })
    const usage = new CanonicalUsageService({ store: a.db, dataDirectory: f.root, dataPath: join(f.root, 'data.json'), readData: async () => f.data, getWorkflow: f.getWorkflow, getArtifacts: (id) => a.host.queries.getArtifacts(id) })
    try {
      await usage.initialize()
      const draft = await a.save(), accepted = await a.service.submit({ commandId: 'invalid-audio', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
      await a.host.waitForRun(accepted.run.id)
      const page = await usage.query({ timezone: 'UTC' })
      expect(page.summary).toMatchObject({ failedAttempts: 1, totalAttempts: 1, unavailableAttempts: 1 })
      expect(page.items[0]!.metrics).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'characters', value: 17 }), expect.objectContaining({ name: 'audio_duration_ms', value: 26 })]))
      expect(f.request).toHaveBeenCalledOnce()
    } finally { await usage.dispose() }
  })
  it('records native audio usage from the actual shared executor and locates its independent Chat', async () => {
    const f = await create(), a = f.current()
    const usage = new CanonicalUsageService({ store: a.db, dataDirectory: f.root, dataPath: join(f.root, 'data.json'), readData: async () => f.data, getWorkflow: f.getWorkflow, getArtifacts: (id) => a.host.queries.getArtifacts(id) })
    try {
      await usage.initialize()
      const draft = await a.save()
      const accepted = await a.service.submit({ commandId: 'audio-usage-integration', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
      await a.host.waitForRun(accepted.run.id)
      const page = await usage.query({ timezone: 'UTC', mediaKind: 'audio' })
      expect(page.summary).toMatchObject({ totalAttempts: 1, confirmedTokens: 0, unavailableAttempts: 1 })
      expect(page.items[0]!.metrics).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'characters', value: 17 }),
        expect.objectContaining({ name: 'audio_duration_ms', value: 26 }),
      ]))
      expect(await usage.locate(page.items[0]!.attemptId)).toEqual({ available: true, owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: accepted.messageId }, runId: accepted.run.id })
      expect(f.getWorkflow).not.toHaveBeenCalled()
      expect(f.request).toHaveBeenCalledOnce()
    } finally { await usage.dispose() }
  })
  it('runs in an empty profile with no Canvas and preserves the playable original and selection after restart', async () => {
    const f = await create(), a = f.current(), draft = await a.save()
    const accepted = await a.service.submit({ commandId: 'submit-A', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
    await a.host.waitForRun(accepted.run.id)
    const view = await a.service.message({ workspaceItemId: 'chat-A', messageId: accepted.messageId })
    expect(view.generation.runs[0]).toMatchObject({ status: 'succeeded', owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: accepted.messageId } })
    expect(view.generation.runs[0]!.graphSnapshot).toBeUndefined()
    const artifact = view.generation.activeArtifact!; expect(artifact).toBeDefined()
    const original = await a.artifactStore.resolve(artifact.id); expect(original).toBeDefined()
    expect(await readFile(original!.filePath)).toEqual(CHAT_AUDIO_FIXTURE_MP3)
    expect(f.getWorkflow).not.toHaveBeenCalled(); expect(f.request).toHaveBeenCalledOnce()
    const after = await f.restart(); await after.host.recoverOnStartup()
    const restored = await after.service.message({ workspaceItemId: 'chat-A', messageId: accepted.messageId })
    expect(restored.generation.activeArtifact?.id).toBe(artifact.id)
    expect((await after.service.draft('chat-A')).draft.speech.prompt).toBe(draft.draft.speech.prompt)
    expect(f.request).toHaveBeenCalledOnce(); expect(f.getWorkflow).not.toHaveBeenCalled()
    expect((await readdir(f.root)).some((name) => /workflow|canvas/i.test(name))).toBe(false)
  })
  it('deduplicates concurrent command delivery and lookup after editing the next draft', async () => {
    const f = await create(), a = f.current(), draft = await a.save()
    const request = { commandId: 'same-command', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }
    const [first, replay] = await Promise.all([a.service.submit(request), a.service.submit(request)])
    expect(first.run.id).toBe(replay.run.id)
    await a.save('chat-A', 'The next draft B stays untouched')
    expect((await a.service.submit(request)).run.id).toBe(first.run.id)
    await a.host.waitForRun(first.run.id)
    expect((await a.service.draft('chat-A')).draft.speech.prompt).toBe('The next draft B stays untouched')
    expect(f.request).toHaveBeenCalledOnce()
    await expect(a.service.submit({ ...request, expectedDraftRevision: draft.revision + 1 })).rejects.toMatchObject({ code: 'operation_conflict' })
    expect((await a.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(1)
  })
  it('preserves acceptance if the auxiliary acknowledgement fails, without treating refresh as a create retry', async () => {
    const f = await create(), a = f.current(), draft = await a.save(); f.failNextAcceptanceJournal()
    const accepted = await a.service.submit({ commandId: 'lost-journal-reply', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
    expect(a.reportFailure).toHaveBeenCalledWith('chat_audio_acceptance_journal_pending')
    expect((await a.service.acceptance({ workspaceItemId: 'chat-A', commandId: 'lost-journal-reply' }))?.run.id).toBe(accepted.run.id)
    await a.host.waitForRun(accepted.run.id)
    expect(f.request).toHaveBeenCalledOnce()
  })
  it('isolates two simultaneous Chats, models, message selections and cancellation authority', async () => {
    const f = await create(), a = f.current()
    const [draftA, draftB] = await Promise.all([a.save('chat-A', 'Original from A', 'speech-model-A'), a.save('chat-B', 'Original from B', 'speech-model-B')])
    const [A, B] = await Promise.all([a.service.submit({ commandId: 'A', workspaceItemId: 'chat-A', expectedDraftRevision: draftA.revision }), a.service.submit({ commandId: 'B', workspaceItemId: 'chat-B', expectedDraftRevision: draftB.revision })])
    await a.host.waitForIdle()
    expect(A.run.workflowId).not.toBe(B.run.workflowId)
    expect(A.messageId).not.toBe(B.messageId)
    const pages = await Promise.all([a.service.messages({ workspaceItemId: 'chat-A' }), a.service.messages({ workspaceItemId: 'chat-B' })])
    expect(pages.map((page) => page.items.map((item) => item.message.prompt))).toEqual([['Original from A'], ['Original from B']])
    await expect(a.service.cancel({ commandId: 'cross-owner', workspaceItemId: 'chat-A', messageId: A.messageId, runId: B.run.id })).rejects.toMatchObject({ code: 'generation_owner_invalid' })
    await expect(a.service.output({ workspaceItemId: 'chat-A', messageId: A.messageId, runId: B.run.id, artifactId: pages[1]!.items[0]!.generation.activeArtifact!.id })).rejects.toMatchObject({ code: 'generation_owner_invalid' })
    expect(f.request).toHaveBeenCalledTimes(2)
    expect(f.getWorkflow).not.toHaveBeenCalled()
  })
  it('retries the accepted snapshot as a new attempt on the same message instead of using the next draft', async () => {
    const f = await create(), a = f.current(), draft = await a.save(); f.setProviderStatus(401)
    const first = await a.service.submit({ commandId: 'first', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
    await a.host.waitForRun(first.run.id)
    expect((await a.host.queries.requireRun(first.run.id)).status).toBe('failed')
    await a.save('chat-A', 'Do not submit this next draft'); f.setProviderStatus(200)
    const target = { workspaceItemId: 'chat-A', messageId: first.messageId, runId: first.run.id, commandId: 'explicit-retry' }
    const retry = await a.service.retry(target); await a.host.waitForRun(retry.run.id)
    expect(retry.run.id).not.toBe(first.run.id); expect(retry.messageId).toBe(first.messageId)
    expect(retry.run.inputSnapshot).toEqual(first.run.inputSnapshot)
    expect((await a.service.retry(target)).run.id).toBe(retry.run.id)
    expect((await a.service.message({ workspaceItemId: target.workspaceItemId, messageId: target.messageId })).message.attemptCount).toBe(2)
    expect((await a.service.draft('chat-A')).draft.speech.prompt).toBe('Do not submit this next draft')
    expect(f.request).toHaveBeenCalledTimes(2); expect(f.getWorkflow).not.toHaveBeenCalled()
  })
  it('rejects stale draft, forged graph fields and disabled generation before any provider request', async () => {
    const f = await create(), a = f.current(), draft = await a.save()
    await expect(a.service.submit({ commandId: 'stale', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision - 1 })).rejects.toMatchObject({ code: 'chat_audio_draft_conflict' })
    await expect(a.service.submit({ commandId: 'forged', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision, workflowId: 'pretend-canvas' } as never)).rejects.toMatchObject({ code: 'invalid_chat_audio_request' })
    f.setEnabled(false)
    expect(await a.service.configuration()).toEqual({ enabled: false, models: [] })
    await expect(a.service.submit({ commandId: 'disabled', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })).rejects.toMatchObject({ code: 'chat_audio_disabled' })
    expect(f.request).not.toHaveBeenCalled()
  })
  it('tombstones a removed Chat before recovery and never recreates it from a stored draft', async () => {
    const f = await create(), a = f.current(), draft = await a.save()
    const first = await a.service.submit({ commandId: 'first', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }); await a.host.waitForRun(first.run.id)
    f.data.workspaceItems = f.data.workspaceItems.filter((item) => item.id !== 'chat-A')
    const after = await f.restart(); await after.host.recoverOnStartup()
    expect((await after.db.workbench({ type: 'chatAudioState', input: { workspaceItemId: 'chat-A' } }))?.scope.deletedAt).toBeTruthy()
    await expect(after.service.draft('chat-A')).rejects.toMatchObject({ code: 'chat_audio_owner_deleted' })
    expect((await after.service.acceptance({ workspaceItemId: 'chat-A', commandId: 'first' }))?.run.id).toBe(first.run.id)
    expect(f.request).toHaveBeenCalledOnce(); expect(f.getWorkflow).not.toHaveBeenCalled()
  })
  it('hides and restores a message without deleting its immutable original or resetting attempts', async () => {
    const f = await create(), a = f.current(), draft = await a.save()
    const first = await a.service.submit({ commandId: 'first', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }); await a.host.waitForRun(first.run.id)
    const target = { workspaceItemId: 'chat-A', messageId: first.messageId }
    const view = await a.service.message(target)
    const removed = await a.service.trash({ ...target, operationId: 'hide', expectedRevision: view.message.revision })
    expect((await a.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(0)
    expect((await a.service.messages({ workspaceItemId: 'chat-A', trash: true })).items[0]!.generation.activeArtifact?.id).toBe(view.generation.activeArtifact?.id)
    await a.service.trash({ ...target, operationId: 'restore', expectedRevision: removed.revision, restore: true })
    expect((await a.service.messages({ workspaceItemId: 'chat-A' })).items[0]!.message.attemptCount).toBe(1)
    expect(await a.artifactStore.resolve(view.generation.activeArtifact!.id)).toBeDefined()
    expect(f.request).toHaveBeenCalledOnce()
  })
  it('compiles an accepted V4 speech invocation without secret or fabricated node content', async () => {
    const f = await create(), a = f.current(), draft = await a.save()
    const first = await a.service.submit({ commandId: 'frozen', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }); await a.host.waitForRun(first.run.id)
    const compiled = await new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: f.resolveBinding }).compile(first.run)
    expect(compiled.creation).toEqual({ intent: 'speech' })
    expect(compiled.prompt).toBe(draft.draft.speech.prompt)
    expect(JSON.stringify(first.run)).not.toContain('chat-audio-fixture-only')
    expect(first.run.inputSnapshot).not.toHaveProperty('speechText')
    expect(f.getWorkflow).not.toHaveBeenCalled()
  })
})
