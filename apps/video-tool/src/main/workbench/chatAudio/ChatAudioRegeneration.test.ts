import { fileURLToPath } from 'node:url'
import { createAcceptedGenerationRun, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatAudioMode } from '../../../shared/workbench/chatAudio'
import { execution } from '../../features/generation/audio/AudioProtocolTestFixtures'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { chatAudioMessageId, chatAudioSubmissionId } from './ChatAudioCommandIdentity'
import { chatAudioFixture } from './ChatAudioTestFixture'

type Fixture = Awaited<ReturnType<typeof chatAudioFixture>>
const fixtures: Fixture[] = []
const temporaryDirectory = fileURLToPath(new URL('../../../../../../tmp/', import.meta.url))
const create = async () => {
  const fixture = await chatAudioFixture({ temporaryDirectory })
  fixtures.push(fixture)
  for (const key of ['A', 'B']) {
    const modelConfigId = `music-model-${key}`
    fixture.bindings.set(modelConfigId, {
      ...execution('minimax.music', 'music-3.0', 'minimax_music_v1', {}).binding,
      modelConfigId, providerConnectionId: `music-connection-${key}`,
    })
  }
  return fixture
}
afterEach(async () => { for (const fixture of fixtures.splice(0).reverse()) await fixture.close() })

async function saveMode(fixture: Fixture, mode: ChatAudioMode, key: 'A' | 'B') {
  const service = fixture.current().service
  const current = await service.draft('chat-A')
  return service.saveDraft({
    operationId: `save-${mode}-${key}-${current.revision}`,
    workspaceItemId: 'chat-A', expectedRevision: current.revision,
    draft: {
      ...current.draft, mode,
      [mode]: {
        ...current.draft[mode],
        modelConfigId: `${mode}-model-${key}`,
        prompt: `${key === 'A' ? 'Historical' : 'Next unsent'} ${mode} recipe ${key}`,
        lyrics: mode === 'music' ? `[Verse]\nKeep the literal music recipe ${key}.` : '',
        musicInputMode: mode === 'music' ? 'lyrics' : 'description',
        instrumental: false,
        parameterState: {
          schemaId: mode === 'music' ? 'minimax_music_v1' : 'minimax_speech_v1',
          values: mode === 'music' ? { format: 'mp3' } : {},
        },
      },
    },
  })
}

async function historicalSource(fixture: Fixture) {
  const runtime = fixture.current()
  const saved = await saveMode(fixture, 'speech', 'A')
  const first = await runtime.service.submit({
    commandId: 'source-A', workspaceItemId: 'chat-A', expectedDraftRevision: saved.revision,
  })
  await runtime.host.waitForRun(first.run.id)
  const source = await runtime.host.queries.requireRun(first.run.id)
  expect(source.status).toBe('succeeded')
  const B = await saveMode(fixture, 'speech', 'B')
  fixture.request.mockClear()
  return { runtime, source, B }
}

function historicalCommand(source: GenerationRun, commandId: string, revision: number): StartGenerationCommand {
  const messageId = chatAudioMessageId(commandId)
  return Object.freeze({
    type: 'start_generation', commandId, workflowId: source.workflowId, nodeId: messageId,
    mediaKind: 'audio', submittedBy: 'user', expectedNodeRevision: revision,
    owner: { kind: 'chat' as const, workspaceItemId: 'chat-A', messageId },
    inputSnapshot: source.inputSnapshot, configurationSnapshot: source.configurationSnapshot,
  })
}

async function authorizeIntent(runtime: Fixture['current'] extends () => infer T ? T : never, source: GenerationRun, commandId: string, patch: Record<string, unknown> = {}, badFingerprint = false) {
  const intent = {
    kind: 'chat_audio_regenerate', workspaceItemId: 'chat-A',
    messageId: source.nodeId, runId: source.id, commandId, ...patch,
  }
  return runtime.db.workbench({
    type: 'beginOperation',
    input: {
      id: chatAudioSubmissionId(commandId), kind: 'create_generation',
      fingerprint: badFingerprint ? '0'.repeat(64) : workbenchFingerprint(intent),
      state: 'preparing', privateData: intent, publicResult: {},
    },
  })
}

async function startAuthorized(runtime: ReturnType<Fixture['current']>, command: StartGenerationCommand) {
  const release = runtime.service.owners.authorizeRegeneration(command)
  try { return await runtime.host.startChatAudio(command) }
  finally { release() }
}

async function expectNoAcceptance(fixture: Fixture, commandId: string) {
  const runtime = fixture.current()
  expect(await runtime.service.acceptance({ workspaceItemId: 'chat-A', commandId })).toBeUndefined()
  expect((await runtime.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(1)
  expect(fixture.request).not.toHaveBeenCalled()
}

describe('historical Chat audio regeneration through the real catalog, owner and executor', () => {
  it.each([
    ['speech', 'speech'], ['speech', 'music'], ['music', 'music'], ['music', 'speech'],
  ] as const)('regenerates frozen %s A without replacing the saved %s B draft', async (sourceMode, nextMode) => {
    const fixture = await create()
    const runtime = fixture.current()
    const A = await saveMode(fixture, sourceMode, 'A')
    const first = await runtime.service.submit({
      commandId: 'historical-A', workspaceItemId: 'chat-A', expectedDraftRevision: A.revision,
    })
    await runtime.host.waitForRun(first.run.id)
    expect((await runtime.host.queries.requireRun(first.run.id)).status).toBe('succeeded')
    const original = await runtime.service.message({ workspaceItemId: 'chat-A', messageId: first.messageId })
    const B = await saveMode(fixture, nextMode, 'B')
    expect(B.revision).toBe(A.revision + 1)
    expect(B.draft[nextMode].prompt).not.toBe(A.draft[sourceMode].prompt)
    fixture.request.mockClear()

    const command = {
      workspaceItemId: 'chat-A', messageId: first.messageId, runId: first.run.id,
      commandId: 'regenerate-historical-A',
    }
    const [accepted, replay] = await Promise.all([
      runtime.service.regenerate(command), runtime.service.regenerate(command),
    ])
    expect(accepted.run.id).toBe(replay.run.id)
    expect(accepted.messageId).not.toBe(first.messageId)
    expect(accepted.run.id).not.toBe(first.run.id)
    expect(accepted.run.owner).toEqual({
      kind: 'chat', workspaceItemId: 'chat-A', messageId: accepted.messageId,
    })
    expect(accepted.run.expectedNodeRevision).toBe(B.revision)
    expect(accepted.run.inputSnapshot).toEqual(first.run.inputSnapshot)
    expect(accepted.run.configurationSnapshot).toEqual(first.run.configurationSnapshot)
    await runtime.host.waitForRun(accepted.run.id)
    expect((await runtime.host.queries.requireRun(accepted.run.id)).status).toBe('succeeded')

    const regenerated = await runtime.service.message({ workspaceItemId: 'chat-A', messageId: accepted.messageId })
    expect(regenerated.message).toMatchObject({
      firstRunId: accepted.run.id, attemptCount: 1, mode: sourceMode,
      prompt: A.draft[sourceMode].prompt, lyrics: A.draft[sourceMode].lyrics,
    })
    expect(await runtime.service.message({ workspaceItemId: 'chat-A', messageId: first.messageId })).toEqual(original)
    expect(await runtime.service.draft('chat-A')).toEqual(B)
    expect((await runtime.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(2)
    expect((await runtime.service.acceptance({
      workspaceItemId: 'chat-A', commandId: command.commandId,
    }))?.run.id).toBe(accepted.run.id)
    expect((await runtime.service.regenerate(command)).run.id).toBe(accepted.run.id)
    expect(fixture.request).toHaveBeenCalledOnce()
    const request = fixture.request.mock.calls[0]![0]
    const native = JSON.parse(request.body as string)
    expect(request.method).toBe('POST')
    expect(native.model).toBe(first.run.configurationSnapshot.upstreamModel)
    expect(request.url.pathname).toBe(sourceMode === 'music' ? '/v1/music_generation' : '/v1/t2a_v2')
    expect(sourceMode === 'music' ? native.prompt : native.text).toBe(A.draft[sourceMode].prompt)
    if (sourceMode === 'music') expect(native.lyrics).toBe(A.draft.music.lyrics)
    expect(fixture.getWorkflow).not.toHaveBeenCalled()
  })

  it('keeps ordinary submit snapshot matching at both owner and atomic publication boundaries', async () => {
    const fixture = await create()
    const { runtime, source, B } = await historicalSource(fixture)
    const command = historicalCommand(source, 'ordinary-history-is-not-authority', B.revision)
    await expect(runtime.host.startChatAudio(command)).rejects.toMatchObject({ code: 'chat_audio_snapshot_mismatch' })
    // A process-local marker alone must not relax the SQLite publication guard.
    await expect(startAuthorized(runtime, command)).rejects.toMatchObject({ code: 'chat_audio_snapshot_mismatch' })
    await expectNoAcceptance(fixture, command.commandId)
    expect(await runtime.service.draft('chat-A')).toEqual(B)
  })

  it.each([
    ['other-chat', 'generation_owner_invalid'],
    ['other-message', 'chat_audio_message_missing'],
    ['other-run', 'generation_owner_invalid'],
    ['wrong-command', 'chat_audio_submission_record_invalid'],
    ['wrong-fingerprint', 'chat_audio_submission_record_invalid'],
    ['changed-input', 'chat_audio_snapshot_mismatch'],
    ['changed-configuration', 'chat_audio_snapshot_mismatch'],
    ['changed-reference-identity', 'chat_audio_snapshot_mismatch'],
    ['wrong-destination-message', 'generation_owner_invalid'],
  ] as const)('rejects %s even with a Main process marker and a durable intent', async (caseName, code) => {
    const fixture = await create()
    const { runtime, source, B } = await historicalSource(fixture)
    const commandId = `invalid-regenerate-${caseName}`
    let command = historicalCommand(source, commandId, B.revision)
    const intentPatch = caseName === 'other-chat' ? { workspaceItemId: 'chat-B' }
      : caseName === 'other-message' ? { messageId: 'unrelated-message' }
        : caseName === 'other-run' ? { runId: 'unrelated-run' }
          : caseName === 'wrong-command' ? { commandId: 'another-command' } : {}
    await authorizeIntent(runtime, source, commandId, intentPatch, caseName === 'wrong-fingerprint')
    if (caseName === 'changed-input')
      command = { ...command, inputSnapshot: { ...command.inputSnapshot, prompt: 'Forged historical words' } }
    if (caseName === 'changed-configuration')
      command = { ...command, configurationSnapshot: { ...command.configurationSnapshot, modelConfigId: 'speech-model-B' } }
    if (caseName === 'changed-reference-identity')
      command = { ...command, inputSnapshot: { ...command.inputSnapshot, references: [{ source: { kind: 'workbench_content', contentId: `${'a'.repeat(64)}.wav` }, mediaKind: 'audio', contentHash: 'a'.repeat(64), contentIdentity: `sha256:${'a'.repeat(64)}`, order: 0 }] } }
    if (caseName === 'wrong-destination-message')
      command = { ...command, nodeId: 'forged-destination', owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: 'forged-destination' } }
    await expect(startAuthorized(runtime, command)).rejects.toMatchObject({ code })
    await expectNoAcceptance(fixture, commandId)
    expect(await runtime.service.draft('chat-A')).toEqual(B)
  })

  it('rechecks revision atomically after the authorized owner preflight and preserves newer edits', async () => {
    const fixture = await create()
    const { runtime, source, B } = await historicalSource(fixture)
    const command = historicalCommand(source, 'draft-race-after-preflight', B.revision)
    await authorizeIntent(runtime, source, command.commandId)
    const release = runtime.service.owners.authorizeRegeneration(command)
    try { await runtime.service.owners.validateCommand(command) }
    finally { release() }
    const newer = await saveMode(fixture, 'music', 'B')
    const candidate = createAcceptedGenerationRun(command, 1, {
      clock: { now: () => '2026-10-04T12:00:00.000Z' },
      ids: { nextId: () => 'revision-race-run' },
    })
    await expect(runtime.db.transact(candidate.workflowId, async unit => {
      await unit.claimCommand({
        commandId: candidate.commandId, fingerprint: candidate.commandFingerprint,
        runId: candidate.id, claimedAt: candidate.acceptedAt,
      })
      await unit.insertRun(candidate)
    })).rejects.toMatchObject({ code: 'chat_audio_draft_conflict' })
    expect(await runtime.service.draft('chat-A')).toEqual(newer)
    await expectNoAcceptance(fixture, command.commandId)
  })

  it('rechecks a historical message removed between the service lookup and atomic acceptance', async () => {
    const fixture = await create()
    const { runtime, source, B } = await historicalSource(fixture)
    vi.spyOn(runtime.auxiliary, 'bindForRetry').mockImplementationOnce(async () => {
      const view = await runtime.service.message({ workspaceItemId: 'chat-A', messageId: source.nodeId })
      await runtime.service.trash({
        operationId: 'remove-source-before-publication', workspaceItemId: 'chat-A',
        messageId: source.nodeId, expectedRevision: view.message.revision,
      })
    })
    const commandId = 'source-removed-during-regenerate'
    await expect(runtime.service.regenerate({
      workspaceItemId: 'chat-A', messageId: source.nodeId, runId: source.id, commandId,
    })).rejects.toMatchObject({ code: 'chat_audio_message_missing' })
    expect(await runtime.service.acceptance({ workspaceItemId: 'chat-A', commandId })).toBeUndefined()
    expect((await runtime.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(0)
    expect((await runtime.service.messages({ workspaceItemId: 'chat-A', trash: true })).total).toBe(1)
    expect(await runtime.service.draft('chat-A')).toEqual(B)
    expect(fixture.request).not.toHaveBeenCalled()
  })

  it.each(['missing-model', 'changed-capabilities', 'changed-provider-identity'] as const)('still runs shared executor preflight for %s without sending a request or using draft B', async caseName => {
    const fixture = await create()
    const { runtime, source, B } = await historicalSource(fixture)
    const binding = fixture.bindings.get('speech-model-A')!
    if (caseName === 'missing-model') fixture.bindings.delete('speech-model-A')
    if (caseName === 'changed-capabilities')
      fixture.bindings.set('speech-model-A', { ...binding, capabilityValues: { ...binding.capabilityValues, maxInputChars: 1 } })
    if (caseName === 'changed-provider-identity')
      fixture.bindings.set('speech-model-A', { ...binding, providerConnectionId: 'different-connection' })
    const accepted = await runtime.service.regenerate({
      workspaceItemId: 'chat-A', messageId: source.nodeId, runId: source.id,
      commandId: `preflight-${caseName}`,
    })
    await runtime.host.waitForRun(accepted.run.id)
    const run = await runtime.host.queries.requireRun(accepted.run.id)
    expect(run).toMatchObject({ status: 'failed' })
    expect(run.inputSnapshot).toEqual(source.inputSnapshot)
    expect(run.configurationSnapshot).toEqual(source.configurationSnapshot)
    expect(fixture.request).not.toHaveBeenCalled()
    expect(await runtime.service.draft('chat-A')).toEqual(B)
    expect(fixture.getWorkflow).not.toHaveBeenCalled()
  })

  it('rejects command reuse for another historical source and replays the accepted recipe after restart', async () => {
    const fixture = await create()
    const { runtime, source, B } = await historicalSource(fixture)
    const command = { workspaceItemId: 'chat-A', messageId: source.nodeId, runId: source.id, commandId: 'stable-historical-command' }
    const accepted = await runtime.service.regenerate(command)
    await runtime.host.waitForRun(accepted.run.id)
    await expect(runtime.service.regenerate({
      ...command, messageId: accepted.messageId, runId: accepted.run.id,
    })).rejects.toMatchObject({ code: 'operation_conflict' })
    const restarted = await fixture.restart()
    expect((await restarted.service.regenerate(command)).run.id).toBe(accepted.run.id)
    expect(await restarted.service.draft('chat-A')).toEqual(B)
    expect((await restarted.service.messages({ workspaceItemId: 'chat-A' })).total).toBe(2)
    expect(fixture.request).toHaveBeenCalledOnce()
    expect(fixture.getWorkflow).not.toHaveBeenCalled()
  })
})
