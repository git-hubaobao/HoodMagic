import { createHash } from 'node:crypto'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { PORTABLE_PROJECT_DOCUMENTS, PORTABLE_STORYBOARD_CANVAS_SCHEMA, PORTABLE_STORYBOARD_DOCUMENT, type PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { parsePortableStoryboard } from '../../workbench/storyboard/StoryboardPortable'
import { assemblePortableProject } from '../../workbench/projects/PortableProjectAssembly'
import { assembleCheckpoint, type ProjectCapture } from './ProjectFileModel'

const now = '2026-12-15T00:00:00.000Z'
const bytes = Buffer.from('synthetic')
const sha256 = createHash('sha256').update(bytes).digest('hex'), contentId = `${sha256}.png`
const content = { kind: 'managed', contentId, sha256, sizeBytes: bytes.length, mimeType: 'image/png' } as const
const original = { id: contentId, sha256, sizeBytes: bytes.length, mimeType: content.mimeType, relativePath: `blobs/${contentId}`,
  originalName: 'Frame', createdAt: now, contentKind: 'image' } as const
const resolve = async () => ({ content: original, filePath: `tmp/${contentId}` })
const bookId = 'book', rowId = 'row', nodeId = 'same', semanticHash = 'b'.repeat(64)
const tasks = ['board-a', 'board-b'].map((workspaceItemId, index) => ({ id: `task-${index}`, workspaceItemId,
  title: 'Board', kind: 'canvas' as const, sourceWorkflowId: createPrimaryWorkflow(workspaceItemId).id,
  sortOrder: index, canvasPath: `canvases/canvas-${index}` }))
function shot(index: number) {
  const workflowId = tasks[index]!.sourceWorkflowId, snapshotId = `shot-${index}`
  const source = { kind: 'workbench_content', contentId, snapshotId, bookId, rowId, ownerNodeId: nodeId }
  const facts = { origin: 'storyboard', contentIdentity: `sha256:${sha256}`, contentHash: sha256, mediaKind: 'image', role: 'reference_image', order: 0 }
  const graph = { workflowId, targetNodeId: nodeId, storyboard: { snapshotId, bookId, rowId, semanticHash },
    prompt: { sourceNodeId: 'former-source', text: nodeId }, references: [{ ...facts, sourceNodeId: 'former-source', source }] }
  return { ref: { ...source, ...facts }, frozen: { snapshotId, bookId, rowId, acceptedRevisions: {}, compilerVersion: 'shot/1',
    semanticHash, contentIds: [contentId], snapshot: { foreignHistory: true, canvasOwner: { workflowId, nodeId }, graph, sourceRunId: workflowId } } }
}
function fixture(live = false): ProjectCapture {
  const storyboards = parsePortableStoryboard({ version: 1, scope: 'history', contents: [content], books: [{
    document: { book: { bookId, schemaVersion: 1, title: 'Shots', revision: 1, structureRevision: 1, defaultsRevision: 1,
      defaults: { configuration: {} }, globalContext: '', createdAt: now, updatedAt: now }, columns: [], cells: [],
      rows: [{ rowId, bookId, orderKey: 1, shotNumber: '1', title: '', revision: 1 }] },
    versions: [], snapshots: tasks.map((_, i) => shot(i).frozen),
  }] })
  const boards = new Map(tasks.map(({ workspaceItemId }, i) => {
    const ref = shot(i).ref
    const bundle: PortableProjectBundle = {
      manifest: { format: 'hoodmagic-project', formatVersion: 2, packageId: `package-${i}`, title: 'Board', createdAt: now,
        producerVersion: '1', canvasSchema: PORTABLE_STORYBOARD_CANVAS_SCHEMA, files: [], externalDependencies: [], runtimeBindingHints: [],
        documents: { ...PORTABLE_PROJECT_DOCUMENTS, storyboards: PORTABLE_STORYBOARD_DOCUMENT } },
      canvas: { schema: PORTABLE_STORYBOARD_CANVAS_SCHEMA, name: 'Board', viewport: createPrimaryWorkflow(workspaceItemId).viewport,
        edges: [], groups: [], nodes: [{ id: nodeId, type: 'video_generation', position: { x: 0, y: 0 }, data: { label: 'Video',
          resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false,
          returnLastFrame: false, generationMode: 'reference' } }, ...(live ? [{ id: 'former-source', type: 'storyboard_source' as const,
            position: { x: 1, y: 1 }, data: { bookId, rowScope: { kind: 'all' as const } } }] : [])] },
      results: [], materials: [{ id: 'shared', name: `Frame ${i}`, mediaKind: 'image', content }], storyboards,
      inputs: [{ kind: 'transfer_original', inputId: contentId, content, name: 'Frame', descriptor: { inputId: contentId, sourceKind: 'storyboard_original' } }],
      transferredHistories: [{ nodeId, versions: [], archivedAttempts: [{ attemptId: `attempt-${i}`, submissionSequence: 1,
        originalStatus: 'submission_unknown', acceptedAt: now, updatedAt: now, inputSnapshot: { prompt: nodeId, references: [ref] },
        configurationSnapshot: { nested: [[ref]] } }] }],
    }
    return [workspaceItemId, assemblePortableProject(bundle, [{ bytes, content: original }])] as const
  }))
  const library = { folders: [], entries: [{ id: 'entry', title: 'Image', contentKind: 'image' as const, revision: 1,
    createdAt: now, source: { kind: 'legacy_asset' as const, assetId: 'shared' }, contentId, categories: [] }],
    placements: [{ id: 'placement', entryId: 'entry', folderId: null, revision: 1, origin: 'local' as const }],
    views: [{ assetId: 'shared', entryId: 'entry' }] }
  return { boards, entries: [], payload: { version: 1, project: { title: 'Film', sourceId: 'project', brief: '', creationMode: 'canvas' },
    tasks, sessions: [{ kind: 'session', id: 'session', projectId: 'project', revision: 1, createdAt: now, updatedAt: now,
      value: { role: 'primary', title: 'Main', workspaceId: 'workspace', draft: '', messages: [] } }],
    documents: tasks.map(({sourceWorkflowId}, i) => ({ id: `note-${i}`, kind: 'document', projectId: 'project',
      revision: 1, createdAt: now, updatedAt: now, value: { documentKind: 'note', workflowId: sourceWorkflowId,
        references: [{ sourceNodeId: nodeId, targetNodeIds: [nodeId], text: nodeId,
          children: [{ ownerNodeId: nodeId, targetNodeId: nodeId }] }] } })), links: [], directors: [], animations: [], workHistory: [], storyboards,
    library, originals: [{ contentId, sha256, name: 'Frame', path: original.relativePath,
      sizeBytes: bytes.length, mimeType: content.mimeType }] } }
}

it('copies history-only books, recursively scopes both same-name owners and shares just one material without mutating the source', async () => {
  const capture = fixture(), before = structuredClone(capture)
  const copy = await assembleCheckpoint(capture, true, resolve)
  const ids = new Set<string>(), materials = new Set<string>()
  for (const [i, task] of copy.payload.tasks.entries()) {
    function read(path: string) {
      const entry = copy.entries.find(e => e.path === `${task.canvasPath}/${path}`)!
      if (entry.source.kind !== 'bytes') throw new Error('Expected JSON')
      return JSON.parse(Buffer.from(entry.source.bytes).toString('utf8'))
    }
    const nodes = read(PORTABLE_PROJECT_DOCUMENTS.canvas).nodes
    expect(nodes).toHaveLength(1)
    expect(nodes[0].data.storyboardInput).toBeUndefined()
    const id = nodes[0].id
    ids.add(id)
    expect(copy.payload.documents[i]!.value).toMatchObject({ workflowId: task.sourceWorkflowId,
      references: [{ sourceNodeId: id, targetNodeIds: [id], text: nodeId, children: [{ ownerNodeId: id, targetNodeId: id }] }] })
    materials.add(read(PORTABLE_PROJECT_DOCUMENTS.materials).materials[0].id)
    const history = read(PORTABLE_PROJECT_DOCUMENTS.results).transferredHistories[0]
    const book = read(PORTABLE_STORYBOARD_DOCUMENT).books[0]
    expect(book).toEqual(copy.payload.storyboards.books[0])
    const frozen = book.snapshots[i], graph = frozen.snapshot.graph
    expect(frozen.snapshot.canvasOwner).toEqual({ nodeId: id, workflowId: task.sourceWorkflowId })
    expect(frozen.snapshot.sourceRunId).not.toBe(task.sourceWorkflowId)
    expect(graph).toMatchObject({ workflowId: task.sourceWorkflowId, targetNodeId: id, prompt: { text: nodeId } })
    expect(graph.prompt.sourceNodeId).not.toBe('former-source')
    expect(graph.references[0].sourceNodeId).toBe(graph.prompt.sourceNodeId)
    const mapped = { snapshotId: frozen.snapshotId, rowId: frozen.rowId, bookId: frozen.bookId, ownerNodeId: id, contentId }
    expect(graph.references[0].source).toMatchObject(mapped)
    expect(history).toMatchObject({ nodeId: id, versions: [], archivedAttempts: [{ originalStatus: 'submission_unknown',
      inputSnapshot: { prompt: nodeId, references: [mapped] }, configurationSnapshot: { nested: [[mapped]] } }] })
  }
  expect(ids.size).toBe(2)
  expect(ids.has(nodeId)).toBe(false)
  expect(materials.size).toBe(1)
  expect(materials.has('shared')).toBe(false)
  const [assetId] = materials
  expect(copy.payload.library).toMatchObject({ entries: [{ source: { assetId } }],
    views: [{ assetId, entryId: copy.payload.library!.entries[0]!.id }] })
  expect(structuredClone(capture)).toEqual(before)
})

it.each([
  'cross-board', 'missing book', 'missing original', 'wrong hash', 'wrong kind', 'hidden origin', 'hidden kind', 'fake cell',
  'wrong order', 'wrong role', 'missing graph', 'forged configuration', 'fake graph owner', 'fake graph row',
  'material bytes', 'material kind', 'material owner', 'material alias', 'material vs row', 'material vs project',
])('rejects %s before resolving any original', async kind => {
  const capture = fixture(true), board = capture.boards.get('board-a')!, bundle = board.bundle
  const history = bundle.transferredHistories![0]!, attempt = history.archivedAttempts![0]!
  const ref = { ...shot(0).ref }
  if (kind === 'cross-board') ref.snapshotId = shot(1).ref.snapshotId
  if (kind === 'wrong hash') ref.contentHash = 'a'.repeat(64)
  if (kind === 'wrong kind') ref.mediaKind = 'video'
  if (kind === 'hidden origin') ref.origin = 'uploaded_asset'
  if (kind === 'hidden kind') ref.kind = 'asset'
  if (kind === 'fake cell') ref.kind = 'storyboard_cell_content'
  if (kind === 'wrong order') ref.order = 2
  if (kind === 'wrong role') ref.role = 'first_frame'
  if (kind === 'missing graph') Reflect.deleteProperty(capture.payload.storyboards.books[0]!.snapshots[0]!.snapshot, 'graph')
  const material = { ...bundle.materials[0]! }
  if (kind === 'material bytes') material.content = { ...content, contentId: `${sha256}.jpg` }
  if (kind === 'material alias') material.content = { ...content, assetId: 'other' }
  if (kind === 'material kind') material.mediaKind = 'video'
  if (kind === 'material vs project') material.id = 'project'
  if (kind === 'material vs row') material.id = rowId
  if (kind === 'material owner') material.directorExportId = 'other'
  const graph = capture.payload.storyboards.books[0]!.snapshots[0]!.snapshot.graph as ReturnType<typeof shot>['frozen']['snapshot']['graph']
  if (kind === 'fake graph owner') graph.references[0]!.source.ownerNodeId = 'other'
  if (kind === 'fake graph row') graph.storyboard.rowId = 'other'
  const changed = { ...bundle, materials: [material], transferredHistories: [{ ...history, archivedAttempts: [{ ...attempt,
    inputSnapshot: { references: [ref] }, configurationSnapshot: kind === 'forged configuration' ? { nested: [[shot(1).ref]] } : {} }] }] }
  if (kind === 'missing book') delete changed.storyboards
  if (kind === 'missing original') changed.inputs = []
  capture.boards.set('board-a', { ...board, bundle: changed })
  const read = vi.fn(resolve)
  await expect(assembleCheckpoint(capture, true, read)).rejects.toThrow(/incomplete project closure/)
  expect(read).not.toHaveBeenCalled()
})

it('accepts live book dependencies without rewriting the source node as a detached history ID', async () => {
  const copy = await assembleCheckpoint(fixture(true), true, resolve)
  const entry = copy.entries.find(e => e.path === `canvases/canvas-0/${PORTABLE_PROJECT_DOCUMENTS.canvas}`)!
  if (entry.source.kind !== 'bytes') throw new Error('Expected JSON')
  const { nodes } = JSON.parse(Buffer.from(entry.source.bytes).toString('utf8'))
  const shots = copy.payload.storyboards.books[0]!.snapshots
  expect(shots[0]!.snapshot.graph).toMatchObject({ prompt: { sourceNodeId: nodes[1].id } })
  expect(shots[1]!.snapshot.graph).not.toMatchObject({ prompt: { sourceNodeId: nodes[1].id } })
})

it('keeps a successful version and its selected output distinct from the shot and archived attempts', async () => {
  const capture = fixture(), board = capture.boards.get('board-a')!
  const history = board.bundle.transferredHistories![0]!, attempt = history.archivedAttempts![0]!
  const result = { snapshotId: 'result', outputId: 'output' }
  const video = { ...content, contentId: `${sha256}.mp4`, mimeType: 'video/mp4' }
  const bundle: PortableProjectBundle = { ...board.bundle,
    results: [{ id: result.snapshotId, workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas', sourceNodeId: nodeId,
      mediaKind: 'video', name: 'Clip', sourceSummary: { label: 'Video' }, createdAt: now, outputs: [{ id: result.outputId,
        index: 0, role: 'video', mediaKind: 'video', name: 'Clip', content: video }] }],
    transferredHistories: [{ ...history, selection: { ...result, policy: 'pinned' }, versions: [{ snapshotId: result.snapshotId,
      submissionSequence: 2, originalPurpose: 'generation', inputSnapshot: attempt.inputSnapshot,
      configurationSnapshot: attempt.configurationSnapshot, outputMetadata: { output: { width: 32 } } }] }],
  }
  const videoOriginal = { ...original, id: video.contentId, relativePath: `blobs/${video.contentId}`, mimeType: video.mimeType,
    contentKind: 'video' as const }
  capture.boards.set('board-a', assemblePortableProject(bundle, [{ bytes, content: original }, { bytes, content: videoOriginal }]))
  const copy = await assembleCheckpoint(capture, true, async id => id === video.contentId ? { content: videoOriginal, filePath: `tmp/${id}` } : resolve())
  const entry = copy.entries.find(e => e.path === `canvases/canvas-0/${PORTABLE_PROJECT_DOCUMENTS.results}`)!
  if (entry.source.kind !== 'bytes') throw new Error('Expected JSON')
  const { snapshots, transferredHistories } = JSON.parse(Buffer.from(entry.source.bytes).toString('utf8'))
  const mapped = transferredHistories[0], outputId = snapshots[0].outputs[0].id
  expect(mapped.selection).toEqual({ snapshotId: snapshots[0].id, outputId, policy: 'pinned' })
  expect(mapped.versions[0].outputMetadata).toEqual({ [outputId]: { width: 32 } })
  const shotId = copy.payload.storyboards.books[0]!.snapshots[0]!.snapshotId
  expect(mapped.versions[0].snapshotId).not.toBe(shotId)
  expect(mapped.versions[0].inputSnapshot.references[0]).toMatchObject({ snapshotId: shotId, ownerNodeId: mapped.nodeId })
  expect(mapped.versions[0].configurationSnapshot).toEqual(mapped.archivedAttempts[0].configurationSnapshot)
})
