import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { CanvasProjectCollector } from './CanvasProjectCollector'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { join, resolve } from 'node:path'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, PORTABLE_PROJECT_FORMAT } from '../../../shared/workbench/portableProject'
import { parsePortableTransferredHistories, portableHistorySnapshot, portableResultsDocument, validatePortableTransferredHistories } from './PortableTransferredHistory'
import { allocateProjectIdentities, remapPortableProject } from './PortableProjectIdentityMap'
import { registerPortableTransferredHistory } from '../../features/generation/GenerationRuntimeHostPortableTransferredHistory'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'

const closes: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of closes.splice(0)) await close() })
const at = '2026-10-16T00:00:00.000Z'
function fixture(): PortableProjectBundle {
  const output = (id: string, mediaKind: 'audio' | 'video', dependencyId: string) => ({ id, index: 0, role: mediaKind === 'audio' ? 'primary' : 'soundtrack_video', mediaKind, name: id, content: { kind: 'missing' as const, dependencyId, label: id } })
  return {
    manifest: { format: PORTABLE_PROJECT_FORMAT, formatVersion: 1, packageId: 'associated-fixture', title: 'Audio with video',
      createdAt: at, producerVersion: 'test', canvasSchema: PORTABLE_CANVAS_SCHEMA, documents: PORTABLE_PROJECT_DOCUMENTS, files: [], runtimeBindingHints: [],
      externalDependencies: ['missing-audio', 'missing-video'].map(id => ({ id, kind: 'missing_original', label: id, reason: 'fixture', references: [{ nodeId: 'audio-node', slot: 'result' }] })) },
    canvas: { schema: PORTABLE_CANVAS_SCHEMA, name: 'Associated', viewport: { x: 0, y: 0, zoom: 1 }, edges: [], groups: [],
      nodes: [{ id: 'audio-node', type: 'audio_generation', position: { x: 0, y: 0 }, data: { label: 'Sound', prompt: 'Rain', providerId: '', model: '', voice: '', audioIntent: 'video_to_sound', responseFormat: 'mp3' } }] },
    results: [
      { id: 'audio-snapshot', workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas', sourceNodeId: 'audio-node', mediaKind: 'audio', name: 'Audio', outputs: [output('audio-output', 'audio', 'missing-audio')], selectedOutputId: 'audio-output', sourceSummary: { label: 'Generated' }, createdAt: at },
      { id: 'video-snapshot', workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas', sourceNodeId: 'audio-node', mediaKind: 'video', name: 'Companion', outputs: [output('video-output', 'video', 'missing-video')], selectedOutputId: 'video-output', sourceSummary: { label: 'Companion' }, createdAt: at },
    ],
    materials: [], inputs: [],
    transferredHistories: [{ nodeId: 'audio-node', versions: [{ snapshotId: 'audio-snapshot', submissionSequence: 0, originalPurpose: 'generation', inputSnapshot: { prompt: 'Rain' }, configurationSnapshot: {}, outputMetadata: {},
      associatedOutputs: [{ parentOutputId: 'audio-output', snapshotId: 'video-snapshot', outputId: 'video-output', role: 'soundtrack_video' }] }] }],
  }
}
describe('portable associated video closure', () => {
  it.each(['current', 'legacy'])('collects real audio and MP4 originals and retains native task/owner identities on %s re-export', async (identityKind) => {
    const root = resolve('../../tmp/associated-portability-tests'); await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, 'originals-'))
    const store = new SqliteGenerationRepository(join(dir, 'generation.sqlite')); closes.push(() => store.close())
    const managed = new ManagedContentStore(dir, store)
    const wav = Buffer.alloc(44 + 16000)
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28)
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40)
    const audioPath = join(dir, 'audio.wav'); await writeFile(audioPath, wav)
    const videoPath = join(dir, 'companion.mp4')
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const made = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=12', '-t', '0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath], { windowsHide: true })
    expect(made.status).toBe(0)
    const contents = await Promise.all([audioPath, videoPath].map(async path => {
      const { content } = await managed.importFile(path)
      return { kind: 'managed' as const, contentId: content.id, sha256: content.sha256, mimeType: content.mimeType, sizeBytes: content.sizeBytes }
    }))
    const initial = fixture()
    const bundle = { ...initial, manifest: { ...initial.manifest, externalDependencies: [] },
      results: initial.results.map((snapshot, index) => ({ ...snapshot, outputs: snapshot.outputs.map(output => ({ ...output, content: contents[index]! })) })) }
    let n = 0; const ids = allocateProjectIdentities(bundle, () => 'real-' + ++n)
    const rewritten = remapPortableProject(bundle, ids)
    const workflow = { ...createPrimaryWorkflow(identityKind === 'legacy' ? 'legacy-associated-owner' : ids.workspaceItemId), nodes: [...rewritten.canvas.nodes], edges: [], groups: [] }
    const results = rewritten.results.map(result => ({ ...result, workflowId: workflow.id }))
    const runs = await registerPortableTransferredHistory({ commandId: 'restore-real', workflow, workspaceItemId: ids.workspaceItemId, histories: rewritten.transferredHistories!, results },
      { store, clock: { now: () => at }, ids: { nextId: () => 'real-run-' + ++n }, assertAccepting: () => {}, getWorkflow: async () => workflow, notifyRunUpdated: () => {} })
    const artifacts = await store.transact(workflow.id, uow => uow.getArtifacts(runs[0]!.id))
    const data = createDefaultVideoToolData()
    data.workspaceItems = [{ id: ids.workspaceItemId, kind: 'canvas', workflowOwnerId: workflow.projectId, title: 'Associated', createdAt: at, updatedAt: at, sortOrder: 0 }]
    expect(runs[0]!.owner).toMatchObject({ kind: 'canvas', workspaceItemId: ids.workspaceItemId, workflowId: workflow.id })
    const source = async (id: unknown) => {
      if (typeof id !== 'string') return undefined
      const original = await managed.resolve(id)
      return { kind: 'file' as const, filePath: original.filePath, name: original.content.originalName, expectedHash: original.content.sha256 }
    }
    const collectionStore = new Proxy(store, { get(target, property) {
      if (property === 'workbench') return async (command: Parameters<typeof store.workbench>[0]) => {
        if (command.type === 'getImportedSnapshot' && 'snapshotId' in command.input) { const snapshotId = command.input.snapshotId; return results.find(snapshot => snapshot.id === snapshotId) }
        if (command.type === 'listImportedSnapshots') return { items: [] }
        return store.workbench(command)
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    } })
    const collector = new CanvasProjectCollector({ dataDirectory: dir, store: collectionStore, managed, readData: async () => data,
      getWorkflow: async () => workflow, getProjection: async () => ({ watermark: 0, runs, artifacts, selections: [] }),
      resolveArtifact: artifact => source(artifact.metadata.contentId),
      resolveAssociatedArtifact: (_parent, item) => source(item.metadata.contentId),
      resolveImageArtifact: async () => undefined, resolveVideoTask: async () => undefined, captureInput: async () => { throw new Error('No inputs expected') } })
    const exported = await collector.collect({ workspaceItemId: ids.workspaceItemId, expectedRevision: workflow.revision, operationId: 'export-real' })
    expect(exported.bundle.results.filter(item => item.mediaKind === 'audio')).toHaveLength(1)
    expect(exported.bundle.results.filter(item => item.mediaKind === 'video')).toHaveLength(1)
    expect(exported.entries.filter(entry => entry.path.startsWith('blobs/'))).toHaveLength(2)
    expect(exported.bundle.transferredHistories![0]!.versions[0]!.associatedOutputs).toHaveLength(1)
    expect(() => validatePortableTransferredHistories(exported.bundle)).not.toThrow()
    expect(portableResultsDocument(exported.bundle).version).toBe(3)
  })

  it('versions the separate companion relationship without weakening the primary audio media kind', () => {
    const bundle = fixture()
    expect(() => validatePortableTransferredHistories(bundle)).not.toThrow()
    expect(portableResultsDocument(bundle).version).toBe(3)
    expect(parsePortableTransferredHistories(bundle.transferredHistories)).toEqual(bundle.transferredHistories)
    expect(bundle.results[0]!.outputs.every(output => output.mediaKind === 'audio')).toBe(true)
  })
  it('rejects foreign parents, wrong media, duplicate companion links and foreign source nodes', () => {
    for (const mutate of [
      (b: any) => { b.transferredHistories[0].versions[0].associatedOutputs[0].parentOutputId = 'foreign' },
      (b: any) => { b.results[1].mediaKind = 'image' },
      (b: any) => { b.results[1].sourceNodeId = 'foreign' },
      (b: any) => { b.transferredHistories[0].versions[0].associatedOutputs.push(b.transferredHistories[0].versions[0].associatedOutputs[0]) },
    ]) {
      const bundle = structuredClone(fixture()); mutate(bundle)
      expect(() => validatePortableTransferredHistories(bundle)).toThrow()
    }
  })
  it('remaps both companion identities and parent links and restores non-executing nested history idempotently', async () => {
    const bundle = fixture()
    let n = 0
    const ids = allocateProjectIdentities(bundle, () => 'new-' + ++n)
    const rewritten = remapPortableProject(bundle, ids)
    const version = rewritten.transferredHistories![0]!.versions[0]!
    expect(version.associatedOutputs![0]).toMatchObject({ parentOutputId: ids.outputs['audio-output'], snapshotId: ids.snapshots['video-snapshot'], outputId: ids.outputs['video-output'] })
    const root = resolve('../../tmp/associated-portability-tests'); await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, 'case-'))
    const store = new SqliteGenerationRepository(join(dir, 'generation.sqlite')); closes.push(() => store.close())
    const workflow = { ...createPrimaryWorkflow(ids.workspaceItemId), id: ids.workflowId, nodes: [...rewritten.canvas.nodes], edges: [], groups: [] }
    const dependencies = { store, clock: { now: () => at }, ids: { nextId: () => 'run-artifact-' + ++n }, assertAccepting: () => {}, getWorkflow: async () => workflow, notifyRunUpdated: () => {} }
    const request = { commandId: 'restore-associated', workflow, histories: rewritten.transferredHistories!, results: rewritten.results }
    const runs = await registerPortableTransferredHistory(request, dependencies)
    expect(runs).toHaveLength(1); expect(runs[0]).toMatchObject({ mediaKind: 'audio', purpose: 'result_transfer', status: 'succeeded' })
    const artifacts = await store.transact(workflow.id, uow => uow.getArtifacts(runs[0]!.id))
    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]!.associatedArtifacts?.[0]).toMatchObject({ parentArtifactId: artifacts[0]!.id, mediaKind: 'video', role: 'soundtrack_video', availability: 'missing', runId: runs[0]!.id })
    expect(artifacts[0]!.mediaKind).toBe('audio')
    expect((await registerPortableTransferredHistory(request, dependencies))[0]!.id).toBe(runs[0]!.id)
  })
  it('removes account-owned detection and remote task authority while preserving timing intent', () => {
    expect(portableHistorySnapshot({ lipSync: { detectionId: 'private-detection', faceId: 'private-face', insertAtMs: 30 }, providerTaskId: 'remote', providerFileId: 'private-file', apiKey: 'secret' })).toEqual({ lipSync: { insertAtMs: 30 } })
  })
})
