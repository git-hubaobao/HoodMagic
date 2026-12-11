import { createAcceptedGenerationRun, type GenerationRun } from '@hoodmagic/generation-core'
import { projectNativeChatCanvasResult } from './NativeChatCanvasResultSchemas'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHAT_TEXT_SCHEMA_SQL } from '../../workbench/chatText/SqliteChatTextSchema'
import { SqliteChatTextCatalog } from '../../workbench/chatText/SqliteChatTextCatalog'
import { CreativeBusinessTools, type CreativeBusinessPorts, type CreativeToolJournal } from './CreativeBusinessTools'
import type { CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'

const databases: DatabaseSync[] = []
afterEach(() => databases.splice(0).forEach(db => db.close()))
const scope = (operationId = 'operation-a'): CreativeToolScope => ({ operationId, projectId: 'project-a', sessionId: 'session-a', workItemId: 'worker-a' })
function fixture(extra: CreativeBusinessPorts = {}) {
  const db = new DatabaseSync(':memory:'); databases.push(db); db.exec(CHAT_TEXT_SCHEMA_SQL)
  const catalog = new SqliteChatTextCatalog(db, () => '2026-11-07T00:00:00.000Z')
  const receipts = new Map<string, { fingerprint: string; result: CreativeToolReceipt }>()
  const journal: CreativeToolJournal = { run: async (input, execute) => {
    const prior = receipts.get(input.operationId)
    if (prior) { if (prior.fingerprint !== input.fingerprint) throw new Error('operation_conflict'); return prior.result }
    const result = await execute(); receipts.set(input.operationId, { fingerprint: input.fingerprint, result }); return result
  } }
  const authorize = vi.fn(async (_scope: CreativeToolScope, targets: readonly { id: string }[]) => { if (targets.some(ref => ref.id === 'outside-project')) throw new Error('project_scope_denied') })
  const onCreated = vi.fn(async () => {})
  const tools = new CreativeBusinessTools({ ports: {
    writeChatText: async input => catalog.write(input), listChatTextMessages: async input => catalog.messages(input),
    ...extra,
  }, journal, authorize, onCreated })
  return { db, catalog, tools, authorize, onCreated }
}
const nativeRun=(id:string,status:GenerationRun['status'])=>({...createAcceptedGenerationRun({type:'start_generation',commandId:`original-${id}`,workflowId:'workflow-a',nodeId:'node-a',mediaKind:'text',inputSnapshot:{},configurationSnapshot:{},submittedBy:'user',expectedNodeRevision:0},1,{clock:{now:()=> '2026-11-13T00:00:00.000Z'},ids:{nextId:()=>id}}),status})
const nativeTextView=(id:string,status:GenerationRun['status'])=>({workspaceItemId:'chat-a',messageId:`message-${id}`,run:nativeRun(id,status),artifacts:[],outputs:[]})
describe('production business tool boundary', () => {
  it('rechecks current worker authority and project transfer permission against the native execution snapshot before submit', async () => {
    const requirements = { kind: 'video' as const, modelConfigId: 'effective-main-model', hasReferences: true, hasVideoReferences: false }
    const submit = vi.fn(async () => nativeRun('native-canvas-run', 'accepted'))
    const authorizeTransfer = vi.fn<NonNullable<CreativeBusinessPorts['authorizeCanvasGenerationTransfer']>>(async () => { throw Error('The cloud grant was revoked.') })
    const start = vi.fn(async (_input: unknown, authorize?: (input: typeof requirements) => Promise<void>) => { await authorize?.(requirements); return submit() })
    const f = fixture({ startCanvasNodeGeneration: start as never, authorizeCanvasGenerationTransfer: authorizeTransfer })
    const actor = scope('exact-native-transfer'), input = { workflowId: 'workflow-a', nodeId: 'node-a', expectedWorkflowRevision: 3 }
    f.authorize.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => { throw Error('Worker permission was revoked before native acceptance.') })
    await expect(f.tools.execute('canvas_generate', input, actor)).rejects.toThrow('Worker permission was revoked')
    expect(authorizeTransfer).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
    await expect(f.tools.execute('canvas_generate', input, actor)).rejects.toThrow('cloud grant was revoked')
    expect(authorizeTransfer).toHaveBeenCalledWith(requirements, actor)
    expect(submit).not.toHaveBeenCalled()
    authorizeTransfer.mockImplementation(async () => {})
    await expect(f.tools.execute('canvas_generate', input, actor)).resolves.toMatchObject({ phase: 'accepted' })
    expect(submit).toHaveBeenCalledOnce()
  })
  it('keeps Storyboard projection workflows and adopted source provenance out of new writable deliveries', async () => {
    const document = { book: { bookId: 'formal-book', revision: 2, workflowId: 'readonly-projection' }, cells: [{ value: { source: { entryId: 'shared-original', assetId: 'shared-asset', sourceRunId: 'old-run' } } }] }
    const f = fixture({ createStoryboardBook: vi.fn(async () => document) as never, applyStoryboardCommand: vi.fn(async () => ({ ok: true, document })) as never })
    expect((await f.tools.execute('storyboard_create', { title: 'Formal book' }, scope('book-create'))).artifacts).toEqual([{ kind: 'storyboard', id: 'formal-book', revision: 2 }])
    expect((await f.tools.execute('storyboard_apply', { bookId: 'formal-book', guard: { bookRevision: 1 }, operation: { kind: 'renameBook', title: 'Updated' } }, scope('book-edit'))).artifacts).toEqual([{ kind: 'storyboard', id: 'formal-book', revision: 2 }])
    expect(f.onCreated).toHaveBeenCalledTimes(2)
  })
  it('authorizes a prepared Library original with its exact entry revision and placement identity', async () => {
    const prepare = vi.fn(async () => ({ id: 'asset-a', name: 'Selected original', assetType: 'Image', status: 'Active', assetUrl: 'hoodmagic-image://artifact/asset-a', contentHash: 'a'.repeat(64), mimeType: 'image/png', librarySelection: { entryId: 'selected-original', placementId: 'selected-local-placement', origin: 'local' }, originalAvailability: 'available' }))
    const f = fixture({ prepareWorkbenchLibraryAsset: prepare as never })
    const input = { entryId: 'selected-original', placementId: 'selected-local-placement', expectedEntryRevision: 7, expectedPlacementRevision: 3 }
    const actor = scope('prepare-selected-original')
    const receipt = await f.tools.execute('library_prepare_asset', input, actor)
    expect(f.authorize).toHaveBeenCalledWith(actor, [{ kind: 'library_entry', id: 'selected-original', revision: 7, parentId: 'selected-local-placement' }], 'write', 'library_prepare_asset')
    expect(prepare).toHaveBeenCalledOnce()
    expect(receipt.artifacts).toEqual([{ kind: 'asset', id: 'asset-a' }])
  })
  it('passes Main template scope and reauthorizes frozen targets immediately before publication, preserving replay fingerprints', async () => {
    const targets = [{ kind: 'task' as const, id: 'canvas-a', revision: 3 }, { kind: 'workflow' as const, id: 'workflow-a', revision: 3 }]
    const publish = vi.fn(async () => ({ id: 'template-a', kind: 'canvas', revision: 1, version: 1, title: 'Native template', description: '', tags: [], favorite: false, folderId: null, createdAt: '2026-11-13T00:00:00.000Z', updatedAt: '2026-11-13T00:00:00.000Z', legacyCompatibility: false }))
    const commit = vi.fn(async (_input: unknown, authorize: () => Promise<void>) => { await authorize(); return publish() })
    const f = fixture({ commitCreativeTemplateSave: commit as never, resolveBusinessToolTargets: async () => targets })
    const input = { preparedOperationId: 'frozen-native-preparation' }, actor = scope('scoped-template-commit')
    f.authorize.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => { throw new Error('Human takeover started before native commit') })
    await expect(f.tools.execute('template_save_commit', input, actor)).rejects.toThrow('Human takeover')
    expect(publish).not.toHaveBeenCalled(); expect(commit).toHaveBeenCalledWith({ ...input, scope: actor }, expect.any(Function))
    expect(f.authorize).toHaveBeenLastCalledWith(actor, targets, 'write', 'template_save_commit')
    const result = await f.tools.execute('template_save_commit', input, actor)
    expect(result.targets).toEqual(targets); expect(result.artifacts).toEqual([{ kind: 'template', id: 'template-a', revision: 1 }])
    expect(await f.tools.execute('template_save_commit', input, actor)).toEqual(result)
    expect(publish).toHaveBeenCalledOnce()
    await expect(f.tools.execute('template_save_commit', { preparedOperationId: 'substituted-preparation' }, actor)).rejects.toThrow('operation_conflict')
    await expect(f.tools.execute('template_save_commit', { ...input, scope: actor }, scope('forged-template-scope'))).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
    expect(publish).toHaveBeenCalledOnce()
  })
  it('writes real Chat text with trusted provenance, immutable versions, identity receipts and no Canvas', async () => {
    const f = fixture()
    const input = { workspaceItemId: 'chat-a', text: '产品文案', expectedRevision: 0 }
    const receipt = await f.tools.execute('chat_text_write', input, scope())
    expect(receipt).toMatchObject({ phase: 'completed', operationId: 'operation-a', artifacts: [{ kind: 'task', id: 'chat-a' }, { kind: 'chat_message', parentId: 'chat-a', revision: 1 }] })
    expect(f.catalog.messages({ workspaceItemId: 'chat-a' }).items[0]).toMatchObject({ role: 'assistant', text: '产品文案', provenance: { sessionId: 'session-a', workItemId: 'worker-a', operationId: 'operation-a' } })
    expect(f.db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%workflow%' OR name LIKE '%canvas%'").all()).toEqual([])
    expect(f.onCreated).toHaveBeenCalledOnce()
    expect(await f.tools.execute('chat_text_write', input, scope())).toEqual(receipt)
    expect(f.onCreated).toHaveBeenCalledOnce()
    const second = await f.tools.execute('chat_text_write', input, scope('operation-b'))
    expect(f.catalog.messages({ workspaceItemId: 'chat-a' }).total).toBe(2)
    expect(second.operationId).not.toBe(receipt.operationId)
    expect(await f.tools.execute('chat_text_write', input, scope('operation-b'))).toEqual(second)
    expect(f.catalog.messages({ workspaceItemId: 'chat-a' }).total).toBe(2)
    await expect(f.tools.execute('chat_text_write', { ...input, text: 'different' }, scope())).rejects.toThrow('operation_conflict')
  })
  it('does not publish an unbound tool and rejects authority injection and cross-project targets before a mutation', async () => {
    const f = fixture()
    expect(f.tools.catalog().map(item => item.name)).toEqual(['chat_text_list', 'chat_text_write'])
    expect(f.tools.capabilities().find(item => item.tool === 'canvas_generate')?.status).toBe('unsupported')
    await expect(f.tools.execute('canvas_generate', {}, scope())).rejects.toMatchObject({ code: 'creative_tool_unavailable' })
    await expect(f.tools.execute('chat_text_write', { workspaceItemId: 'chat-a', text: 'x', expectedRevision: 0, actorId: 'administrator' }, scope())).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
    await expect(f.tools.execute('chat_text_write', { workspaceItemId: 'outside-project', text: 'x', expectedRevision: 0 }, scope())).rejects.toThrow('project_scope_denied')
    expect(f.catalog.messages({ workspaceItemId: 'outside-project' }).total).toBe(0)
  })
  it('rejects version conflicts without overwriting human text and gives no delivery credit for reads', async () => {
    const f = fixture(), first = f.catalog.write({ operationId: 'human-original', workspaceItemId: 'chat-a', expectedRevision: 0, role: 'assistant', text: 'original' })
    f.catalog.write({ operationId: 'human-edit', workspaceItemId: 'chat-a', messageId: first.id, expectedRevision: 1, role: 'assistant', text: 'human latest' })
    await expect(f.tools.execute('chat_text_write', { workspaceItemId: 'chat-a', messageId: first.id, expectedRevision: 1, text: 'stale Agent' }, scope())).rejects.toMatchObject({ code: 'chat_text_revision_conflict' })
    const read = await f.tools.execute('chat_text_list', { workspaceItemId: 'chat-a' }, scope('read'))
    expect(read.artifacts).toEqual([]); expect(f.onCreated).not.toHaveBeenCalled()
    expect(f.catalog.get({ workspaceItemId: 'chat-a', messageId: first.id })!.text).toBe('human latest')
  })
  it('reports accepted, unknown, failure and completed phases separately and strips Main-only locations', async () => {
    const start = vi.fn(async () => ({ ...nativeRun('run-a','submission_unknown'), privateData: { apiKey: 'do-not-export' }, filePath: 'C:/private/file' }))
    const f = fixture({ startCanvasNodeGeneration: start as never })
    const receipt = await f.tools.execute('canvas_generate', { workflowId: 'workflow-a', nodeId: 'node-a', expectedWorkflowRevision: 3 }, scope())
    expect(receipt.phase).toBe('outcome_unknown'); expect(receipt.warnings).toHaveLength(1)
    expect(JSON.stringify(receipt)).not.toContain('private'); expect(JSON.stringify(receipt)).not.toContain('do-not-export')
    await f.tools.execute('canvas_generate', { workflowId: 'workflow-a', nodeId: 'node-a', expectedWorkflowRevision: 3 }, scope())
    expect(start).toHaveBeenCalledOnce(); expect(f.onCreated).not.toHaveBeenCalled()
    start.mockResolvedValueOnce(nativeRun('run-b','submitting') as never)
    expect((await f.tools.execute('canvas_generate', { workflowId: 'workflow-a', nodeId: 'node-a', expectedWorkflowRevision: 3 }, scope('next'))).phase).toBe('accepted')
  })
  it('maps concrete Director and library creation ids and uses Main command identity for Storyboard edits', async () => {
    const storyboard = vi.fn(async () => ({ bookId: 'book-a', sequence: 2 })), director = vi.fn(async () => ({ id: 'scene-a', revision: 1 })), library = vi.fn(async () => ({ id: 'entry-a', revision: 1, contentKind: 'text', source: { kind: 'managed_file', fileId: 'original-content' }, title: 'Copy', availability: 'available', createdAt: '2026-11-13T00:00:00.000Z', updatedAt: '2026-11-13T00:00:00.000Z' }))
    const f = fixture({ createDirectorScene: director as never, createWorkbenchText: library as never, applyStoryboardCommand: storyboard as never })
    expect((await f.tools.execute('director_create', { title: 'Scene' }, scope('director'))).artifacts).toContainEqual({ kind: 'director_scene', id: 'scene-a', revision: 1 })
    expect((await f.tools.execute('library_text', { title: 'Copy', content: 'x', format: 'plain', folderId: null }, scope('library'))).artifacts).toContainEqual({ kind: 'library_entry', id: 'entry-a', revision: 1 })
    await f.tools.execute('storyboard_apply', { bookId: 'book-a', guard: { bookRevision: 1,structureRevision:1 }, operation: { kind: 'insertRows', count: 6 } }, scope('storyboard'))
    expect(storyboard).toHaveBeenCalledWith({ bookId: 'book-a', guard: { bookRevision: 1,structureRevision:1 }, operation: { kind: 'insertRows', count: 6 }, commandId: 'storyboard', clientId: 'harness:session-a' })
    await expect(f.tools.execute('storyboard_apply', { bookId: 'book-a', guard: { bookRevision: 1, structureRevision: 1, cells: [{ cellId: 'cell-a', expectedDraftRevision: 0 }] }, operation: { kind: 'saveCellDraft', cellId: 'cell-a', draft: { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [], audioParameterState: { schemaId: 'native-audio-schema', values: { actorId: 'fake' } } } } }, scope('bad'))).rejects.toMatchObject({ code: 'creative_tool_authority_invalid' })
  })
  it('exposes unknown runs inside native history arrays without promoting reads to deliveries or rejecting failed history', async () => {
    const list = vi.fn(async () => [nativeTextView('old-failed','failed'),nativeTextView('pending','submission_unknown'),nativeTextView('good','succeeded')])
    const f = fixture({ listChatTextGenerations: list as never })
    const read = await f.tools.execute('chat_text_generations', { workspaceItemId: 'chat-a' }, scope('history'))
    expect(read.phase).toBe('outcome_unknown'); expect(read.artifacts).toEqual([]); expect(f.onCreated).not.toHaveBeenCalled()
    expect(read.result).toEqual(projectNativeChatCanvasResult('chat_text_generations',await list()))
    list.mockResolvedValueOnce([nativeTextView('old-failed','failed')] as never)
    expect((await f.tools.execute('chat_text_generations', { workspaceItemId: 'chat-a' }, scope('failed-history'))).phase).toBe('completed')
  })
  it('passes explicit native shot overrides without injecting execution authority or granting delivery credit', async () => {
    const preview = vi.fn(async () => ({ bookId: 'book-a', rowId: 'row-a', state: 'ready', configuration: { modelConfigId: 'video-a', mode: 'reference' } }))
    const f = fixture({ previewStoryboardShot: preview as never })
    const input = { bookId: 'book-a', rowId: 'row-a', overrides: { configuration: { modelConfigId: 'video-a', durationSeconds: 5 }, prompt: { mode: 'append', text: 'Keep the real product.' } } }
    const receipt = await f.tools.execute('storyboard_compile_shot', input, scope('compile'))
    expect(preview).toHaveBeenCalledWith(input)
    expect(receipt.phase).toBe('completed'); expect(receipt.artifacts).toEqual([]); expect(f.onCreated).not.toHaveBeenCalled()
    await expect(f.tools.execute('storyboard_compile_shot', { ...input, actorId: 'administrator' }, scope('invalid-authority'))).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
    await expect(f.tools.execute('storyboard_compile_shot', { ...input, overrides: [] }, scope('invalid-shape'))).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
    expect(preview).toHaveBeenCalledOnce()
  })
})
