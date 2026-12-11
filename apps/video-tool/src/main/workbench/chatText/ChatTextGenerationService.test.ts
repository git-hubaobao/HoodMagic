import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { FileTextContentStore } from '../../features/generation/text/FileTextContentStore'
import { FileTextOutputCheckpointStore } from '../../features/generation/text/TextOutputCheckpointStore'
import { TextGenerationExecutor } from '../../features/generation/text/TextGenerationExecutor'
import { TextGenerationRuntime } from '../../features/generation/text/TextGenerationRuntime'
import { TextMaterializer } from '../../features/generation/text/TextMaterializer'
import { ChatTextService } from './ChatTextService'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const directory = resolve('../../tmp/creative-harness'); await mkdir(directory, { recursive: true })
  const root = await mkdtemp(join(directory, 'native-chat-text-'))
  const getWorkflow = vi.fn(async (): Promise<never> => { throw new Error('Native Chat must never read a Canvas document') })
  let gate: Promise<void> | undefined, uncertain = false
  const generate = vi.fn(async () => { await gate; if (uncertain) throw Object.assign(new Error('Fixture response lost'), { code: 'responses_stream_incomplete', textExecutionOutcome: 'unknown' }); return { text: '原生文本真实产物', model: 'fixture-text', warnings: [] } })
  const build = () => {
    const db = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
    const host = new GenerationRuntimeHost({ dataDirectory: root, store: db, getWorkflow, shutdownDrainMs: 3000 })
    const contentStore = new FileTextContentStore(root)
    host.registerExecutor(new TextGenerationExecutor({ generate }, undefined, undefined, new TextMaterializer({ contentStore }), undefined, new FileTextOutputCheckpointStore(root)))
    const textRuntime = new TextGenerationRuntime({ host, contentStore, getWorkflow, resolveModelConfig: async id => ({ supportsImageInput: false, runtimeBinding: { modelConfigId: id, providerProfileId: 'fixture-profile', providerConnectionId: 'fixture-account', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'fixture-text' } }) })
    const service = new ChatTextService({ store: db, chatExists: async id => ['chat-a', 'chat-b'].includes(id), generation: { host, textRuntime, listModels: async () => [{ id: 'fixture-model', name: 'Fixture' }], listWorkspaceIds: async () => ['chat-a', 'chat-b'] } })
    const save = async (text = '生成一段中文文案') => { const before = await service.draft('chat-a'); return service.saveDraft({ operationId: `save-${before.revision}`, workspaceItemId: 'chat-a', expectedRevision: before.revision, text, modelConfigId: 'fixture-model' }) }
    return { db, host, service, save, close: async () => { await host.waitForIdle(); await host.dispose() } }
  }
  let active = build()
  const f = { root, getWorkflow, generate, current: () => active, setGate(value: Promise<void>) { gate = value }, setUncertain() { uncertain = true }, restart: async () => { await active.close(); active = build(); return active } }
  cleanup.push(async () => { await active.close(); await rm(root, { recursive: true, force: true }) })
  return f
}

describe('native Chat text production generation lifecycle with a local executor fixture', () => {
  it('persists draft, prompt, assistant message, run and artifact without a hidden Canvas and recovers on restart', async () => {
    const f = await fixture(), a = f.current(), draft = await a.save()
    const accepted = await a.service.submit({ commandId: 'text-command', workspaceItemId: 'chat-a', expectedDraftRevision: draft.revision })
    await a.host.waitForRun(accepted.run.id)
    const complete = await a.service.generationView({ workspaceItemId: 'chat-a', runId: accepted.run.id })
    expect(complete.run).toMatchObject({ status: 'succeeded', mediaKind: 'text', owner: { kind: 'chat', workspaceItemId: 'chat-a', messageId: accepted.messageId } })
    expect(complete.artifacts).toHaveLength(1); expect(complete.outputs).toEqual([expect.objectContaining({ text: '原生文本真实产物', outcome: 'applied', adoptedRevision: 2 })])
    expect((await a.service.messages({ workspaceItemId: 'chat-a' })).items.map(message => [message.role, message.text])).toEqual(expect.arrayContaining([['user', draft.text], ['assistant', '原生文本真实产物']]))
    expect(f.getWorkflow).not.toHaveBeenCalled(); expect(f.generate).toHaveBeenCalledTimes(1)
    await a.save('编辑下一条草稿')
    const replay = await a.service.submit({ commandId: 'text-command', workspaceItemId: 'chat-a', expectedDraftRevision: draft.revision })
    expect(replay.run.id).toBe(accepted.run.id); expect(f.generate).toHaveBeenCalledTimes(1)
    const b = await f.restart(); await b.host.recoverOnStartup()
    expect((await b.service.generations({ workspaceItemId: 'chat-a' }))[0]).toMatchObject({ run: { id: accepted.run.id, status: 'succeeded' }, outputs: [expect.objectContaining({ outcome: 'applied' })] })
    expect(f.generate).toHaveBeenCalledTimes(1); expect(f.getWorkflow).not.toHaveBeenCalled()
  })
  it('preserves human changes and immutable generated output, with version restoration and cross-owner protection', async () => {
    const f = await fixture(), a = f.current(); let release!: () => void; f.setGate(new Promise(resolve => { release = resolve }))
    try {
      const draft = await a.save(), accepted = await a.service.submit({ commandId: 'text-human-conflict', workspaceItemId: 'chat-a', expectedDraftRevision: draft.revision })
      await vi.waitFor(() => expect(f.generate).toHaveBeenCalledTimes(1))
      await a.service.write({ operationId: 'human-edit', workspaceItemId: 'chat-a', messageId: accepted.messageId, expectedRevision: 1, role: 'assistant', text: '人工接管的文字' })
      release(); await a.host.waitForRun(accepted.run.id)
      const complete = await a.service.generationView({ workspaceItemId: 'chat-a', runId: accepted.run.id })
      expect(complete.outputs).toEqual([expect.objectContaining({ outcome: 'user_edited', text: '原生文本真实产物' })])
      expect((await a.service.get({ workspaceItemId: 'chat-a', messageId: accepted.messageId }))?.text).toBe('人工接管的文字')
      await expect(a.service.generationView({ workspaceItemId: 'chat-b', runId: accepted.run.id })).rejects.toMatchObject({ code: 'chat_text_owner_invalid' })
      expect(f.getWorkflow).not.toHaveBeenCalled()
    } finally { release() }
  })
  it('retains an unknown submission across local recovery and restart without a second call', async () => {
    const f = await fixture(), a = f.current(); f.setUncertain()
    const draft = await a.save(), accepted = await a.service.submit({ commandId: 'text-unknown', workspaceItemId: 'chat-a', expectedDraftRevision: draft.revision })
    await a.host.waitForRun(accepted.run.id)
    expect((await a.service.generationView({ workspaceItemId: 'chat-a', runId: accepted.run.id })).run.status).toBe('submission_unknown')
    expect((await a.service.recover({ workspaceItemId: 'chat-a', runId: accepted.run.id })).run.status).toBe('submission_unknown')
    const b = await f.restart(); await b.host.recoverOnStartup()
    expect((await b.service.submit({ commandId: 'text-unknown', workspaceItemId: 'chat-a', expectedDraftRevision: draft.revision })).run.status).toBe('submission_unknown')
    expect(f.generate).toHaveBeenCalledTimes(1)
  })
})
