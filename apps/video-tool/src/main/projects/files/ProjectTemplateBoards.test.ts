import { createPrimaryWorkflow, createStoryboardRowEdge, type WorkflowNode, type WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import { afterEach, expect, it } from 'vitest'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { allocateProjectIdentities, remapPortableProject } from '../../workbench/projects/PortableProjectIdentityMap'
import { assemblePortableProject, type AssembledPortableProject } from '../../workbench/projects/PortableProjectAssembly'
import { validatePortableBundleRelationships } from '../../workbench/projects/PortableProjectValidation'
import { createBlankCanvasBlueprint } from '../../workbench/templates/CanvasTemplateBlueprint'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { validateProjectFileEdits } from './ProjectFileEdits'
import type { ProjectCapture } from './ProjectFileModel'
import { assertTemplateBoard, projectTemplateBoards } from './ProjectTemplateBoards'

type Plugins = Parameters<typeof projectTemplateBoards>[1]
const empty = (): Plugins => ({ storyboards: { version: 1, scope: 'history', books: [], contents: [] }, edits: { version: 2, projects: [], backups: [], originals: [] } })
const capture = (board: AssembledPortableProject): ProjectCapture => ({ boards: new Map([['board', board]]), entries: [], payload: {} as ProjectCapture['payload'] })
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })

it('replaces real synthetic originals, pins, selections and attached private inputs with an empty remappable native graph', async () => {
  const f = await templateServiceTestFixture()
  cleanup.push(f.close)
  const input = capture(f.assembled), before = JSON.stringify(f.assembled.bundle)
  const { boards, missing } = projectTemplateBoards(input, empty())
  expect(JSON.stringify(f.assembled.bundle)).toBe(before)
  const { bundle, entries } = boards.get('board')!
  assertTemplateBoard('board',bundle,empty())
  const edited=structuredClone(bundle)
  const node=edited.canvas.nodes.find(n=>n.type==='image_generation')!
  Object.assign(node.data,{prompt:'private',providerProfileId:'reattach-private-profile'})
  expect(()=>assertTemplateBoard('board',edited,empty())).toThrow()
  const source = f.assembled.bundle.canvas
  expect(bundle.canvas.viewport).toEqual(source.viewport)
  expect(bundle.canvas.nodes.map(({ id, position, groupId }) => ({ id, position, groupId }))).toEqual(source.nodes.map(({ id, position, groupId }) => ({ id, position, groupId })))
  expect(bundle.canvas.edges.map(({ binding, ...edge }) => edge)).toEqual(source.edges.map(({ binding, ...edge }) => edge))
  expect(bundle.canvas.edges.find(e => e.id === 'edge-old')?.binding).toEqual({ mode: 'follow_active', sourceNodeId: 'node-image' })
  expect(bundle.canvas.nodes.find(n => n.id === 'old-result')).toMatchObject({ type: 'image_asset', data: { status: 'Unknown' } })
  expect(bundle.materials).toHaveLength(2)
  for (const m of bundle.materials) {
    expect(m.content.kind).toBe('missing')
    if (m.content.kind === 'missing') expect(bundle.manifest.externalDependencies).toContainEqual(expect.objectContaining({ id: m.content.dependencyId, kind: 'missing_original' }))
  }
  expect(bundle.inputs).toEqual([])
  expect(bundle.results).toEqual([])
  expect(bundle.transferredHistories).toBeUndefined()
  expect(missing.join('\n')).toMatch(/attachments\.0/)
  expect(missing.join('\n')).toMatch(/invocationInputs\.1/)
  expect(entries.every(entry => entry.path.endsWith('.json') && entry.source.kind === 'bytes')).toBe(true)
  const text = entries.map(e => e.source.kind === 'bytes' ? Buffer.from(e.source.bytes).toString() : 'file').join('\n')
  for (const { content } of f.original.originals) expect(text).not.toContain(content.sha256)
  expect(text).not.toMatch(/snapshot-A|output-A|asset-image|context\.md|mask\.png|importedSelection|documentText|transferredHistories|contentIdentity|Original model label/)
  const clone = remapPortableProject(bundle, allocateProjectIdentities(bundle))
  validatePortableBundleRelationships(assemblePortableProject(clone, []).bundle)
  expect(f.notCalled).not.toHaveBeenCalled()
}, 30000)

function board(nodes: WorkflowNode[], edges: PortableProjectBundle['canvas']['edges'] = []) {
  const { bundle } = createBlankCanvasBlueprint('Private board')
  return { bundle: { ...bundle, canvas: { ...bundle.canvas, nodes, edges } }, entries: [] }
}
const position = { x: 22, y: 5 }
it('binds only the supplied nested book, clears retained history and starts both document source revisions at one', async () => {
  const f = await templateServiceTestFixture()
  cleanup.push(f.close)
  const plugins = empty()
  const book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'first', title: 'First' } })
  const other = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'second', title: 'Other' } })
  const bookId = book.book.bookId, rowId = book.rows[0]!.rowId
  plugins.storyboards = await f.store.workbench({ type: 'captureStoryboardPortable', input: { bookIds: [bookId, other.book.bookId], includeHistory: true } })
  const source: WorkflowStoryboardSourceNode = { id: 'book', type: 'storyboard_source', position, data: { bookId, rowScope: { kind: 'selected', rowIds: [rowId] } } }
  const input = capture(board([source,
    { id: 'video', type: 'video_generation', position, data: { label: 'Video', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false,
      watermark: false, enableWebSearch: false, returnLastFrame: false, generationMode: 'reference', storyboardInput: { retainedSnapshotId: 'private-snapshot', source: { bookId, rowId }, overrides: {}, bindingPolicyVersion: 1 } } },
    { id: 'director', type: 'director_scene', position, data: { documentId: 'scene', label: 'Scene', sourceRevision: 9 } },
    { id: 'animation', type: 'animation_source', position, data: { documentId: 'animation-document', label: 'Animation', sourceRevision: 4 } },
  ], [createStoryboardRowEdge(source, rowId, 'video', 'shot')]))
  const { bundle } = projectTemplateBoards(input, plugins).boards.get('board')!
  expect(bundle.storyboards?.books).toEqual(plugins.storyboards.books.filter(b => b.document.book.bookId === bookId))
  expect(bundle.manifest.formatVersion).toBe(2)
  expect(JSON.stringify(bundle)).not.toContain('private-snapshot')
  expect(bundle.canvas.edges[0]).toMatchObject({ sourceHandle: `shot:${rowId}`, targetHandle: 'shotInput', binding: { mode: 'storyboard_row', rowId, bookId } })
  expect(bundle.canvas.nodes.slice(2)).toMatchObject([{ data: { documentId: 'scene', sourceRevision: 1 } }, { data: { documentId: 'animation-document', sourceRevision: 1 } }])
  expect(() => projectTemplateBoards(input, empty())).toThrow('storyboard_shell')
}, 30000)

it('keeps sequence and local recipe ports and links only a matching empty edit project', () => {
  const plugins = empty(), editProjectId = 'edit-' + 'a'.repeat(64), at = '2026-01-01T00:00:00.000Z'
  const tracks = [{ id: 'picture', kind: 'video' as const, clips: [] }]
  plugins.edits.projects.push({ id: editProjectId, name: 'Edit', revision: 0, createdAt: at, updatedAt: at, undo: [], redo: [], operations: [],
    sequence: { id: editProjectId, revision: 0, tracks }, canvas: { workflowId: createPrimaryWorkflow('board').id, workflowOwnerId: 'board', nodeId: 'edit', legacySequenceRevision: 0 } })
  const input = capture(board([
    { id: 'media', type: 'video_asset', position, data: { assetId: 'private-asset', assetUrl: 'file:///private.mov', name: 'private.mov', status: 'Active', namespace: 'public' } },
    { id: 'edit', type: 'edit_sequence', position, data: { name: 'Private edit', editProjectId, sequence: { id: 'private-sequence', revision: 3, tracks: [
      { id: 'private-track', kind: 'video', clips: [{ id: 'private-clip', muted: false, startMs: 0, inMs: 0, outMs: 1000, source: { nodeId: 'media', assetId: 'private-asset', durationMs: 1000, contentHash: 'b'.repeat(64) } }] },
    ] } } },
    { id: 'split', type: 'local_media_recipe', position, data: { name: 'Private recipe', recipe: { kind: 'separate_av' } } },
  ], [
    { id: 'sequence', sourceNodeId: 'media', sourceHandle: 'video', targetNodeId: 'edit', targetHandle: 'sequenceMedia', order: 0, binding: { mode: 'asset', assetId: 'private-asset', sourceNodeId: 'media' } },
    { id: 'source', sourceNodeId: 'media', sourceHandle: 'video', targetNodeId: 'split', targetHandle: 'localMedia', order: 0 },
  ]))
  const { bundle } = projectTemplateBoards(input, plugins).boards.get('board')!
  expect(bundle.canvas.nodes[1]).toMatchObject({ type: 'edit_sequence', data: { editProjectId, sequence: { revision: 0, tracks: [{ kind: 'video', clips: [] }] } } })
  expect(bundle.canvas.edges[0]?.binding).toMatchObject({ mode: 'asset', assetId: bundle.materials[0]!.id })
  expect(JSON.stringify(bundle)).not.toMatch(/private|file:\/\/|contentHash/iu)
  assertTemplateBoard('board',bundle,plugins)
  validateProjectFileEdits(plugins.edits, new Map([['board', bundle]]))
  expect(() => projectTemplateBoards(input, empty())).toThrow('edit_shell')
})

it('fails explicitly instead of dropping an opaque node or leaking its payload', () => {
  const input = capture(board([{ id: 'unknown', type: 'compatibility', position, data: { archive: { payload: 'private' } } } as unknown as WorkflowNode]))
  expect(() => projectTemplateBoards(input, empty())).toThrow('project_template_unsupported_node: compatibility')
})
