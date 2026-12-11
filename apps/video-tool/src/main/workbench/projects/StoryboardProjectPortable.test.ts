import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import {
  createPrimaryWorkflow,
  createStoryboardRowEdge,
  type WorkflowStoryboardSourceNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { CanvasProjectCollector } from './CanvasProjectCollector'
import { writeProjectContainer } from './ProjectContainerWriter'
import { stageProjectContainer } from './ProjectContainerReader'
import {
  parsePortableCanvas,
  validateStagedPortableProject,
  validatePortableBundleRelationships,
} from './PortableProjectValidation'
import { allocateProjectIdentities, remapPortableProject } from './PortableProjectIdentityMap'
import { assemblePortableProject } from './PortableProjectAssembly'
import sharp from 'sharp'
const close: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const f of close.splice(0).reverse()) await f()
})
it.each([
  { format: 'folder', disconnected: false, purged: false },
  { format: 'zip', disconnected: false, purged: false },
  { format: 'folder', disconnected: true, purged: false },
  { format: 'zip', disconnected: true, purged: false },
  { format: 'folder', disconnected: true, purged: true },
  { format: 'zip', disconnected: true, purged: true },
] as const)(
  'round-trips Canvas v2 $format with real SQLite and original, recovery-only=$disconnected, purged=$purged',
  async ({ format, disconnected, purged }) => {
    const base = resolve('../../tmp/storyboard-portability')
    await mkdir(base, { recursive: true })
    const root = await mkdtemp(join(base, 'case-')),
      profile = join(root, 'profile')
    await mkdir(profile)
    const store = new SqliteGenerationRepository(join(profile, 'generation.sqlite'))
    close.push(() => store.close())
    const managed = new ManagedContentStore(profile, store)
    const book = await store.workbench({
      type: 'createStoryboardBook',
      input: { commandId: 'create', title: 'Storyboard' },
    })
    const imageColumn = book.columns.find((c) => c.kind === 'image')!,
      imageCell = book.cells.find((c) => c.columnId === imageColumn.columnId)!
    const path = join(root, 'fixture.png')
    await writeFile(
      path,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    )
    const imported = await managed.importFile(path, { originalName: 'fixture.png', ownerOperationId: 'fixture' })
    const extraPath = join(root, 'extra-canvas.png')
    await sharp({create:{width:2,height:2,channels:3,background:'#188b66'}}).png().toFile(extraPath)
    const extra = await managed.importFile(extraPath,{originalName:'extra-canvas.png',ownerOperationId:'extra-fixture'})
    await store.workbench({
      type: 'attachStoryboardMedia',
      input: {
        commandId: 'attach',
        target: {
          bookId: imageCell.bookId,
          rowId: imageCell.rowId,
          columnId: imageCell.columnId,
          cellId: imageCell.cellId,
        },
        expectedValueRevision: 0,
        role: 'reference_image',
        version: {
          versionId: 'media-version',
          cellId: imageCell.cellId,
          origin: 'import',
          createdAt: book.book.createdAt,
          mediaSource: {
            contentId: imported.content.id,
            mediaKind: 'image',
            name: 'Original',
            availability: 'available',
          },
        },
      },
    })
    const workflow = createPrimaryWorkflow('canvas')
    const source: WorkflowStoryboardSourceNode = {
      id: 'source',
      type: 'storyboard_source',
      position: { x: 0, y: 0 },
      data: { bookId: book.book.bookId, rowScope: { kind: 'all' } },
    }
    const source2: WorkflowStoryboardSourceNode = {
      ...source,
      id: 'source2',
      position: { x: 0, y: 200 },
      data: { ...source.data, rowScope: { kind: 'selected', rowIds: [book.rows[0]!.rowId] } },
    }
    const video: WorkflowVideoGenerationNode = {
      id: 'video',
      type: 'video_generation',
      position: { x: 400, y: 0 },
      data: {
        label: 'Video',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
        generationMode: 'reference',
        storyboardInput: {
          bindingPolicyVersion: 1,
          source: { bookId: book.book.bookId, rowId: book.rows[0]!.rowId },
          overrides: { configuration: { modelConfigId: 'local-only' } },
        },
      },
    }
    workflow.nodes = disconnected ? [video] : [source, source2, video]
    workflow.edges = disconnected ? [] : [createStoryboardRowEdge(source, book.rows[0]!.rowId, video.id, 'shot-edge')]
    const frozenExtras = [{role:'reference_image',original:{contentId:extra.content.id,sha256:extra.content.sha256,mediaKind:'image',mimeType:extra.content.mimeType,sizeBytes:extra.content.sizeBytes}}]
    const currentBook = await store.workbench({type:'getStoryboardBook',input:{bookId:book.book.bookId}})
    await store.workbench({type:'putStoryboardShotSnapshot',input:{snapshotId:'canvas-extras',bookId:book.book.bookId,rowId:book.rows[0]!.rowId,acceptedRevisions:{structure:currentBook.book.structureRevision,defaults:currentBook.book.defaultsRevision},compilerVersion:'extras-test/1',semanticHash:'d'.repeat(64),contentIds:[extra.content.id],snapshot:{canvasOwner:{workflowId:workflow.id,nodeId:video.id},canvasReferences:frozenExtras}}})
    if(purged) {
      const current=await store.workbench({type:'getStoryboardBook',input:{bookId:book.book.bookId}})
      const snapshotId='retained-before-purge'
      await store.workbench({type:'putStoryboardShotSnapshot',input:{snapshotId,bookId:book.book.bookId,rowId:book.rows[0]!.rowId,acceptedRevisions:{structure:current.book.structureRevision,defaults:current.book.defaultsRevision},compilerVersion:'portable-owner-fixture/1',semanticHash:'a'.repeat(64),snapshot:{canvasOwner:{workflowId:workflow.id,nodeId:video.id},prompt:'保留已完成生成配方',canvasReferences:frozenExtras},contentIds:[imported.content.id,extra.content.id]}})
      video.data.storyboardInput={...video.data.storyboardInput!,retainedSnapshotId:snapshotId}
      const trashed=await store.workbench({type:'trashStoryboardBook',input:{commandId:'trash',bookId:book.book.bookId,expectedRevision:current.book.revision,restore:false}})
      await store.workbench({type:'purgeStoryboardBook',input:{commandId:'purge',bookId:book.book.bookId,expectedRevision:trashed.revision}})
      await expect(store.workbench({type:'getStoryboardBook',input:{bookId:book.book.bookId,includeDeleted:true}})).rejects.toMatchObject({code:'storyboard_purged'})
    }
    const data = createDefaultVideoToolData()
    data.workspaceItems = [
      {
        id: workflow.projectId,
        title: 'Canvas',
        kind: 'canvas',
        workflowOwnerId: workflow.projectId,
        createdAt: workflow.createdAt,
        updatedAt: workflow.updatedAt,
        sortOrder: 0,
      },
    ]
    const collector = new CanvasProjectCollector({
      dataDirectory: profile,
      store,
      managed,
      readData: async () => data,
      getWorkflow: async () => workflow,
      getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }),
      resolveArtifact: vi.fn(),
      resolveImageArtifact: vi.fn(),
      resolveVideoTask: vi.fn(),
      captureInput: vi.fn(),
    })
    const collected = await collector.collect({
      workspaceItemId: workflow.projectId,
      expectedRevision: workflow.revision,
      operationId: 'export',
    })
    expect(collected.bundle.manifest.formatVersion).toBe(2)
    expect(collected.bundle.canvas.schema).toBe('hoodmagic-canvas-intent/2')
    expect(collected.bundle.storyboards?.books).toHaveLength(1)
    expect(Boolean(collected.bundle.storyboards?.books[0]?.retainedOnly)).toBe(purged)
    expect(collected.bundle.storyboards?.contents.some(item=>item.kind==='managed'&&item.contentId===extra.content.id)).toBe(true)
    expect(collected.bundle.storyboards?.books[0]?.snapshots.some(item=>JSON.stringify(item.snapshot).includes('canvasReferences'))).toBe(true)
    expect(collected.bundle.storyboards?.contents[0]).toMatchObject({ kind: 'managed', contentId: imported.content.id })
    expect(JSON.stringify(collected.bundle)).not.toContain('local-only')
    expect(() => parsePortableCanvas({ ...collected.bundle.canvas, schema: 'hoodmagic-canvas-intent/1' })).toThrow()
    const destination = join(root, format === 'zip' ? 'roundtrip.hoodproject' : 'folder')
    await writeProjectContainer({ destination, format, entries: collected.entries, protectedDataDirectory: profile })
    const staged = await stageProjectContainer(destination, join(profile, 'inspect'))
    close.push(() => staged.dispose())
    const checked = await validateStagedPortableProject(staged),
      ids = allocateProjectIdentities(checked),
      mapped = remapPortableProject(checked, ids)
    expect(
      mapped.canvas.nodes
        .filter((n) => n.type === 'storyboard_source')
        .map((n) => (n.type === 'storyboard_source' ? n.data.bookId : '')),
    ).toEqual(disconnected ? [] : [ids.storyboards!.books[book.book.bookId], ids.storyboards!.books[book.book.bookId]])
    const mappedVideo = mapped.canvas.nodes.find((node) => node.type === 'video_generation')!
    expect(mapped.storyboards!.books[0]!.snapshots.some(item=>(item.snapshot.canvasReferences as unknown[]|undefined)?.length===1)).toBe(true)
    expect(mappedVideo).toMatchObject({ data: { generationMode: 'reference', storyboardInput: { bindingPolicyVersion: 1 } } })
    expect(mappedVideo.type === 'video_generation' && mappedVideo.data.storyboardInput?.source).toEqual({
      bookId: ids.storyboards!.books[book.book.bookId],
      rowId: ids.storyboards!.rows[book.rows[0]!.rowId],
    })
    if (disconnected) {
      expect(mapped.canvas.nodes).toHaveLength(1)
      expect(mapped.canvas.edges).toEqual([])
      expect(mapped.canvas.archivedEdges ?? []).toEqual([])
      expect(
        mappedVideo.type === 'video_generation' && mappedVideo.data.storyboardInput?.retainedSnapshotId,
      ).toBe(purged?ids.storyboards!.snapshots['retained-before-purge']:undefined)
    } else
      expect(mapped.canvas.edges[0]).toMatchObject({
        sourceHandle: 'shot:' + ids.storyboards!.rows[book.rows[0]!.rowId],
        binding: {
          mode: 'storyboard_row',
          bookId: ids.storyboards!.books[book.book.bookId],
          rowId: ids.storyboards!.rows[book.rows[0]!.rowId],
        },
      })
    const publication = await store.workbench({
      type: 'importStoryboardPortable',
      input: { operationId: 'publish-copy', document: mapped.storyboards! },
    })
    expect(publication.bookIds).toEqual([ids.storyboards!.books[book.book.bookId]])
    if(purged) {
      const bookId=publication.bookIds[0]!
      await expect(store.workbench({type:'getStoryboardBook',input:{bookId,includeDeleted:true}})).rejects.toMatchObject({code:'storyboard_purged'})
      const state=await store.workbench({type:'getStoryboardBookCaptureState',input:{bookId}})
      await expect(store.workbench({type:'trashStoryboardBook',input:{commandId:'restore-purged',bookId,expectedRevision:state.revision,restore:true}})).rejects.toMatchObject({code:'storyboard_purged'})
      expect((await store.workbench({type:'listStoryboardBooks',input:{trash:true}})).items.some(book=>book.bookId===bookId)).toBe(false)
    }
    const recaptured = await store.workbench({
      type: 'captureStoryboardPortable',
      input: { bookIds: publication.bookIds, includeHistory: true,...(purged?{snapshotIds:[ids.storyboards!.snapshots['retained-before-purge']!]}:{}) },
    })
    const second = assemblePortableProject({ ...mapped, storyboards: recaptured }, [
      await managed.resolve(imported.content.id),
      await managed.resolve(extra.content.id),
    ])
    validatePortableBundleRelationships(second.bundle)
    expect(second.bundle.storyboards?.contents).toEqual(checked.storyboards!.contents)
    const broken = { ...checked, storyboards: { ...checked.storyboards!, books: [] } }
    expect(() => validatePortableBundleRelationships(broken)).toThrow()
    for (const badHint of [
      { bookId: 'undeclared-book', rowId: book.rows[0]!.rowId },
      { bookId: book.book.bookId, rowId: 'undeclared-row' },
    ]) {
      const invalid = {
        ...checked,
        canvas: {
          ...checked.canvas,
          nodes: checked.canvas.nodes.map((node) =>
            node.type === 'video_generation'
              ? { ...node, data: { ...node.data, storyboardInput: { ...node.data.storyboardInput!, source: badHint } } }
              : node,
          ),
        },
      }
      expect(() => validatePortableBundleRelationships(invalid)).toThrow('recovery hint')
    }
    expect(second.bundle.canvas.edges).toHaveLength(disconnected ? 0 : 1)
    expect(second.bundle.canvas.nodes.find((node) => node.type === 'video_generation')).toMatchObject({
      data: {
        generationMode: 'reference',
        storyboardInput: {
          bindingPolicyVersion: 1,
          source: {
            bookId: ids.storyboards!.books[book.book.bookId],
            rowId: ids.storyboards!.rows[book.rows[0]!.rowId],
          },
        },
      },
    })
  },
  30000,
)
