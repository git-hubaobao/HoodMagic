import { createHash } from 'node:crypto'
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvasGenerationOwnerResolver } from '../canvas/CanvasGenerationOwnerResolver'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioAssociatedVideoStore } from './AudioAssociatedVideoStore'
import { AudioAssociatedVideoOutputService, type AudioAssociatedVideoOutputDependencies } from './AudioAssociatedVideoOutputService'
import { projectAudioAssociatedVideos } from './AudioAssociatedVideoProjection'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })
const box = (type: string, bytes: Buffer) => { const head = Buffer.alloc(8); head.writeUInt32BE(bytes.length + 8); head.write(type, 4, 'ascii'); return Buffer.concat([head, bytes]) }
function videoBytes(): Buffer {
  const tkhd = Buffer.alloc(84); tkhd.writeUInt32BE(320 * 65536, 76); tkhd.writeUInt32BE(240 * 65536, 80)
  const hdlr = Buffer.alloc(24); hdlr.write('vide', 8)
  const mdhd = Buffer.alloc(24); mdhd.writeUInt32BE(1000, 12); mdhd.writeUInt32BE(2000, 16)
  const stts = Buffer.alloc(16); stts.writeUInt32BE(1, 4); stts.writeUInt32BE(50, 8); stts.writeUInt32BE(40, 12)
  const stsd = Buffer.concat([Buffer.alloc(8), box('avc1', Buffer.alloc(78))])
  const stbl = box('stbl', Buffer.concat([box('stsd', stsd), box('stts', stts)]))
  const mdia = box('mdia', Buffer.concat([box('hdlr', hdlr), box('mdhd', mdhd), box('minf', stbl)]))
  return Buffer.concat([box('ftyp', Buffer.from('isom0000isom')), box('moov', box('trak', Buffer.concat([box('tkhd', tkhd), mdia]))), box('mdat', Buffer.from([0, 1, 2, 3]))])
}
async function fixture(kind: 'canvas' | 'chat' = 'canvas') {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-associated-output-')); directories.push(directory)
  const dataDirectory = join(directory, 'data'), rootDirectory = join(dataDirectory, 'associated-videos')
  await mkdir(rootDirectory, { recursive: true })
  const id = 'audio-video-' + 'a'.repeat(48), bytes = videoBytes(), sha256 = createHash('sha256').update(bytes).digest('hex')
  const filePath = join(rootDirectory, id + '.mp4'); await writeFile(filePath, bytes)
  const run = { id: 'run-one', workflowId: 'workflow-one', nodeId: 'node-one', mediaKind: 'audio', status: 'succeeded', artifactIds: ['audio-one'],
    owner: kind === 'canvas' ? { kind, workspaceItemId: 'workspace-one', workflowId: 'workflow-one', nodeId: 'node-one' } : { kind, workspaceItemId: 'chat-one', messageId: 'node-one' },
  } as unknown as GenerationRun
  const parent = { id: 'audio-one', runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'audio', role: 'audio', isPrimary: true, outputIndex: 0,
    availability: 'available', locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-one' }, contentIdentity: 'sha256:' + 'b'.repeat(64), metadata: {}, createdAt: '2026-10-16T00:00:00Z',
    associatedArtifacts: [{ version: 1, id, parentArtifactId: 'audio-one', runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'video', role: 'soundtrack_video',
      availability: 'available', locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/' + id }, contentIdentity: 'sha256:' + sha256,
      metadata: { mimeType: 'video/mp4', sha256, sizeBytes: bytes.length, durationMs: 2000, secretPath: 'C:/private/original.mp4' }, createdAt: '2026-10-16T00:00:00Z' }],
  } as GenerationArtifact
  const operations = new Map<string, any>(), sources: any[] = []
  const store = { workbench: vi.fn(async ({ type, input }: any): Promise<any> => {
    if (type === 'getOperation') return operations.get(input.id)
    if (type === 'beginOperation') { const operation = { ...input, revision: 1, createdAt: '2026-10-16T00:00:00Z', updatedAt: '2026-10-16T00:00:00Z' }; operations.set(input.id, operation); return operation }
    if (type === 'updateOperation') { const operation = { ...operations.get(input.id), ...input, revision: input.expectedRevision + 1 }; operations.set(input.id, operation); return operation }
    if (type === 'syncSources') { sources.push(...input.sources); return [{ entry: { id: 'library-video-one' } }] }
    if (type === 'list') return { items: [] }
    if (type === 'retainContentRoot' || type === 'replaceRoots') return undefined
    throw new Error('Unexpected operation: ' + type)
  }) }
  const library = { initialize: vi.fn(async () => {}), notifyContentPublished: vi.fn(), managed: { importFile: vi.fn(async () => ({ content: {
    id: sha256 + '.mp4', contentKind: 'video', mimeType: 'video/mp4', sha256, sizeBytes: bytes.length,
  } })) } }
  const chat = { output: vi.fn(async () => ({ artifact: parent, run })) }
  const getWorkflow = vi.fn(async () => ({ id: run.workflowId, projectId: 'project-one', nodes: [{ id: run.nodeId, type: 'audio_generation' }] }))
  const workspaceItems = [{ id: 'workspace-one', kind: 'canvas', workflowOwnerId: 'project-one' }]
  const resolveCanvasOwner = vi.fn(createCanvasGenerationOwnerResolver(async () => workspaceItems))
  const showSaveDialog = vi.fn(async (): Promise<{ canceled: boolean; filePath?: string }> => ({ canceled: true }))
  const showItemInFolder = vi.fn()
  const dependencies = { dataDirectory, host: { queries: { requireRun: vi.fn(async () => run), getArtifacts: vi.fn(async () => [parent]) } },
    associatedVideos: new AudioAssociatedVideoStore(rootDirectory), chat: () => chat, getWorkflow, resolveCanvasOwner, library: () => library, store,
    dialog: { showSaveDialog }, showItemInFolder,
  } as unknown as AudioAssociatedVideoOutputDependencies
  const service = new AudioAssociatedVideoOutputService(dependencies)
  const target = { workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, parentArtifactId: parent.id, associatedArtifactId: id }
  return { workspaceItems, resolveCanvasOwner, directory, filePath, bytes, parent, run, operations, sources, library, chat, getWorkflow, showSaveDialog, showItemInFolder, dependencies, service, target }
}

describe('audio-associated video result boundary', () => {
  it('resolves the real workspace identity when it differs from project identity', async () => {
    const f = await fixture()
    await f.service.reveal(f.target)
    expect(f.resolveCanvasOwner).toHaveBeenCalledWith(await f.getWorkflow(), 'node-one')
    expect(f.run.owner).toMatchObject({ workspaceItemId: 'workspace-one' })
    expect((await f.getWorkflow()).projectId).toBe('project-one')
  })
  it.each(['deleted', 'wrong-kind', 'rebound', 'ambiguous-project', 'duplicate-id', 'crossed-owner'] as const)(
    'rejects a %s workspace mapping before any output effect', async (mode) => {
      const f = await fixture()
      if (mode === 'deleted') f.workspaceItems.splice(0)
      if (mode === 'wrong-kind') f.workspaceItems[0]!.kind = 'chat'
      if (mode === 'rebound') f.workspaceItems[0]!.workflowOwnerId = 'other-project'
      if (mode === 'ambiguous-project') f.workspaceItems.push({ id: 'other-workspace', kind: 'canvas', workflowOwnerId: 'project-one' })
      if (mode === 'duplicate-id') f.workspaceItems.push({ id: 'workspace-one', kind: 'chat', workflowOwnerId: 'other-project' })
      if (mode === 'crossed-owner') (f.run as any).owner.workspaceItemId = 'other-workspace'
      await expect(f.service.export(f.target)).rejects.toMatchObject({ code: 'associated_audio_video_unavailable' })
      await expect(f.service.reveal(f.target)).rejects.toThrow()
      await expect(f.service.saveToLibrary({ ...f.target, operationId: 'invalid-owner', title: 'Video' })).rejects.toThrow()
      expect(f.showSaveDialog).not.toHaveBeenCalled()
      expect(f.showItemInFolder).not.toHaveBeenCalled()
      expect(f.library.managed.importFile).not.toHaveBeenCalled()
      expect(await readFile(f.filePath)).toEqual(f.bytes)
    },
  )
  it.each(['missing', 'malformed', 'crossed-workflow', 'crossed-node', 'storyboard'] as const)(
    'does not infer a Canvas owner for %s persisted ownership', async (mode) => {
      const f = await fixture()
      if (mode === 'missing') delete (f.run as any).owner
      if (mode === 'malformed') (f.run as any).owner = { kind: 'canvas' }
      if (mode === 'crossed-workflow') (f.run as any).owner.workflowId = 'other-workflow'
      if (mode === 'crossed-node') (f.run as any).owner.nodeId = 'other-node'
      if (mode === 'storyboard') (f.run as any).owner = { kind: 'storyboard', bookId: 'book', rowId: 'row', columnId: 'column', cellId: f.run.nodeId }
      await expect(f.service.export(f.target)).rejects.toMatchObject({ code: 'associated_audio_video_unavailable' })
      expect(f.resolveCanvasOwner).not.toHaveBeenCalled()
      expect(f.getWorkflow).not.toHaveBeenCalled()
      expect(f.showSaveDialog).not.toHaveBeenCalled()
      expect(await readFile(f.filePath)).toEqual(f.bytes)
    },
  )
  it.each(['deleted-workspace', 'rebound-workspace', 'deleted-node'] as const)(
    'rechecks %s after the export picker', async (mode) => {
      const f = await fixture(), destination = join(f.directory, 'stale-owner.mp4')
      f.showSaveDialog.mockImplementationOnce(async () => {
        if (mode === 'deleted-workspace') f.workspaceItems.splice(0)
        if (mode === 'rebound-workspace') f.workspaceItems[0]!.workflowOwnerId = 'other-project'
        if (mode === 'deleted-node') f.getWorkflow.mockResolvedValue({ id: f.run.workflowId, projectId: 'project-one', nodes: [] })
        return { canceled: false, filePath: destination }
      })
      await expect(f.service.export(f.target)).rejects.toMatchObject({ code: 'associated_audio_video_unavailable' })
      await expect(access(destination)).rejects.toThrow()
      expect(await readFile(f.filePath)).toEqual(f.bytes)
    },
  )
  it('rechecks the workspace owner after library materialization and does not publish a detached result', async () => {
    const f = await fixture(), original = f.library.managed.importFile.getMockImplementation()!
    f.library.managed.importFile.mockImplementationOnce(async () => {
      const copied = await original()
      f.workspaceItems.splice(0)
      return copied
    })
    await expect(f.service.saveToLibrary({ ...f.target, operationId: 'stale-owner', title: 'Video' })).rejects.toMatchObject({ code: 'associated_audio_video_unavailable' })
    expect(f.sources).toHaveLength(0)
    expect(f.library.notifyContentPublished).not.toHaveBeenCalled()
  })
  it('rejects duplicate associated IDs and a changed audio node type', async () => {
    const f = await fixture()
    ;(f.parent.associatedArtifacts as any[]).push(f.parent.associatedArtifacts![0])
    await expect(f.service.reveal(f.target)).rejects.toThrow()
    ;(f.parent.associatedArtifacts as any[]).pop()
    f.getWorkflow.mockResolvedValue({ id: f.run.workflowId, projectId: 'project-one', nodes: [{ id: f.run.nodeId, type: 'image_generation' }] })
    await expect(f.service.reveal(f.target)).rejects.toThrow()
    expect(f.showItemInFolder).not.toHaveBeenCalled()
  })

  it('reveals only a verified Canvas companion and leaves the primary audio untouched', async () => {
    const f = await fixture(); await f.service.reveal(f.target)
    expect(f.showItemInFolder).toHaveBeenCalledWith(f.filePath)
    expect(f.parent.mediaKind).toBe('audio'); expect(f.parent.isPrimary).toBe(true)
    expect(f.chat.output).not.toHaveBeenCalled()
  })
  it('uses the real Chat owner boundary, never a fabricated Canvas', async () => {
    const f = await fixture('chat'); await f.service.reveal(f.target)
    expect(f.chat.output).toHaveBeenCalledWith({ workspaceItemId: 'chat-one', messageId: 'node-one', runId: 'run-one', artifactId: 'audio-one' })
    expect(f.getWorkflow).not.toHaveBeenCalled()
    f.chat.output.mockRejectedValueOnce(new Error('deleted message'))
    await expect(f.service.reveal(f.target)).rejects.toThrow('deleted message')
  })
  it.each(['workflowId', 'nodeId', 'runId', 'parentArtifactId'] as const)('rejects a crossed %s before opening a picker', async (key) => {
    const f = await fixture()
    await expect(f.service.export({ ...f.target, [key]: 'another-owner' })).rejects.toThrow()
    expect(f.showSaveDialog).not.toHaveBeenCalled()
  })
  it('rejects a companion linked to another parent and injected renderer paths', async () => {
    const f = await fixture()
    ;(f.parent.associatedArtifacts![0] as any).parentArtifactId = 'another-audio'
    await expect(f.service.reveal(f.target)).rejects.toThrow()
    await expect(f.service.reveal({ ...f.target, filePath: f.filePath } as any)).rejects.toThrow()
    expect(f.showItemInFolder).not.toHaveBeenCalled()
  })
  it('rejects modified bytes even when their MP4 container remains valid', async () => {
    const f = await fixture(); const bytes = Buffer.from(f.bytes); bytes[bytes.length - 1] = 7; await writeFile(f.filePath, bytes)
    await expect(f.service.reveal(f.target)).rejects.toMatchObject({ code: 'associated_audio_video_integrity_failed' })
    expect(f.showItemInFolder).not.toHaveBeenCalled()
  })
  it('exports the exact verified bytes and revalidates after the picker', async () => {
    const f = await fixture(), destination = join(f.directory, 'export.mp4')
    f.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: destination })
    await expect(f.service.export(f.target)).resolves.toEqual({ cancelled: false })
    expect(await readFile(destination)).toEqual(f.bytes)
    f.showSaveDialog.mockImplementationOnce(async () => { (f.parent as any).availability = 'missing'; return { canceled: false, filePath: join(f.directory, 'stale.mp4') } })
    await expect(f.service.export(f.target)).rejects.toThrow()
  })
  it('saves separately as video and returns the same persisted receipt after restart', async () => {
    const f = await fixture(), request = { ...f.target, operationId: 'save-one', title: 'Soundtrack video', folderId: null }
    await expect(f.service.saveToLibrary(request)).resolves.toEqual({ entryId: 'library-video-one' })
    await expect(new AudioAssociatedVideoOutputService(f.dependencies).saveToLibrary(request)).resolves.toEqual({ entryId: 'library-video-one' })
    expect(f.library.managed.importFile).toHaveBeenCalledTimes(1)
    expect(f.sources).toHaveLength(1)
    expect(f.sources[0]).toMatchObject({ contentKind: 'video', aliases: [{ kind: 'generation_artifact', artifactId: f.target.associatedArtifactId }], placements: [{ scope: { kind: 'local' }, folderId: null }] })
    await expect(f.service.saveToLibrary({ ...request, title: 'Changed intent' })).rejects.toMatchObject({ code: 'operation_conflict' })
  })
  it('resolves an imported managed companion without converting it into a primary video', async () => {
    const f = await fixture(), companion = f.parent.associatedArtifacts![0]!
    const contentId = companion.metadata.sha256 + '.mp4'
    ;(companion as any).locator = { kind: 'controlled_local', url: 'hoodmagic-media://workbench/' + contentId }
    ;(companion.metadata as any).contentId = contentId
    const managedResolve = vi.fn(async () => ({ filePath: f.filePath, content: { id: contentId, contentKind: 'video', mimeType: 'video/mp4', sha256: companion.metadata.sha256, sizeBytes: f.bytes.length } }))
    ;(f.library.managed as any).resolve = managedResolve
    await f.service.reveal(f.target)
    expect(managedResolve).toHaveBeenCalledWith(contentId)
    const projected = projectAudioAssociatedVideos(f.parent)
    expect(projected.mediaKind).toBe('audio')
    expect(projected.associatedArtifacts![0]!.metadata.contentId).toBe(contentId)
    expect(projected.associatedArtifacts![0]!.locator).toEqual(companion.locator)
    ;(companion.metadata as any).contentId = 'b'.repeat(64) + '.mp4'
    expect(projectAudioAssociatedVideos(f.parent).associatedArtifacts).toEqual([])
    await expect(f.service.reveal(f.target)).rejects.toThrow()
  })
  it('rejects imported companion managed bytes that differ from the recorded identity', async () => {
    const f = await fixture(), companion = f.parent.associatedArtifacts![0]!
    const contentId = companion.metadata.sha256 + '.mp4'
    ;(companion as any).locator = { kind: 'controlled_local', url: 'hoodmagic-media://workbench/' + contentId }
    ;(companion.metadata as any).contentId = contentId
    ;(f.library.managed as any).resolve = vi.fn(async () => ({ filePath: f.filePath, content: { id: contentId, contentKind: 'video', mimeType: 'video/mp4', sha256: 'b'.repeat(64), sizeBytes: f.bytes.length } }))
    await expect(f.service.reveal(f.target)).rejects.toThrow()
    expect(f.showItemInFolder).not.toHaveBeenCalled()
  })
  it('projects only safe matching companion locators and metadata', async () => {
    const f = await fixture()
    const result = projectAudioAssociatedVideos(f.parent)
    expect(result.mediaKind).toBe('audio')
    expect(result.associatedArtifacts![0]!.locator).toEqual({ kind: 'controlled_local', url: 'hoodmagic-media://artifact/' + f.target.associatedArtifactId })
    expect(JSON.stringify(result.associatedArtifacts)).not.toContain('private')
    ;(f.parent.associatedArtifacts![0] as any).runId = 'unrelated-run'
    expect(projectAudioAssociatedVideos(f.parent).associatedArtifacts).toEqual([])
  })
})
