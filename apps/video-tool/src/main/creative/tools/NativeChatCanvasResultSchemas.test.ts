import { execFile } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { chatAudioFixture } from '../../workbench/chatAudio/ChatAudioTestFixture'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { createNativeCanvasNodes } from './NativeCanvasCreation'
import { nativeChatCanvasResultSchemaNames, projectNativeChatCanvasResult, schemaForNativeChatCanvasResult, validateNativeChatCanvasResult } from './NativeChatCanvasResultSchemas'
import { nativeCanvasTestCatalog } from './NativeCanvasTestFixtures'

const check = (name: string, value: unknown): unknown => {
  const result = projectNativeChatCanvasResult(name, value)
  expect(() => validateNativeChatCanvasResult(name, result)).not.toThrow()
  return result
}
describe('complete native Chat and Canvas result contracts', () => {
  it('reproduces the checked-in schema from the current native TypeScript contracts, with every ref resolved and no untyped objects', async () => {
    const result = await promisify(execFile)(process.execPath, [path.resolve('../../scripts/generate-native-output-schemas.mjs'), '--check'], { windowsHide: true })
    expect(JSON.parse(result.stdout).tools).toBe(nativeChatCanvasResultSchemaNames.length)
    for (const name of nativeChatCanvasResultSchemaNames) {
      const schema = schemaForNativeChatCanvasResult(name)!, definitions = schema.$defs as Record<string, unknown>
      const visit = (value: unknown): void => {
        if (!value || typeof value !== 'object') return
        if (Array.isArray(value)) { value.forEach(visit); return }
        const object = value as Record<string, unknown>
        if (typeof object.$ref === 'string') expect(definitions).toHaveProperty(object.$ref.slice(8))
        if (object.type === 'object') { expect(object).toHaveProperty('properties'); expect(object.additionalProperties).not.toBe(true) }
        Object.values(object).forEach(visit)
      }
      visit(schema)
    }
    expect(JSON.stringify(schemaForNativeChatCanvasResult('chat_text_read'))).not.toContain('storyboardInput')
    expect(schemaForNativeChatCanvasResult('unimplemented_optional_tool')).toBeUndefined()
  })
  it('validates actual SQLite Chat text drafts, body revisions, human edits, versions and restores', async () => {
    const parent = path.resolve('../../tmp/native-output-schemas'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'chat-')), db = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
    const service = new ChatTextService({ store: db, chatExists: async id => id === 'chat-native' })
    try {
      check('chat_text_draft', await service.draft('chat-native'))
      check('chat_text_save_draft', await service.saveDraft({ operationId: 'draft', workspaceItemId: 'chat-native', expectedRevision: 0, text: 'Draft', modelConfigId: null }))
      const message = await service.write({ operationId: 'new-body', workspaceItemId: 'chat-native', expectedRevision: 0, role: 'assistant', text: 'Original body' })
      check('chat_text_write', message); check('chat_text_read', await service.get({ workspaceItemId: 'chat-native', messageId: message.id }))
      check('chat_text_read', await service.get({ workspaceItemId: 'chat-native', messageId: 'absent' }))
      const human = await service.write({ operationId: 'human-body', workspaceItemId: 'chat-native', messageId: message.id, expectedRevision: message.revision, role: 'assistant', text: 'Human revised body' })
      check('chat_text_list', await service.messages({ workspaceItemId: 'chat-native', limit: 1 }))
      check('chat_text_versions', await service.versions({ workspaceItemId: 'chat-native', messageId: message.id }))
      expect(check('chat_text_restore', await service.restore({ operationId: 'restore-original', workspaceItemId: 'chat-native', messageId: message.id, expectedRevision: human.revision, sourceRevision: message.revision }))).toMatchObject({ text: 'Original body', revision: 3 })
    } finally { await db.close() }
  })
  it('projects generated local render receipts, including an unknown original and an absent job', () => {
    const receipt = { workflowId: 'canvas', operationId: 'original-job', nodeId: 'sequence',
      state: 'running', sequenceRevision: 3, current: true }
    expect(check('canvas_render_sequence', { ...receipt, filePath: 'private.mp4' })).toEqual(receipt)
    const finished = { ...receipt, state: 'succeeded', current: false, durationMs: 5000,
      artifacts: [{ role: 'video', contentId: 'managed-video', previewUrl: 'hoodmagic://managed-video' }] }
    expect(check('canvas_render_sequence_read', finished)).toEqual(finished)
    expect(check('canvas_render_sequence_read', { ...receipt, state: 'unknown', errorCode: 'local_media_interrupted' }))
      .toMatchObject({ operationId: 'original-job', state: 'unknown' })
    expect(check('canvas_render_sequence_read', null)).toBeNull()
    expect(() => validateNativeChatCanvasResult('canvas_render_sequence', null)).toThrow()
    expect(() => validateNativeChatCanvasResult('canvas_render_sequence_read', { ...finished,
      artifacts: [{ ...finished.artifacts[0], role: 'audio' }] })).toThrow()
  })
  it('validates real native Canvas command returns and every shared media constructor without stripping editable data or permanent identities', async () => {
    const parent = path.resolve('../../tmp/native-output-schemas'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'canvas-')), repository = new WorkflowRepository({ dataDirectory: root, generationRuntimeV2: true })
    const workflow = await repository.getPrimaryWorkflow('native-owner', createCanvasPrimaryWorkflow)
    check('canvas_read', workflow)
    const result = await repository.applyCanvasCommand({ commandId: 'native-output-nodes', workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: createNativeCanvasNodes(nativeCanvasTestCatalog, ['image', 'text', 'video', 'audio'].map(kind => ({ kind, key: kind, position: { x: 0, y: 0 } })) as Parameters<typeof createNativeCanvasNodes>[1]) }] })
    expect(check('canvas_create_nodes', result)).toEqual({ ...result, workflow: { ...result.workflow, appliedCanvasCommands: undefined } })
    expect(() => validateNativeChatCanvasResult('canvas_apply', { ...result, changedNodeIds: [42] })).toThrow()
    expect(() => validateNativeChatCanvasResult('canvas_read', { ...workflow, unknownExtra: true })).toThrow('unknownExtra')
  })
  it('validates actual standalone Chat audio draft, acceptance, successful run/artifact and selection, with mocked provider bytes', async () => {
    const fixture = await chatAudioFixture({ temporaryDirectory: path.resolve('../../tmp/native-output-schemas') })
    try {
      const a = fixture.current(), draft = await a.save()
      check('chat_audio_draft', await a.service.draft('chat-A')); check('chat_audio_save_draft', draft)
      const accepted = await a.service.submit({ commandId: 'native-output-audio', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
      check('chat_audio_generate', accepted); await a.host.waitForIdle()
      const message = await a.service.message({ workspaceItemId: 'chat-A', messageId: accepted.messageId })
      const output = check('chat_audio_read', message) as { generation: { runs: { status: string }[]; artifacts: { id: string }[] } }
      expect(output.generation.runs[0]!.status).toBe('succeeded'); expect(output.generation.artifacts).toHaveLength(1)
      expect(JSON.stringify(output)).not.toContain('credentials'); expect(JSON.stringify(output)).not.toContain('configurationSnapshot')
      check('chat_audio_list', await a.service.messages({ workspaceItemId: 'chat-A' }))
      check('chat_audio_pin', await a.service.pin({ commandId: 'pin-audio-output', workspaceItemId: 'chat-A', messageId: accepted.messageId, runId: accepted.run.id, artifactId: output.generation.artifacts[0]!.id, expectedSelectionRevision: message.generation.selection!.revision }))
    } finally { await fixture.close() }
  })
  it('keeps raw video/private paths and generation snapshots inside Main while retaining known failure/unknown states', () => {
    const now = '2026-11-13T00:00:00Z'
    const raw = { workspaceItemId: 'chat', taskId: 'video', state: 'unknown', task: { id: 'video', status: 'unknown', provider: 'volcengine', model: 'actual-native-model', createdAt: now, updatedAt: now, conversationId: 'chat', localFilePath: 'C:/private/original.mp4', localFileUrl: 'file:///private/original.mp4', providerBaseUrl: 'https://private.invalid', acceptedRecipe: { secret: true }, raw: { access_token: 'fixture-private' } } }
    const output = check('chat_video_read', raw)
    expect(output).toEqual({ workspaceItemId: 'chat', taskId: 'video', state: 'unknown', task: { id: 'video', status: 'unknown', provider: 'volcengine', model: 'actual-native-model', createdAt: now, updatedAt: now, conversationId: 'chat' } })
    expect(() => validateNativeChatCanvasResult('chat_video_read', raw)).toThrow()
    expect(() => projectNativeChatCanvasResult('chat_video_read', { ...raw, task: { ...raw.task, status: 'invented_success' } })).toThrow()
    check('canvas_bind_asset', { ok: false, code: 'workflow_revision_conflict' }); check('canvas_detach_asset', { ok: true, workflowId: 'w', workflowRevision: 3, nodeId: 'node', assetId: 'asset' })
  })
  it('preserves the original candidate identities without exposing paths', () => {
    const acknowledgement = {
      ok: true, workflowId: 'workflow', workflowRevision: 3, nodeId: 'node', assetId: 'asset',
      adoptedCandidate: { runId: 'original-run', artifactId: 'original-artifact', active: false },
    }
    expect(check('canvas_bind_asset', {
      ...acknowledgement,
      adoptedCandidate: { ...acknowledgement.adoptedCandidate, localFilePath: 'C:/fixture/original.png' },
    })).toEqual(acknowledgement)
    expect(() => validateNativeChatCanvasResult('canvas_bind_asset', {
      ...acknowledgement, adoptedCandidate: { runId: 'orphaned-run', active: true },
    })).toThrow()
  })
  it('keeps exact AV workflow lineage in the closed native recipe DTO without exposing files', () => {
    const source = { edgeId: 'picture-link', sourceNodeId: 'separator', sourcePort: 'silentVideo', targetTrack: 'sequencePicture',
      contentId: `${'a'.repeat(64)}.mp4`, contentHash: 'a'.repeat(64), durationMs: 2500 }
    const receipt = { workflowId: 'workflow', operationId: 'film-1', nodeId: 'named-output', state: 'succeeded',
      name: 'Opening', workflowRun: true, current: false, durationMs: 2500,
      lineage: { graphRevision: 3, sequenceRevision: 1, upstreamOperationId: 'separation-1', inputs: [source] } }
    expect(check('canvas_run_local_media_recipe', receipt)).toEqual(receipt)
    expect(check('canvas_run_local_media_recipe_read', { ...receipt, lineage: { ...receipt.lineage,
      inputs: [{ ...source, filePath: 'C:/private/file.mp4' }] } })).toEqual(receipt)
    expect(() => validateNativeChatCanvasResult('canvas_run_local_media_recipe_read', { ...receipt, lineage: { ...receipt.lineage,
      inputs: [{ ...source, targetTrack: 'anotherTrack' }] } })).toThrow()
  })

})
