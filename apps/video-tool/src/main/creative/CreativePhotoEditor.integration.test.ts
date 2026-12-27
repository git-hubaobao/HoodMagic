import sharp from 'sharp'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { photoPublisher } from '../photo-editor/registerPhotoEditor'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PhotoDocument, PhotoEdit } from '../../shared/photo-editor'
import type { AnimationApi } from '../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import { openToolAgent } from './HomeToolAgent'
import { PhotoEditorEngine } from '../photo-editor/PhotoEditorEngine'
import { PhotoEditorService } from '../photo-editor/PhotoEditorService'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import { createCreativeInputContext } from './CreativeInputContext'
import { confirmedSessionToolCandidates } from './CreativeSessionTools'
import { evaluateCreativeGoal } from './CreativeGoalEvaluator'
import { parseCreativeGoalProposal } from './CreativeGoalProposalContract'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import type { CreativeToolApproval } from '../../shared/creative/contracts'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const unused = async (): Promise<never> => { throw new Error('No provider, runtime or native dialog expected') }

async function fixture(enabled = true) {
  const root = resolve('../../output/photocraft-assistant')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'profile-'))
  const repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(join(directory, 'data.json'))
  await data.read()
  const projects = new CreativeProjectService(repository, data)
  const { projectId, sessionId } = await projects.createProject({ operationId: 'make-project', title: 'PhotoEditor', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const actor = { projectId, sessionId }
  const session = await projects.session(actor.sessionId)
  await projects.commit('runtime-mapping', {}, [{ kind: 'session', id: session.id, projectId: actor.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId: 'runtime-primary' } }], null)
  const library = new WorkbenchLibraryService({ dataDirectory: directory, store: repository, readData: () => data.readStrict(),
    getTextItem: unused, listCloudConnections: async () => [], listControlledArtifacts: async () => [], cloud: { headObject: unused, uploadFile: unused }, fetchImpl: unused, dialog: {} as never })
  cleanup.push(() => library.dispose())
  const photoEditor = new PhotoEditorService({ projects, library, projectId: actor.projectId, data: directory, engine: new PhotoEditorEngine(), dialog: { showOpenDialog: unused, showSaveDialog: unused }, publish: unused })
  const extensions = new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: unused, set: unused, delete: unused } })
  const animation = {} as AnimationApi
  const input = createCreativeInputContext({ projects, library, animation, photoEditor, workflows: {} as never, chatText: {} as never, storyboard: unused, director: unused })
  const harness = new CreativeHarnessService({ projects, directory: join(directory, 'creative'), animation, ports: {}, extensions,
    ...(enabled ? { photoEditor, inputReferences: input.list, prepareInputContext: input.prepare } : {}), deliveryVerifier: {} as never, resolveModel: unused, runtimeExecutable: unused, runtimeCheck: unused })
  cleanup.push(() => harness.close())
  const context = { projectId: actor.projectId, ownerSessionId: actor.sessionId, runtimeKey: 'test', scheduler: { snapshot: () => ({ works: [], budgets: {}, paused: false }) },
    runtime: { selectNativeModules: (_: string, modules: string[]) => harness.nativeCatalog().filter(tool => modules.includes(tool.module ?? '')).map(tool => tool.name) } }
  const executor = harness as unknown as { execute(projectId: string, context: unknown, input: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
  const call = (toolName: string, args: Record<string, unknown>, callId = toolName) => executor.execute(actor.projectId, context, { sessionId: 'runtime-primary', messageId: 'message', callId, toolName, args }, new AbortController().signal)
  const policy = async (reviewPolicy: 'manual' | 'automatic') => {
    const current = await harness.settings()
    await harness.request({ type: 'saveSettings', operationId: reviewPolicy, expectedRevision: current.revision, settings: { ...current.settings, reviewPolicy } })
  }
  await policy('automatic')
  return { harness, call, photoEditor, projects, actor, policy, animation, library, directory, repository }
}

describe('Creative assistant and PhotoEditor', () => {
  it('verifies the exact linked toolbox image and saved source, without a file-project owner', async () => {
    const { projects, library, directory, animation } = await fixture()
    const local = new PhotoEditorService({ projects, library, data: directory, engine: new PhotoEditorEngine(),
      dialog: { showOpenDialog: unused, showSaveDialog: unused }, publish: unused })
    const doc = await local.create({ operationId: 'new-local', title: '站台', width: 400, height: 200 })
    const target = { kind: 'photocraft' as const, id: doc.id, revision: doc.revision }
    const scope = await openToolAgent(projects, { execute: async () => ({ ...doc, pluginId: 'photocraft' }) } as never, target)
    const verifier = createProductionCreativeDeliveryVerifier({ projects, animation, photoEditor: local,
      core: { getVideoToolDataDir: () => directory } as never, workflows: {} as never, chatText: {} as never })
    const check = async (id: string, operationId: string) => {
      const trusted = { ...scope, operationId }
      const edited = await local.edit({ id, expectedRevision: 1, operationId, edit: { type: 'text', text: '雨夜站台', color: '#16365C', size: 64, x: 10, y: 80 } })
      const artifacts = [{ ...target, id, revision: edited.revision }]
      const receipt = { ...trusted, phase: 'completed', tool: 'photocraft_edit', targets: [{ ...target, id }], artifacts, result: edited }
      await projects.commit(operationId + '-journal', trusted, [{ kind: 'operation', id: operationId, projectId: scope.projectId, expectedRevision: 0,
        value: { tool: receipt.tool, phase: 'completed', scope: trusted, receipt } }], null)
      return verifier.aggregate(scope, [{ ...receipt, state: 'completed', targetRefs: artifacts }])
    }
    expect(await check(doc.id, 'edit-current')).toMatchObject({ verified: true, delivery: 'ready' })
    const other = await local.create({ operationId: 'other-local', title: '其他图片', width: 400, height: 200 })
    expect(await check(other.id, 'edit-unlinked')).toMatchObject({ verified: false, delivery: 'blocked' })
  })

  it('does not expose a file project service to the home window', async () => {
    const { harness, call } = await fixture(false)
    expect(harness.nativeCatalog().some(tool => tool.module === 'photocraft')).toBe(false)
    await expect(call('native_load_modules', { modules: ['photocraft'] })).rejects.toMatchObject({ code: 'native_module_unsupported' })
  })

  it('discovers the closed edit contract and refuses injected paths, arbitrary commands and unlinked objects', async () => {
    const { harness, call } = await fixture()
    expect(harness.nativeCatalog().filter(tool => tool.module === 'photocraft').map(tool => tool.name).sort()).toEqual(['photocraft_create', 'photocraft_edit', 'photocraft_import', 'photocraft_list', 'photocraft_read'])
    const modules = await call('native_modules', { query: 'photocraft' })
    expect(modules.result).toMatchObject({ total: 5 })
    const loaded = await call('native_load_modules', { modules: ['photocraft'] })
    expect(loaded.result).toMatchObject({ guides: [expect.stringContaining('photocraft_structure')] })
    expect(loaded.result).toMatchObject({ guides: [expect.stringContaining('mode:"place"')] })
    const stroke = { type: 'stroke', layer: 1, points: [[12, 14]], size: 12, color: '#ff3300' }
    for (const [index, edit] of [
      { type: 'rotate', path: 'input' }, { type: 'file.open' }, { type: 'layer', layer: 1 }, { type: 'blur', radius: 251 },
      { ...stroke, points: [] }, { ...stroke, points: [[1, 2, 3]] }, { ...stroke, points: [[-1, 2]] }, { ...stroke, points: Array(1025).fill([1, 2]) },
      { ...stroke, hardness: 1.1 }, { ...stroke, size: 513 }, { ...stroke, target: 'mask' }, { type: 'textStyle', layer: 1 },
      { type: 'deleteLayer' }, { type: 'newLayer', path: 'file' }, { type: 'shape', kind: 'script', x: 2, y: 3, width: 1, height: 1, color: '#ffffff' },
      { type: 'moveLayer', layer: 1, dx: 0.2, dy: 12 }, { type: 'reorderLayer', layer: 2, target: 1, position: 'group' },
    ].entries()) {
      await expect(call('photocraft_edit', { photoId: 'unlinked', expectedRevision: 1, edit }, 'reject-' + index)).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
    }
    await expect(call('photocraft_read', { photoId: 'unlinked' })).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    await expect(call('photocraft_create', { title: 'Test', projectId: 'outside' })).rejects.toMatchObject({ code: 'tool_authority_invalid' })
  })

  it('requires a linked or attached Library selection and exact original revisions before importing', async () => {
    const { call, projects, actor, library, directory, repository, photoEditor } = await fixture()
    const blank = (await call('photocraft_create', { title: 'Image', width: 60, height: 50 })).result as PhotoDocument
    const path = join(directory, 'sample.png')
    await sharp({ create: { width: 72, height: 48, channels: 3, background: '#667733' } }).png().toFile(path)
    await library.initialize()
    await photoPublisher(library, repository)(path, { ...blank, width: 72, height: 48 }, 'local-publish')
    const page = await library.list({ scope: { kind: 'local' }, category: 'all', limit: 10 })
    const { entry, placement } = page.items[0]!
    const args = { photoId: blank.id, expectedRevision: 1, entryId: entry.id, placementId: placement.id, expectedEntryRevision: entry.revision, expectedPlacementRevision: placement.revision }
    await expect(call('photocraft_import', { ...args, mode: 'remote' }, 'invalid-mode')).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
    await expect(call('photocraft_import', { ...args, mode: 'place' }, 'no-place-grant')).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    await expect(call('photocraft_import', args, 'no-grant')).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    await projects.commit('link-source', {}, [{ kind: 'link', id: 'input', projectId: actor.projectId, expectedRevision: 0,
      value: { objectKind: 'library_entry', objectId: entry.id, parentId: placement.id, relation: 'reference', access: 'read' } }], null)
    await expect(call('photocraft_import', { ...args, expectedPlacementRevision: placement.revision + 1 }, 'changed')).rejects.toMatchObject({ code: 'photocraft_stale' })
    const placed = await call('photocraft_import', { ...args, mode: 'place' }, 'place')
    expect(placed).toMatchObject({ state: 'completed', targetRefs: [{ kind: 'photocraft', id: blank.id, revision: 2 }], result: { width: 60, height: 50, layers: [{ kind: 'Pixel' }, blank.layers[0]] } })
    expect((await photoEditor.versions(blank.id))[0]?.action).toBe('place')
    expect((await call('photocraft_read', { photoId: blank.id })).result).toEqual(placed.result)
    expect(await call('photocraft_import', { ...args, expectedRevision: 2 })).toMatchObject({ state: 'completed', targetRefs: [{ kind: 'photocraft', id: blank.id, revision: 3 }], result: { width: 72, height: 48, layers: [{ kind: 'Pixel' }] } })
    expect((await photoEditor.versions(blank.id))[0]?.action).toBe('library')
    expect((await projects.get('link', 'input'))!.value.access).toBe('read')
  }, 30_000)

  it('shares the native layer stack between human strokes and assistant edits with exact revision receipts', async () => {
    const { call, photoEditor, harness, actor, library } = await fixture()
    await library.initialize()
    const blank = (await call('photocraft_create', { title: '合成样张', width: 160, height: 100 })).result as PhotoDocument
    const photoId = blank.id
    const manual = await photoEditor.edit({ id: photoId, operationId: 'manual-ink', expectedRevision: blank.revision,
      edit: { type: 'newLayer', name: '手绘', layer: blank.layers[0]!.id } })
    const focus = (await harness.request({ type: 'resolveCurrentInput', operationId: 'photo-handoff', ...actor, objectKind: 'photocraft', objectId: photoId })).result
    expect(focus).toMatchObject({ kind: 'object', id: photoId, objectKind: 'photocraft', revision: manual.revision, focusId: expect.any(String), focusRevision: 1, inputSupport: 'tool_reference' })
    let saved = (await call('photocraft_read', { photoId })).result as PhotoDocument
    expect(saved.layers).toEqual(manual.layers)
    const ink = saved.layers[0]!.id
    const apply = async (edit: PhotoEdit) => {
      const revision = saved.revision + 1
      const receipt = await call('photocraft_edit', { photoId, expectedRevision: saved.revision, edit }, 'edit-' + revision)
      expect(receipt).toMatchObject({ state: 'completed', targetRefs: [{ kind: 'photocraft', id: photoId, revision }] })
      saved = (await call('photocraft_read', { photoId }, 'read-' + revision)).result as PhotoDocument
      expect(saved).toEqual(receipt.result)
      expect(saved).toMatchObject({ id: photoId, revision })
      return saved.layers[0]!
    }
    const stroke: PhotoEdit = { type: 'stroke', layer: ink, points: [[20, 20], [50, 20]], size: 10, color: '#ff0000', opacity: 1, hardness: 1 }
    const painted = await apply(stroke)
    expect(painted.bounds?.[2]).toBeGreaterThan(20)
    await apply({ ...stroke, points: [[20, 20]], erase: true })
    const copy = await apply({ type: 'duplicateLayer', layer: ink })
    expect(copy.id).not.toBe(ink)
    await apply({ type: 'moveLayer', layer: copy.id, dx: 4, dy: 6 })
    await apply({ type: 'reorderLayer', layer: copy.id, target: ink, position: 'below' })
    expect(saved.layers.map(l => l.id)).toEqual([ink, copy.id, blank.layers[0]!.id])
    await apply({ type: 'deleteLayer', layer: copy.id })
    await apply({ type: 'flip', axis: 'horizontal' })
    expect(await apply({ type: 'shape', kind: 'ellipse', x: 28, y: 30, width: 40, height: 24, color: '#115599' })).toMatchObject({ kind: 'Shape' })
    expect(await apply({ type: 'brightnessContrast', brightness: 8, contrast: 10 })).toMatchObject({ kind: 'Adjustment' })
    const added = await apply({ type: 'newLayer', name: '助手' })
    expect(added).toMatchObject({ kind: 'Pixel', name: '助手' })
    const resumed = await photoEditor.edit({ id: photoId, operationId: 'manual-followup', expectedRevision: saved.revision,
      edit: { type: 'layer', layer: added.id, name: '继续手绘' } })
    expect(resumed.layers[0]).toMatchObject({ id: added.id, name: '继续手绘' })
    expect(resumed.layers.some(l => l.id === ink)).toBe(true)
  }, 60_000)

  it('uses the embedded engine, preserves managed originals, deduplicates writes and checks revisions again after human approval', async () => {
    const { call, photoEditor, projects, actor, policy, harness, library } = await fixture()
    await library.initialize()
    const input = { title: '海报', width: 300, height: 200 }
    const creation = await call('photocraft_create', input)
    const { id: photoId } = creation.result as PhotoDocument
    const focus = (await harness.request({ type: 'resolveCurrentInput', operationId: 'focus-before-edits', ...actor, objectKind: 'photocraft', objectId: photoId })).result
    expect(creation).toMatchObject({ state: 'completed', result: { ...input, revision: 1 }, targetRefs: [{ kind: 'photocraft', id: photoId, revision: 1 }] })
    expect((await call('photocraft_create', input)).result).toEqual(creation.result)
    expect((await call('photocraft_list', {})).result).toEqual({ items: [{ ...input, id: photoId, revision: 1 }], nextOffset: null })
    const edit = { type: 'text', x: 12, y: 50, color: '#305088', text: 'HoodMagic', size: 20 }
    const edited = await call('photocraft_edit', { photoId, expectedRevision: 1, edit })
    expect(edited.result).toMatchObject({ revision: 2, layers: [{ kind: 'Type', text: edit.text }, { kind: 'Pixel' }] })
    const layer = (edited.result as PhotoDocument).layers[0]!.id
    const styled = await call('photocraft_edit', { photoId, expectedRevision: 2, edit: { type: 'textStyle', layer, bold: true, size: 28, color: '#2288aa' } }, 'style')
    const read = await call('photocraft_read', { photoId })
    expect(read.result).toEqual(styled.result)
    const label = (read.result as PhotoDocument).layers[0]!
    expect(label).toMatchObject({ id: layer, kind: 'Type', size: 28, text: edit.text, color: '#2288aa' })
    expect(label.bounds).toHaveLength(4)
    expect(JSON.stringify(read)).not.toMatch(/preview|base64|pcraft|filePath/u)
    expect((await photoEditor.get(photoId)).preview).toMatch(/^data:image/u)
    expect(confirmedSessionToolCandidates(await projects.list('operation', actor.projectId), actor.projectId, actor.sessionId)).toHaveLength(3)
    const reader = harness['goalReader']
    const target = { kind: 'photocraft' as const, id: photoId, revision: 1 }
    const contract = { version: 2 as const, rootTurnId: 'photo-root', hash: 'test', ...actor, generation: 1, userMessageId: 'message', userTextHash: 'text', decisionId: 'automatic', status: 'confirmed' as const,
      admission: { kind: 'policy_admitted' as const, policyVersion: 'autonomy-2026-11-17.1' as const, operationId: 'policy', inputId: 'input', permissionHash: 'permission', admittedAt: new Date().toISOString() },
      proposal: parseCreativeGoalProposal({ purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'photo', kind: 'photocraft', source: 'created' }], requirements: [{ id: 'goal', kind: 'photocraft_structure', targetSlot: 'photo', width: input.width, height: input.height, lastEdit: 'textStyle', layers: [{ text: edit.text, size: 28, color: '#2288AA', bounds: label.bounds }] }] }),
      bindings: { photo: { ref: target, sourceOperationId: creation.operationId } } }
    // Simulate the runtime's frozen turn; the tool receipts above were written by the real Main journal.
    await projects.commit('bind-original', {}, [{ kind: 'operation', id: contract.rootTurnId, projectId: actor.projectId, expectedRevision: 0,
      value: { sessionId: actor.sessionId, nativeGoal: contract, context: [focus], text: '海报', inputId: 'input', toolOperationIds: [creation.operationId, edited.operationId, styled.operationId],
        frozenInput: { nativeGoalTurnId: contract.rootTurnId, nativeGoalText: '海报' } } }], null)
    await expect(reader.created(contract, edited.operationId)).rejects.toThrow('native_goal_operation_not_a_create')
    expect((await reader.created(contract, creation.operationId)).refs).toEqual([target])
    expect(await reader.read(contract, target)).toMatchObject({ kind: 'photocraft', value: { revision: 3 } })
    expect((await evaluateCreativeGoal({ contract, reader, replyEnded: true })).complete).toBe(true)
    await policy('manual')
    const pending = expect(call('photocraft_edit', { photoId, expectedRevision: 3, edit: { type: 'deleteLayer', layer } }, 'late')).rejects.toMatchObject({ code: 'photocraft_stale', outcome: 'not_executed' })
    const approvals = async () => (await harness.request({ type: 'toolApprovals', ...actor })).result as CreativeToolApproval[]
    await vi.waitFor(async () => expect(await approvals()).toHaveLength(1))
    const [approval] = await approvals()
    expect(approval!.summary.zh).toContain('海报 · v3 · 删除图层 #' + layer)
    await photoEditor.edit({ id: photoId, expectedRevision: 3, operationId: 'human-edit', edit: { type: 'resize', width: 220, height: 200 } })
    await harness.request({ type: 'resolveToolApproval', ...actor, operationId: 'human-approve', approvalId: approval!.id, expectedRevision: approval!.revision, decision: 'approve' })
    await pending
    expect(await photoEditor.get(photoId)).toMatchObject({ width: 220, height: 200, revision: 4, layers: [{ id: layer, text: edit.text }, { kind: 'Pixel' }] })
    await expect(reader.read(contract, target)).rejects.toThrow()
    expect((await evaluateCreativeGoal({ contract, reader, replyEnded: true })).complete).toBe(false)
  }, 30_000)
})
