import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow, createPrimaryWorkflow, type WorkflowNode } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { createAnimationContent, REMOTION_TITLE } from '../../../shared/animation/model'
import { createDirectorObject, createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, type PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { EditProjectService } from '../../editProjects/EditProjectService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { freezeDirectorRender } from '../../workbench/director/DirectorSnapshots'
import { stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { writeProjectContainer } from '../../workbench/projects/ProjectContainerWriter'
import { sanitizePortableStoryboard } from '../../workbench/storyboard/StoryboardPortable'
import { freshTemplateProject, templateEntries, verifyTemplate } from '../ProjectTemplateCodec'
import { inspectAnimations } from './ProjectFileAnimationsValidation'
import { inspectDirectors } from './ProjectFileDirectorValidation'
import { collectProjectFileEdits, validateProjectFileEdits } from './ProjectFileEdits'
import { jsonEntry, subContainer, verifyProject, type ProjectCapture, type ProjectFileManifest } from './ProjectFileModel'
import { assertTemplatePlugins } from './ProjectTemplatePluginValidation'
import { projectTemplatePlugins } from './ProjectTemplatePlugins'

const at = '2026-09-01T00:00:00.000Z', dates = { createdAt: at, updatedAt: at }
const sha256 = 'a'.repeat(64), contentId = `${sha256}.png`
const blob = { contentId, sha256, mimeType: 'image/png' as const, sizeBytes: 16 }
const asset = { ...blob, id: 'private-asset', name: 'private-original.png' }
const draft = { prompt: 'Editable prompt', parameters: {}, contextSelections: [], mediaSelections: [] }
const bookId = 'book', rowId = 'row', slots = [{ slotId: 'shot', selectedVersionId: 'private-media', role: 'reference_image' as const, order: 0, includedInVideoInput: true }]
function storyboard() {
  const cell = { bookId, rowId, revision: 6, valueRevision: 3, draftRevision: 2 }
  return sanitizePortableStoryboard({ version: 1, scope: 'history', contents: [{ kind: 'managed', ...blob }],
    bindingHints: [{ ownerId: bookId, modelLabel: 'private-model', field: 'videoModel' }], books: [{ document: {
      book: { bookId, schemaVersion: 1, title: 'Shots', revision: 8, structureRevision: 4, defaultsRevision: 1,
        defaults: { configuration: {} }, globalContext: 'Context', ...dates },
      columns: [
        { bookId, columnId: 'pictures', title: 'Frames', kind: 'image', revision: 3, options: [], binding: { kind: 'reference', role: 'reference_image', semanticOrder: 0 }, generationDefaults: draft },
        { bookId, columnId: 'lines', title: 'Lines', kind: 'text', revision: 1, options: [], binding: { kind: 'record_only' }, generationDefaults: {
          ...draft, references: [{ referenceId: 'private-lib', order: 0, source: { kind: 'managed', contentId, name: asset.name, mediaKind: 'image' } }] } },
      ], rows: [{ bookId, rowId, title: 'Shot', shotNumber: '01', orderKey: 1, revision: 2 }],
      cells: [
        { ...cell, columnId: 'pictures', cellId: 'frame', value: { kind: 'media', slots }, draft },
        { ...cell, columnId: 'lines', cellId: 'line', value: { kind: 'text', text: 'private-output' }, currentValueVersionId: 'private-take',
          draft: { ...draft, mediaSelections: ['shot'], audioModeDrafts: { speech: { prompt: 'private-dormant', providerId: '', model: '' } },
            imageAdvancedOptions: { videoInputReceipt: 'dc7b5cec-f00f-4cc3-9058-b9aab9530f2b' }, parameters: { transcriptionModelConfigId: 'private-model' }, references: [
            { referenceId: 'internal', order: 0, source: { kind: 'storyboard_media', slotId: 'shot', cellId: 'frame' } },
            { referenceId: 'private-document', order: 1, source: { kind: 'document', contentId, textContentId: contentId, name: 'private-file' } },
          ] } },
      ],
    }, versions: [
      { versionId: 'private-media', cellId: 'frame', origin: 'import', createdAt: at, mediaSource: { contentId, mediaKind: 'image', name: asset.name, availability: 'available' } },
      { versionId: 'private-take', cellId: 'line', origin: 'generation', createdAt: at, text: 'private-output', sourceRunId: 'private-run' },
    ], snapshots: [{ snapshotId: 'private-snapshot', bookId, rowId, acceptedRevisions: {}, compilerVersion: 'fixture', semanticHash: 'b'.repeat(64), snapshot: { prompt: 'private-invocation' }, contentIds: [contentId] }] }] })
}

function fixture(source?: string): ProjectCapture {
  let next = 0
  const first = createDirectorSceneContent('private-version', () => `item-${next++}`)
  const content = { ...first, title: 'Set', objects: [...first.objects, { ...createDirectorObject('image_plane', 'plane'), textureAssetId: asset.id }],
    cameras: [{ ...first.cameras[0]!, targetObjectId: 'plane' }], assetReferences: [asset] }
  const scene = { id: 'scene', revision: 2, content, ...dates }
  const snapshot = freezeDirectorRender(scene, { operationId: 'export', sceneId: scene.id, expectedRevision: 2, shotId: content.activeShotId,
    kind: 'image', spec: { resolution: '720p', aspect: '16:9', fps: 24 } })
  const directors = inspectDirectors([{ scene, preview: { sceneRevision: 1, frame: 0, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }, versions: [first, content].map((c, i) => ({ sceneId: scene.id, revision: i + 1, savedAt: at, content: c })),
    recoveries: [{ id: `recovery-${workbenchFingerprint([scene.id, 'private-client'])}`, sceneId: scene.id, clientId: 'private-client',
      revision: 1, baseRevision: 2, content: { ...first, title: 'private-recovery' }, ...dates }] }],
  [{ exportId: 'private-export', contentId, snapshot, sizeBytes: blob.sizeBytes, createdAt: at }])
  const base = createAnimationContent('Title', 'product', key => key)
  const animation = { ...base, source: source ?? base.source, assets: [{ id: asset.id, contentId, sha256, name: asset.name, mimeType: blob.mimeType }],
    layers: [...base.layers, { ...base.layers[0]!, kind: 'image' as const, assetId: asset.id, id: 'picture' }] }
  const animations = inspectAnimations({ documents: [{ id: 'animation', ...dates, revision: 2, content: animation }],
    versions: [{ ...base, title: 'private-version' }, animation].map((c, i) => ({ animationId: 'animation', content: c, revision: i + 1, createdAt: at })),
    renders: [{ id: 'private-render', animationId: 'animation', snapshot: animation, sourceRevision: 2, environment: 'fixture',
      sourceHash: createHash('sha256').update(animation.source).digest('hex'), format: 'png', completedFrames: 0, totalFrames: 1, state: 'cancelled', ...dates }],
    tombstones: [{ animationId: 'private-trash', purgedAt: at }] })
  const id = `edit-${'e'.repeat(64)}`
  return { directors, animations, boards: new Map(), entries: [], edits: { version: 2, originals: [], backups: [], projects: [
    { id, name: 'Edit', revision: 0, sequence: { id, revision: 0, tracks: [{ id: 'track', kind: 'video', clips: [] }] }, operations: [], undo: [], redo: [], ...dates },
  ] }, payload: { version: 1, project: { sourceId: 'project', brief: '', title: 'Project', creationMode: 'canvas' }, sessions: [
    { id: 'session', projectId: 'project', kind: 'session', revision: 1, ...dates, value: { role: 'primary', title: 'Session', workspaceId: 'workspace', draft: '', messages: [] } },
  ], storyboards: storyboard(), directors: [], animations: [], documents: [], tasks: [], links: [], workHistory: [],
  originals: [{ ...blob, name: asset.name, path: `blobs/${contentId}` }], library: { folders: [], entries: [{ id: 'entry', title: 'private-result', contentKind: 'image',
    revision: 1, createdAt: at, source: { kind: 'director_export', exportId: 'private-export' }, contentId, categories: [] }],
    placements: [{ id: 'placement', entryId: 'entry', folderId: null, revision: 1, origin: 'local' }] } } }
}

it('keeps all four unmounted works and their local identities but no original, history, recovery, output or source code', () => {
  const input = fixture(), before = structuredClone(input)
  const result = projectTemplatePlugins(input)
  expect(input).toEqual(before)
  expect(JSON.stringify(result)).not.toMatch(/private-|data:image|videoInputReceipt|function render|selectedVersionId|currentValueVersionId|assetId|textureAssetId|sha256|contentId|sourceRunId|2026-09/iu)
  expect(result.directors.scenes[0]?.scene).toMatchObject({ id: 'scene', revision: 1, content: { cameras: [{ targetObjectId: 'plane' }] } })
  expect(result.directors.scenes[0]?.scene.content.objects.at(-1)).toMatchObject({ id: 'plane', visible: false })
  expect(result.animations.documents[0]).toMatchObject({ id: 'animation', revision: 1, content: { source: REMOTION_TITLE } })
  expect(result.animations.documents[0]?.content.layers.at(-1)).toMatchObject({ id: 'picture', visible: false, kind: 'shape' })
  expect(result.edits.projects[0]?.id).toBe(input.edits!.projects[0]!.id)
  const book = result.storyboards.books[0]!
  expect(book).toMatchObject({ snapshots: [], versions: [], document: { book: { bookId, revision: 1 }, rows: [{ rowId }] } })
  expect(book.document.cells[0]?.value).toMatchObject({ slots: [{ slotId: 'shot', role: 'reference_image' }] })
  expect(book.document.cells[1]).toMatchObject({ value: { kind: 'empty' }, draft: { prompt: draft.prompt, references: [{ referenceId: 'internal' }] } })
  for (const part of ['导演台/1/对象/', '动画/1/图层/3', '行/1/列/1/槽位/1', '行/1/列/2/参考2/文档', '行/1/列/2/视频输入', '列/2/默认值/参考1', '分镜/1/模型/视频'])
    expect(result.missing.some(s => s.includes(part))).toBe(true)
  expect(result.missing.join(' ')).not.toMatch(/scene|plane|animation|picture|frame|shot|lines|book|row|private|editable|[0-9a-f]{32}/iu)
  expect(projectTemplatePlugins(input)).toEqual(result)
})

it('rejects custom animation code, missing originals, unresolved history and embedded local locators before export', () => {
  expect(() => projectTemplatePlugins(fixture('function render(){ /* foreign */ }'))).toThrow(/动画代码/)
  const f = fixture()
  expect(() => projectTemplatePlugins({ ...f, payload: { ...f.payload, originals: [] } })).toThrow()
  expect(() => projectTemplatePlugins({ ...f, animations: { ...f.animations!, versions: f.animations!.versions.slice(1) } })).toThrow()
  expect(() => projectTemplatePlugins({ ...f, edits: { ...f.edits!, projects: [{ ...f.edits!.projects[0]!, name: 'C:\\private\\media' }] } })).toThrow(/不安全/)
})

async function directory() {
  const tmp = resolve('../../tmp'); await mkdir(tmp, { recursive: true })
  return mkdtemp(join(tmp, 'e1-plugins-'))
}

it('projects an actual v2 timeline with placed media and captions without synthesizing a migration receipt or backup', async () => {
  const dir = await directory(), service = new EditProjectService(dir, new WorkflowRepository({ dataDirectory: dir }), undefined, undefined, { resolveForClip: async asset => asset })
  const p = await service.create({ name: 'Native', operationId: 'create' })
  const source = { assetId: contentId, nodeId: `edit-asset-${createHash('sha256').update(contentId).digest('hex')}`, contentHash: sha256, durationMs: 86400000 }
  const r = { editProjectId: p.id, expectedRevision: 0, operationId: 'private-import' }
  await service.mutateAssets(r, { ...r, type: 'importAssets' }, () => {}, async () => ({ add: [{ id: contentId, name: asset.name, kind: 'image', source }] }))
  await service.apply({ ...r, operationId: 'private-place', expectedRevision: 1, type: 'timeline', edit: { kind: 'place', assetId: contentId, trackId: p.sequence.tracks[0]!.id, startMs: 0, mode: 'move' } })
  await service.apply({ ...r, operationId: 'private-track', expectedRevision: 2, type: 'timeline', edit: { kind: 'track', trackKind: 'subtitle', trackId: 'cc' } })
  await service.apply({ ...r, operationId: 'private-cue', expectedRevision: 3, type: 'timeline', edit: { kind: 'cue', trackId: 'cc', cueId: 'cue', cue: { startMs: 0, endMs: 1500, text: 'Caption' } } })
  const input = await collectProjectFileEdits(dir, [])
  expect(input.backups).toHaveLength(1)
  const { edits, missing } = projectTemplatePlugins({ ...fixture(), edits: input })
  expect(validateProjectFileEdits(edits, new Map())).toEqual(edits)
  expect(edits.projects[0]).toMatchObject({ id: p.id, revision: 0, operations: [], undo: [], redo: [], assets: [] })
  expect(edits.projects[0]?.sequence.tracks.at(-1)).toEqual({ id: 'cc', kind: 'subtitle', clips: [] })
  expect(JSON.stringify(edits)).not.toMatch(/private-|assetId|contentHash|operationId/)
  expect(missing.some(s => s.includes('剪辑/1/video/1/片段/1/'))).toBe(true)
  expect(missing.join(' ')).not.toMatch(/edit-|private-|[0-9a-f]{32}|Caption/iu)
})

function mounted(): ProjectCapture {
  const capture = fixture(), edit = capture.edits!.projects[0]!, position = { x: 10, y: 20 }
  const tasks = ['one', 'two'].map((owner, i) => {
    const workflow = createPrimaryWorkflow(owner)
    const nodes: WorkflowNode[] = [
      { id: 'source', position, type: 'storyboard_source', data: { bookId, rowScope: { kind: 'selected', rowIds: [rowId] } } },
      { id: 'director', position, type: 'director_scene', data: { documentId: 'scene', label: 'Scene', sourceRevision: 2 } },
      { id: 'motion', position, type: 'animation_source', data: { documentId: 'animation', label: 'Animation', sourceRevision: 2 } },
    ]
    if (!i) {
      const canvas = { workflowId: workflow.id, workflowOwnerId: owner, nodeId: 'timeline', legacySequenceRevision: 4 }
      capture.edits!.projects[0] = { ...edit, canvas, revision: 4, sequence: { ...edit.sequence, revision: 4 } }
      nodes.push({ id: canvas.nodeId, position, type: 'edit_sequence', data: { name: 'Cut', editProjectId: edit.id,
        sequence: { ...edit.sequence, id: 'legacy', revision: 4 } } })
    }
    const bundle: PortableProjectBundle = { manifest: { format: 'hoodmagic-project', formatVersion: 1, packageId: owner, title: owner, createdAt: at,
      producerVersion: 'test', canvasSchema: PORTABLE_CANVAS_SCHEMA, documents: PORTABLE_PROJECT_DOCUMENTS, files: [], externalDependencies: [], runtimeBindingHints: [] },
    canvas: { schema: PORTABLE_CANVAS_SCHEMA, name: owner, viewport: workflow.viewport, nodes, edges: [], groups: [] },
    storyboards: capture.payload.storyboards, materials: [], inputs: [], results: [] }
    capture.boards.set(owner, { bundle, entries: [] })
    return { id: `task-${i}`, kind: 'canvas' as const, title: owner, workspaceItemId: owner, sortOrder: i, canvasPath: `canvases/canvas-${i}`, sourceWorkflowId: workflow.id }
  })
  return { ...capture, payload: { ...capture.payload, tasks } }
}

it('uses the template codec, verifies ZIP and creates two independent projects retaining shared board identities', async () => {
  const dir = await directory(), protectedDataDirectory = join(dir, 'data')
  async function stage(name: string, entries: Awaited<ReturnType<typeof templateEntries>>) {
    const destination = join(dir, name)
    await writeProjectContainer({ destination, format: 'zip', entries, protectedDataDirectory, createOnly: true, forceZip64: true })
    return stageProjectContainer(destination, join(dir, 'staging'))
  }
  const input = mounted()
  const entries = await templateEntries(input, 'Sample')
  for (const e of entries) {
    expect(e.source.kind).toBe('bytes')
    if (e.source.kind === 'bytes') expect(Buffer.from(e.source.bytes).toString()).not.toMatch(/private-|function render|selectedVersionId|currentValueVersionId|textureAssetId|sourceRunId/)
  }
  const template = await stage('sample.hoodtemplate', entries)
  try {
    const { capture, summary } = await verifyTemplate(template)
    expect(summary).toMatchObject({ boards: 2, documents: 4 })
    assertTemplatePlugins({ storyboards: capture.payload.storyboards, edits: capture.edits!, directors: capture.directors!, animations: capture.animations! })
    const { missing, ...again } = projectTemplatePlugins(capture)
    expect(again).toEqual({ directors: capture.directors, animations: capture.animations, edits: capture.edits, storyboards: capture.payload.storyboards })
    const ids = new Set<string>()
    for (const name of ['a', 'b']) {
      const file = await stage(`${name}.hoodcreative`, await freshTemplateProject(capture))
      try {
        const { payload, boards, directors, animations, edits } = await verifyProject(file)
        expect(payload.originals).toEqual([])
        const book = payload.storyboards.books[0]!, scene = directors.scenes[0]!.scene, animation = animations.documents[0]!, edit = edits.projects[0]!
        const key = book.document.book.bookId, row = book.document.rows[0]!.rowId
        for (const id of [key, row, scene.id, animation.id, edit.id]) {
          expect(ids.has(id)).toBe(false); ids.add(id)
        }
        expect(edit.canvas?.workflowOwnerId).toBeTruthy()
        for (const [owner, board] of boards) {
          expect(board.storyboards?.books).toEqual([book])
          expect(board.canvas.nodes.find(n => n.type === 'storyboard_source')?.data).toMatchObject({ bookId: key, rowScope: { rowIds: [row] } })
          expect(board.canvas.nodes.find(n => n.type === 'director_scene')?.data).toMatchObject({ documentId: scene.id, sourceRevision: 1 })
          expect(board.canvas.nodes.find(n => n.type === 'animation_source')?.data).toMatchObject({ documentId: animation.id, sourceRevision: 1 })
          if (owner === edit.canvas?.workflowOwnerId) expect(board.canvas.nodes.find(n => n.id === edit.canvas!.nodeId)?.data)
            .toMatchObject({ editProjectId: edit.id, sequence: { revision: 0 } })
        }
      } finally { await file.dispose() }
    }
    expect(ids.size).toBe(10)
  } finally { await template.dispose() }
}, 20000)

it('captures all four standalone originals from isolated native stores through the production archive', async () => {
  const f = await templateServiceTestFixture(path => new SqliteGenerationRepository(generationStoragePaths(dirname(path)).databasePath))
  try {
    const projects = new CreativeProjectService(f.store, f.data)
    const core = { getVideoToolDataDir: () => f.dataDirectory, getVideoToolDataStore: () => f.data, readVideoToolData: () => f.data.readStrict(),
      getGenerationStorageRuntime: () => ({ readModel: f.database }), getWorkbenchProjectRuntime: () => f.projects,
      getWorkbenchLibraryService: () => f.library, getVideoAnnotationService: () => ({}) }
    const archive = new CreativeProjectArchive({ projects, core: core as never, workflows: { getWorkflowRepository: () => f.repository } as never,
      animation: {} as never, chatText: {} as never, dialog: {} as never })
    const parent = await projects.createProject({ operationId: 'create', title: 'Fixture', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
    const task = await projects.createTask({ ...parent, operationId: 'board', kind: 'canvas', title: 'Board' }) as { workspaceItemId: string }
    await f.repository.getPrimaryWorkflow(task.workspaceItemId, createCanvasPrimaryWorkflow)
    let serial = 0
    await f.store.workbench({ type: 'createDirectorScene', input: { operationId: 'director-create', sceneId: 'scene',
      content: createDirectorSceneContent('Native set', () => `part-${++serial}`) } })
    await f.store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'animation-create', animationId: 'animation',
      content: createAnimationContent('Animated title', 'remotion-title', key => key) } } })
    const book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'book-create', title: 'Native book' } })
    const edit = await new EditProjectService(f.dataDirectory, f.repository).create({ operationId: 'edit-create', name: 'Native edit' })
    const input = await archive.templateCapture(parent.projectId)
    expect(input.boards.get(task.workspaceItemId)?.bundle.canvas.nodes).toHaveLength(0)
    const plugins = projectTemplatePlugins(input)
    expect(plugins.directors.scenes[0]?.scene.id).toBe('scene')
    expect(plugins.animations.documents[0]?.id).toBe('animation')
    expect(plugins.edits.projects[0]?.id).toBe(edit.id)
    expect(plugins.storyboards.books[0]?.document.book.bookId).toBe(book.book.bookId)
    const destination = join(f.exportDirectory, 'native.hoodtemplate')
    await writeProjectContainer({ destination, format: 'zip', entries: await templateEntries(input, 'Native'), protectedDataDirectory: f.dataDirectory })
    const staged = await stageProjectContainer(destination, join(f.dataDirectory, 'staging'))
    try {
      const { capture, summary } = await verifyTemplate(staged)
      expect(summary).toMatchObject({ boards: 1, documents: 4 })
      assertTemplatePlugins({ storyboards: capture.payload.storyboards, edits: capture.edits!, directors: capture.directors!, animations: capture.animations! })
    }
    finally { await staged.dispose() }
    expect(f.notCalled).not.toHaveBeenCalled()
  } finally { await f.close() }
}, 20000)

it('rejects non-canonical imported sidecars even with just a single version, and refuses unresolved board pointers', () => {
  const f = fixture()
  const { storyboards, animations, directors, edits } = projectTemplatePlugins(f)
  const projected = { animations, directors, edits, storyboards }
  assertTemplatePlugins(projected)
  const changed = { ...animations.documents[0]!.content, source: 'throw new Error("not executed")' }
  expect(() => assertTemplatePlugins({ ...projected, animations: { ...animations,
    documents: [{ ...animations.documents[0]!, content: changed }], versions: [{ ...animations.versions[0]!, content: changed }] } })).toThrow(/built-in Remotion title/)
  const hidden = { ...storyboards, bindingHints: [{ ownerId: bookId, field: 'videoModel', modelLabel: 'private' }] }
  expect(() => assertTemplatePlugins({ ...projected, storyboards: hidden })).toThrow(/未剥离/)
  const mountedInput = mounted(), { canvas } = mountedInput.boards.get('one')!.bundle
  const node = canvas.nodes.find(n => n.type === 'storyboard_source')!
  node.data.rowScope = { kind: 'selected', rowIds: ['missing'] }
  expect(() => projectTemplatePlugins(mountedInput)).toThrow(/分镜/)
  node.data.rowScope = { kind: 'all' }
  canvas.nodes.find(n => n.type === 'animation_source')!.data.sourceRevision = 3
  expect(() => projectTemplatePlugins(mountedInput)).toThrow(/版本/)
})

it('rejects a revived timeline shell instead of assigning authority and strips detached recovery associations', async () => {
  const input = mounted()
  const { canvas, ...edit } = input.edits!.projects[0]!
  input.edits!.projects[0] = { ...edit, formerCanvases: [canvas!, { ...canvas!, nodeId: 'private-deleted' }] }
  const timeline = input.boards.get('one')!.bundle.canvas.nodes.find(n => n.type === 'edit_sequence')!
  delete timeline.data.editProjectId
  await expect(templateEntries(input, 'Shell')).rejects.toThrow(/剪辑恢复快照/)
  const detached = fixture()
  detached.edits = input.edits!
  const projected = projectTemplatePlugins(detached).edits.projects[0]!
  expect(projected.id).toBe(edit.id)
  expect(projected.revision).toBe(0)
  expect(projected.canvas).toBeUndefined()
  expect(projected.formerCanvases).toBeUndefined()
})

it('admits only the fixed declarative title, never Canvas source even if it is the exact stock preset', () => {
  const plugins = projectTemplatePlugins(fixture()), { animations } = plugins
  const title = animations.documents[0]!.content
  const stock = createAnimationContent('Canvas', 'title', key => key)
  for (const content of [stock, { ...title, source: '' }, { ...title, source: `${REMOTION_TITLE} ` },
    { ...title, source: 'function render() {}' }, { ...title, layers: stock.layers },
    { ...title, values: { receiptId: 'unknown' } }, { ...title, javascript: 'foreign' }]) {
    const both = { ...animations, documents: [{ ...animations.documents[0]!, content }], versions: [{ ...animations.versions[0]!, content }] }
    expect(() => assertTemplatePlugins({ ...plugins, animations: both })).toThrow()
    expect(() => assertTemplatePlugins({ ...plugins, animations: { ...animations, versions: both.versions } })).toThrow()
  }
  expect(() => assertTemplatePlugins({ ...plugins, animations: { ...animations, tombstones: [{ animationId: 'trash', purgedAt: at }] } })).toThrow()
})

it('rejects hidden director state even with matching current and seed content', () => {
  const raw = fixture(), plugins = projectTemplatePlugins(raw), { directors } = plugins
  const entry = directors.scenes[0]!, scene = entry.scene, version = entry.versions[0]!
  const camera = scene.content.cameras[0]!
  const pending = { ...scene.content, pendingCameraPose: { cameraId: camera.id, pose: camera.keyframes[0]! } }
  const recovery = { ...raw.directors!.scenes[0]!.recoveries[0]!, baseRevision: 1 }
  for (const item of [
    { ...entry, scene: { ...scene, content: pending }, versions: [{ ...version, content: pending }] },
    { ...entry, scene: { ...scene, deletedAt: at } },
    { ...entry, scene: { ...scene, revision: 2 }, versions: [version, { ...version, revision: 2 }] },
    { ...entry, preview: raw.directors!.scenes[0]!.preview! }, { ...entry, recoveries: [recovery] },
  ]) expect(() => assertTemplatePlugins({ ...plugins, directors: { ...directors, scenes: [item] } })).toThrow()
  expect(() => assertTemplatePlugins({ ...plugins, directors: raw.directors! })).toThrow()
})

it('refuses even otherwise valid subtitle payloads, former edit aliases, receipts and old stacks', () => {
  const plugins = projectTemplatePlugins(mounted()), { edits } = plugins
  const p = edits.projects[0]!
  const subtitle = { kind: 'subtitle' as const, id: 'cc', clips: [], cues: [{ id: 'cue', text: 'private', startMs: 0, endMs: 100 }] }
  for (const patch of [{ sequence: { ...p.sequence, tracks: [subtitle] } }, { formerCanvases: [p.canvas!] },
    { canvas: { ...p.canvas!, legacySequenceRevision: 1 } }, { operations: [{ receipt: {} }] }, { undo: [{}] }, { redo: [{}] },
    { assets: [{}] }, { operationId: 'replay' }, { sequence: { ...p.sequence, tracks: [{ id: 'video', kind: 'video', clips: [{ id: 'clip' }] }] } }]) {
    const input = JSON.parse(JSON.stringify({ ...plugins, edits: { ...edits, projects: [{ ...p, ...patch }] } }))
    expect(() => assertTemplatePlugins(input)).toThrow()
  }
  expect(() => assertTemplatePlugins({ ...plugins, edits: { ...edits, backups: [p] } })).toThrow()
})

it('rejects untrusted media receipts, dormant bindings, generation recipes and unselected versions in storyboards', () => {
  const plugins = projectTemplatePlugins(fixture()), { storyboards } = plugins
  const item = storyboards.books[0]!, doc = item.document, cell = doc.cells[0]!
  for (const patch of [{ imageAdvancedOptions: { videoInputReceipt: 'dc7b5cec-f00f-4cc3-9058-b9aab9530f2b' } },
    { imageAdvancedOptions: { elements: [{ receiptId: 'dc7b5cec-f00f-4cc3-9058-b9aab9530f2b', alias: 'sample' }] } },
    { audioModeDrafts: { speech: { prompt: 'old', providerId: '', model: '' } } }, { audioParameterState: { schemaId: 'old', values: {} } },
    { parameters: { transcriptionModelConfigId: 'private' } }, { prompt: contentId }, { prompt: 'file:///private' }]) {
    const cells = [{ ...cell, draft: { ...cell.draft, ...patch } }, ...doc.cells.slice(1)]
    const books = [{ ...item, document: { ...doc, cells } }]
    expect(() => assertTemplatePlugins({ ...plugins, storyboards: { ...storyboards, books } })).toThrow()
  }
  const version = { versionId: 'old', cellId: cell.cellId, origin: 'manual' as const, createdAt: at, text: 'old', foreignHistory: true }
  const snapshot = { ...storyboard().books[0]!.snapshots[0]!, contentIds: [] }
  for (const books of [[{ ...item, versions: [version] }], [{ ...item, snapshots: [snapshot] }],
    [{ ...item, document: { ...doc, cells: doc.cells.slice(0, 1) } }]]) {
    expect(() => assertTemplatePlugins({ ...plugins, storyboards: { ...storyboards, books } })).toThrow()
  }
})

it('rejects a hash-consistent template ZIP containing source that passes the ordinary project reader', async () => {
  const dir = await directory(), entries = await templateEntries(mounted(), 'Sample')
  function rewrite(path: string, transform: (data: string) => unknown) {
    const i = entries.findIndex(e => e.path === path), source = entries[i]!.source
    if (source.kind !== 'bytes') throw new Error('Expected JSON fixture')
    const next = jsonEntry(path, transform(Buffer.from(source.bytes).toString('utf8')))
    entries[i] = next
    return next
  }
  const source = 'function render() { /* inert test string */ }'
  const sidecar = rewrite('project/plugins/animations.json', text => {
    const a = JSON.parse(text) as NonNullable<ProjectCapture['animations']>
    const content = { ...a.documents[0]!.content, source }
    return { ...a, documents: [{ ...a.documents[0]!, content }], versions: [{ ...a.versions[0]!, content }] }
  })
  const manifest = rewrite('project/manifest.json', text => {
    const m = JSON.parse(text) as ProjectFileManifest
    return { ...m, files: m.files.map(f => f.path === 'plugins/animations.json' ? { ...f, sizeBytes: sidecar.sizeBytes, sha256: sidecar.sha256 } : f) }
  })
  rewrite('manifest.json', text => ({ ...JSON.parse(text), project: manifest.sha256 }))
  const destination = join(dir, 'untrusted.hoodtemplate')
  await writeProjectContainer({ destination, format: 'zip', entries, protectedDataDirectory: join(dir, 'data') })
  const staged = await stageProjectContainer(destination, join(dir, 'staging'))
  try {
    const project = await verifyProject(subContainer(staged, 'project'))
    expect(project.animations.documents[0]!.content.source).toBe(source)
    await expect(verifyTemplate(staged)).rejects.toMatchObject({ code: 'animation_template_invalid' })
  } finally { await staged.dispose() }
})
