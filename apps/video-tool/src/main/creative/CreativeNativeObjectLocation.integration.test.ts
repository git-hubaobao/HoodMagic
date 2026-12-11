import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createCanvasPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeProjectDeletionService } from './CreativeProjectDeletionService'
import { createCreativeNativeObjectLocation } from './CreativeNativeObjectLocation'
import { createCreativeArtifactPresentation } from './tools/CreativeArtifactPresentation'
import { safeCreativeArtifactRefs } from './CreativeTurnArtifacts'
import { classifyAssistantError } from './CreativeAssistantErrors'

const close: (() => Promise<void>)[] = [], proofs: Record<string, unknown>[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const dispose of close.splice(0).reverse()) await dispose() })
afterAll(async () => {
  const directory = path.resolve('../../output/creative-assistant-ux-2026-11-09/feedback-2026-11-10/continuation-2026-11-11')
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, 'canvas-native-owner-scope-integration.json'), JSON.stringify({ status: proofs.length === 6 ? 'Passed' : 'Failed', boundary: 'Production Main location and card projection, real SQLite projects/links/deletion impact and isolated native JSON workflows. No Renderer, Electron, runtime/model request, media generation or paid call.', proofs }, null, 2))
})
async function fixture() {
  const parent = path.resolve('../../tmp/creative-assistant-feedback-2026-11-10/native-owner-scope'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), store = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
  close.push(() => store.close())
  const data = new VideoToolDataStore(path.join(root, 'data.json')); await data.read()
  const projects = new CreativeProjectService(store, data, async () => false)
  const created = await projects.createProject({ operationId: 'project', title: 'Exact owners', creationMode: 'mixed' }) as { projectId: string }
  const foreign = await projects.createProject({ operationId: 'foreign-project', title: 'Foreign owners', creationMode: 'mixed' }) as { projectId: string }
  const repository = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const workflows = { getWorkflowRepository: () => repository }, deps = { projects, workflows, core: {}, chatText: {}, animation: {} }
  const locate = createCreativeNativeObjectLocation(deps as unknown as Parameters<typeof createCreativeNativeObjectLocation>[0])
  const read = createCreativeArtifactPresentation(deps as Parameters<typeof createCreativeArtifactPresentation>[0])
  const make = async (token: string, projectId = created.projectId, nodeId = 'node-1') => {
    const task = await projects.createTask({ operationId: 'task-' + token, projectId, kind: 'canvas', title: token }) as { workspaceItemId: string }
    const owner = await projects.canvasWorkflowOwnerId(task.workspaceItemId)
    const initial = await repository.getPrimaryWorkflow(owner, createCanvasPrimaryWorkflow)
    const workflow = await repository.saveWorkflow({ expectedRevision: initial.revision, workflow: { ...initial, name: token, nodes: nodeId ? [{ id: nodeId, type: 'prompt', position: { x: 80, y: 440 }, data: { label: token, text: 'Actual ' + token } }] : [], edges: [] } })
    return { task, workflow }
  }
  const link = async (token: string, workflow: WorkflowDocument, projectId = created.projectId, access = 'write', nodeId = 'node-1', parentId: string | null = workflow.id) => projects.commit('link-' + token, { token }, [{ kind: 'link', id: 'link-' + token, projectId, expectedRevision: 0, value: { objectKind: 'canvas_node', objectId: nodeId, ...(parentId ? { parentId } : {}), relation: projectId === created.projectId ? 'owned' : 'reference', access } }], {})
  const request = (parentId?: string, revision?: number) => ({ type: 'locateObject' as const, projectId: created.projectId, objectKind: 'canvas_node', objectId: 'node-1', ...(parentId !== undefined ? { parentId } : {}), ...(revision !== undefined ? { revision } : {}) })
  const snapshot = async (graphs: readonly WorkflowDocument[]) => ({ project: await projects.snapshot(), data: await data.read(), files: await Promise.all(graphs.map(graph => readFile(path.join(root, 'workflows', graph.id + '.json'), 'utf8'))) })
  return { root, store, data, projects, repository, created, foreign, make, link, request, locate, read, snapshot }
}

describe('Main exact native result owner scope', () => {
  it('opens either same-ID node only with its actual workflow and rejects legacy ambiguity without writing', async () => {
    const f = await fixture(), a = await f.make('first'), b = await f.make('second')
    // Existing profiles may have only the first old kind:id link. Native task
    // membership, rather than that stale link, establishes the explicit owner.
    await f.link('legacy-first-only', a.workflow)
    const before = await f.snapshot([a.workflow, b.workflow])
    for (const item of [a, b]) expect(await f.locate(f.request(item.workflow.id, item.workflow.revision))).toMatchObject({ kind: 'task', id: item.task.workspaceItemId, targetId: 'node-1', source: { owner: { kind: 'canvas', workspaceItemId: item.task.workspaceItemId, workflowId: item.workflow.id, nodeId: 'node-1' } } })
    const error = await f.locate(f.request()).catch(error => error), detail = classifyAssistantError(error)
    expect(detail).toMatchObject({ code: 'creative_object_ambiguous', scope: 'permission', retryable: false }); expect(detail.messageZh).toMatch(/同一局部对象编号/u); expect(detail.messageEn).toMatch(/local object ID/u)
    expect(await f.snapshot([a.workflow, b.workflow])).toEqual(before)
    proofs.push({ id: 'same-local-id-explicit-owner-and-legacy-ambiguity', status: 'Passed', correctSources: [a.workflow.id, b.workflow.id], zeroWrites: true, staleSingleLinkDoesNotAuthorizeFallback: true })
  })
  it('rejects a foreign or invented parent before reading that workflow and never guesses another owner', async () => {
    const f = await fixture(), a = await f.make('owned'), foreign = await f.make('foreign', f.foreign.projectId)
    await f.link('owned', a.workflow)
    // Standalone cross-project Canvas links are not a product authorization
    // path. An old or forged read link cannot bypass native task membership.
    await f.link('foreign-read-link', foreign.workflow, f.created.projectId, 'read')
    const before = await f.snapshot([a.workflow, foreign.workflow]), get = vi.spyOn(f.repository, 'getWorkflow')
    for (const parentId of [foreign.workflow.id, 'workflow-invented-primary', '']) await expect(f.locate(f.request(parentId))).rejects.toMatchObject({ detail: { code: 'creative_object_scope_invalid' } })
    expect(await f.read(f.created.projectId, [{ kind: 'canvas_node', id: 'node-1', parentId: foreign.workflow.id }])).toEqual([expect.objectContaining({ state: 'unavailable', openable: false })])
    expect(get).not.toHaveBeenCalled(); expect(await f.snapshot([a.workflow, foreign.workflow])).toEqual(before)
    proofs.push({ id: 'foreign-and-invented-parent-zero-ungranted-reads', status: 'Passed', foreignReadLinkDoesNotGrantCanvasAuthority: true, ungrantedWorkflowReads: 0, zeroWrites: true })
  })
  it('keeps a legacy unique node usable and verifies captured revisions while allowing later human edits', async () => {
    const f = await fixture(), a = await f.make('unique'); await f.make('empty-authorized', f.created.projectId, '')
    const stale = await f.make('stale-other-parent', f.foreign.projectId)
    await f.link('stale-other-parent-read', stale.workflow, f.created.projectId, 'read')
    await f.link('unique-legacy-parentless', a.workflow, f.created.projectId, 'write', 'node-1', null)
    expect(await f.locate(f.request())).toMatchObject({ id: a.task.workspaceItemId })
    expect(await f.read(f.created.projectId, [{ kind: 'canvas_node', id: 'node-1' }])).toEqual([expect.objectContaining({ title: 'unique', readOnly: false, state: 'available' })])
    const human = await f.repository.saveWorkflow({ expectedRevision: a.workflow.revision, workflow: { ...a.workflow, name: 'Human continued editing' } })
    const before = await f.snapshot([human])
    expect(await f.locate(f.request(human.id, a.workflow.revision))).toMatchObject({ id: a.task.workspaceItemId, sourceRevision: a.workflow.revision })
    await expect(f.locate(f.request(human.id, human.revision + 1))).rejects.toMatchObject({ detail: { code: 'creative_object_version_missing' } })
    for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) await expect(f.locate(f.request(human.id, revision))).rejects.toMatchObject({ detail: { code: 'creative_object_scope_invalid' } })
    expect(await f.snapshot([human])).toEqual(before)
    proofs.push({ id: 'legacy-unique-current-native-edit-and-version-scope', status: 'Passed', missingParentLegacyLinkSupported: true, wrongParentPermissionNeverInherited: true, historicalReferenceMayOpenCurrentNativeObject: true, impossibleVersionsRejected: true, zeroWrites: true })
  })
  it('projects the exact parent permission and title and makes ambiguous or foreign sources unavailable', async () => {
    const f = await fixture(), a = await f.make('First title'), b = await f.make('Second title'), foreign = await f.make('Foreign title', f.foreign.projectId)
    await f.link('first-read', a.workflow, f.created.projectId, 'read'); await f.link('second-write', b.workflow)
    const before = await f.snapshot([a.workflow, b.workflow, foreign.workflow])
    expect(await f.read(f.created.projectId, [{ kind: 'canvas_node', id: 'node-1', parentId: a.workflow.id }, { kind: 'canvas_node', id: 'node-1', parentId: b.workflow.id }])).toEqual([expect.objectContaining({ title: 'First title', readOnly: true, state: 'available' }), expect.objectContaining({ title: 'Second title', readOnly: false, state: 'available' })])
    expect(await f.read(f.created.projectId, [{ kind: 'canvas_node', id: 'node-1' }, { kind: 'canvas_node', id: 'node-1', parentId: foreign.workflow.id }, { kind: 'canvas_node', id: 'node-1', parentId: a.workflow.id, revision: 99 }])).toEqual([expect.objectContaining({ state: 'unavailable', openable: false }), expect.objectContaining({ state: 'unavailable', openable: false }), expect.objectContaining({ state: 'unavailable', reasonCode: 'version_missing', openable: false })])
    expect(await f.snapshot([a.workflow, b.workflow, foreign.workflow])).toEqual(before)
    proofs.push({ id: 'presentation-owner-permission-title-and-version', status: 'Passed', noWrongCardPermission: true, ambiguityAndForeignUnavailable: true, zeroWrites: true })
  })
  it('preserves distinct native parents and versions when projecting durable turn results', () => {
    const a = { kind: 'canvas_node' as const, id: 'node-1', parentId: 'workflow-a', revision: 1 }, b = { ...a, parentId: 'workflow-b' }, newer = { ...a, revision: 2 }
    expect(safeCreativeArtifactRefs([a, b, newer, a])).toEqual([a, b, newer])
    expect(safeCreativeArtifactRefs([{ ...a, parentId: '../invalid-owner' }])).toEqual([])
    proofs.push({ id: 'turn-results-parent-and-version-identity', status: 'Passed', distinctParentsAndVersions: true, invalidOwnerCannotBecomeLegacy: true })
  })
  it('does not mistake another workflow local ID for shared ownership and still protects the exact or unknown owner', async () => {
    const f = await fixture(), a = await f.make('Owned'), b = await f.make('Foreign', f.foreign.projectId)
    await f.link('own', a.workflow); await f.link('same-local-other-owner', b.workflow, f.foreign.projectId)
    const project = await f.projects.requireProject(f.created.projectId)
    await f.projects.updateProject({ operationId: 'trash', projectId: project.id, expectedRevision: project.revision, lifecycle: 'trashed' })
    const deletion = new CreativeProjectDeletionService({ store: f.store })
    const independent = await deletion.impact(project.id); expect(independent.blockers.map(blocker => blocker.code)).not.toContain('owned_object_referenced'); expect(independent.retainedObjects).toContainEqual(expect.objectContaining({ id: 'node-1', parentId: a.workflow.id }))
    await f.link('actual-shared-owner', a.workflow, f.foreign.projectId)
    expect((await deletion.impact(project.id)).blockers).toContainEqual(expect.objectContaining({ code: 'owned_object_referenced', id: 'link-actual-shared-owner' }))
    await f.link('legacy-unknown-owner', b.workflow, f.foreign.projectId, 'read', 'node-1', null)
    expect((await deletion.impact(project.id)).blockers).toContainEqual(expect.objectContaining({ code: 'owned_object_referenced', id: 'link-legacy-unknown-owner' }))
    proofs.push({ id: 'deletion-local-id-no-false-sharing-and-exact-reference-protection', status: 'Passed', otherWorkflowLocalIdIndependent: true, exactAndLegacyUnknownReferencesProtected: true, noNativeDeletion: true })
  })
})
