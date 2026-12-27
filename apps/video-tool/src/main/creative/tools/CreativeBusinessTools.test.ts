import { createAcceptedGenerationRun, type GenerationRun } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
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
    ...extra,
  }, journal, authorize, onCreated })
  return { db, catalog, tools, authorize, onCreated }
}
const nativeRun=(id:string,status:GenerationRun['status'])=>({...createAcceptedGenerationRun({type:'start_generation',commandId:`original-${id}`,workflowId:'workflow-a',nodeId:'node-a',mediaKind:'text',inputSnapshot:{},configurationSnapshot:{},submittedBy:'user',expectedNodeRevision:0},1,{clock:{now:()=> '2026-11-13T00:00:00.000Z'},ids:{nextId:()=>id}}),status})
describe('production business tool boundary', () => {
  it.each([
    [{ kind: 'image', key: 'a' }, 'position'],
    [{ kind: 'image', key: 'a', position: { x: 4, y: null } }, 'position.y'],
    [{ kind: 'image', key: 'a', position: { x: 4, y: 4 }, aspectRatio: 'square' }, 'aspectRatio'],
    [{ kind: 'image', key: 'a', position: { x: 4, y: 4 }, count: 2 }, 'count'],
    [{ kind: 'image_generation', key: 'a' }, 'kind'],
  ] as const)('reports the exact rejected canvas draft field before any write (%s)', async (invalid, field) => {
    const createCanvasNodes = vi.fn(async (): Promise<never> => { throw Error('unexpected write') })
    const f = fixture({ createCanvasNodes })
    const nodes = [{ kind: 'image', key: 'b', position: { x: 1, y: 1 } }, invalid]
    await expect(f.tools.execute('canvas_create_nodes', { workflowId: 'graph', expectedGraphRevision: 1, nodes }, scope()))
      .rejects.toMatchObject({ outcome: 'not_executed', diagnostics: [{ path: 'nodes[1].' + field, effect: 'none' }] })
    expect(createCanvasNodes).not.toHaveBeenCalled()
  })
  it('keeps inherited Canvas text runs out of new delivery grants while still authorizing explicit run inputs', async () => {
    const data = { label: 'Text', prompt: 'Draft', providerId: '', model: '', temperature: 0.7, maxTokens: 512 }
    const graph: WorkflowDocument = { ...createPrimaryWorkflow('canvas-a'), revision: 4, nodes: [
      { id: 'original', type: 'text_generation', position: { x: 0, y: 0 }, data: { ...data, documentText: 'original', documentGuard: {
        instanceId: 'original-instance', bodyRevision: 1, appliedGeneration: { runId: 'prior-run', artifactId: 'original-text' },
      } } },
      { id: 'body', type: 'text_generation', position: { x: 500, y: 0 }, data: { ...data, documentText: 'continued' } },
    ] }
    const apply = vi.fn(async () => ({ commandId: 'merge', workflow: graph, graphRevision: graph.revision, changedNodeIds: ['body'], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false }))
    const f = fixture({ applyCanvasCommand: apply })
    const edit = { type: 'edit_text_document', nodeId: 'body', documentText: 'continued' }
    const target = { workflowId: graph.id, expectedGraphRevision: 3 }
    const receipt = await f.tools.execute('canvas_apply', { ...target, operations: [edit] }, scope('merge'))
    const expected = [{ kind: 'workflow', id: graph.id, revision: 4 }, { kind: 'canvas_node', id: 'body', parentId: graph.id, revision: 4 }]
    expect(receipt.artifacts).toEqual(expected)
    expect(f.onCreated).toHaveBeenCalledWith(scope('merge'), expected, 'canvas_apply', expect.objectContaining({ workflow: graph }))
    const selection = { runId: 'outside-project', artifactId: 'forbidden', revision: 1 }
    await expect(f.tools.execute('canvas_apply', { ...target, operations: [{ ...edit, selection }] }, scope('outside'))).rejects.toThrow('project_scope_denied')
    expect(apply).toHaveBeenCalledOnce()
    expect(f.onCreated).toHaveBeenCalledOnce()
  })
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
  it('never writes, lists or regenerates old Chat records via native tools, preserving manual revisions', async () => {
    const f = fixture(), first = f.catalog.write({ operationId: 'human-original', workspaceItemId: 'chat-a', expectedRevision: 0, role: 'assistant', text: 'original' })
    f.catalog.write({ operationId: 'human-edit', workspaceItemId: 'chat-a', messageId: first.id, expectedRevision: 1, role: 'assistant', text: 'human latest' })
    for (const name of ['chat_text_write', 'chat_text_list', 'chat_text_generate', 'chat_text_generations']) {
      await expect(f.tools.execute(name, { workspaceItemId: 'chat-a', messageId: first.id }, scope())).rejects.toMatchObject({ code: 'creative_tool_unavailable' })
    }
    expect(f.catalog.get({ workspaceItemId: 'chat-a', messageId: first.id })).toMatchObject({ revision: 2, text: 'human latest' })
    expect(f.authorize).not.toHaveBeenCalled()
    expect(f.onCreated).not.toHaveBeenCalled()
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
