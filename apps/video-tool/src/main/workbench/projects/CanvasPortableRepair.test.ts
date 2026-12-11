import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { portableProjectTestFixture } from '../../workbench/projects/PortableProjectTestFixture'
import { validatePortableReferenceClosure, portableAssetUrl } from '../../workbench/projects/PortableProjectIdentityMap'
import { createCanvasTemplateBlueprint } from '../../workbench/templates/CanvasTemplateBlueprint'
import { CanvasProjectCollector } from '../../workbench/projects/CanvasProjectCollector'
import { createWorkbenchProjectRuntime } from '../../workbench/projects/WorkbenchProjectRuntime'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { VideoArtifactMaterializer } from '../../features/generation/video/VideoArtifactMaterializer'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'

const close: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const f of close.splice(0).reverse()) await f() })
async function fixture() {
  const parent = resolve('../../tmp/canvas-portable-repair/profiles'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'case-'))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); close.push(() => db.close())
  const f = await portableProjectTestFixture(root, db)
  return { root, db, ...f }
}
function errorOf(run: () => unknown) { try { run(); return '' } catch (e) { return (e as Error).message } }
function removeOtherAReferences(bundle: any) {
  bundle.canvas.nodes = bundle.canvas.nodes.filter((n: any) => n.id !== 'old-result')
  bundle.canvas.edges = bundle.canvas.edges.filter((e: any) => e.id !== 'edge-old')
  bundle.canvas.nodes.find((n: any) => n.id === 'node-video').data.prompt = 'Animate.'
}

describe('Portable Canvas repair correct behavior regressions', () => {
  it('keeps the Canvas material name separate from the library name', async () => {
    const f = await fixture(), workflow = createPrimaryWorkflow('named-project')
    const original = f.originals.find(item => item.content.contentKind === 'image')!
    workflow.nodes = [{ id: 'named-image', type: 'image_asset', position: { x: 42, y: 88 }, data: { assetId: 'named-asset', name: '画板自定义名称', assetUrl: 'hoodmagic-media://artifact/named-asset', status: 'Active', namespace: 'public' } }]
    workflow.edges = []
    const data = createDefaultVideoToolData()
    data.workspaceItems = [{ id: workflow.projectId, title: 'Named', kind: 'canvas', workflowOwnerId: workflow.projectId, createdAt: workflow.createdAt, updatedAt: workflow.updatedAt, sortOrder: 0 }]
    data.assetCache.items = [{ id: 'named-asset', name: 'Library filename', assetType: 'Image', status: 'Active', sourceType: 'local_file', assetUrl: 'hoodmagic-media://artifact/named-asset', localFilePath: original.filePath, contentHash: original.content.sha256 }]
    const collector = new CanvasProjectCollector({ dataDirectory: f.root, store: f.db, managed: new ManagedContentStore(f.root, f.db), readData: async () => data, getWorkflow: async () => workflow, getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }), resolveArtifact: vi.fn(), resolveImageArtifact: vi.fn(), resolveVideoTask: vi.fn(), captureInput: vi.fn() })
    const collected = await collector.collect({ workspaceItemId: workflow.projectId, expectedRevision: workflow.revision, operationId: 'named-export' })
    expect(collected.bundle.canvas.nodes[0]!.data).toMatchObject({ name: '画板自定义名称' })
    expect(collected.bundle.materials[0]!.name).toBe('Library filename')
  })
  it('exports standard model identity from the catalog rather than the local alias or config hash', async () => {
    const f = await fixture(), workflow = createPrimaryWorkflow('model-project')
    const video: any = structuredClone(f.bundle.canvas.nodes.find(node => node.type === 'video_generation')!)
    delete video.importedSelection
    video.data.prompt = 'Edit the original'
    video.data.modelConfigId = 'model_opaque_local_identity'
    video.data.model = 'My renamed model'
    video.data.generationMode = 'edit'
    video.data.functionMode = 'video_editor'
    workflow.nodes = [video]; workflow.edges = []
    const data = createDefaultVideoToolData()
    data.workspaceItems = [{ id: workflow.projectId, title: 'Models', kind: 'canvas', workflowOwnerId: workflow.projectId, createdAt: workflow.createdAt, updatedAt: workflow.updatedAt, sortOrder: 0 }]
    data.providerConfigurationV5 = { ...data.providerConfigurationV5!, mediaModelConfigs: [{ id: video.data.modelConfigId, mediaKind: 'video', upstreamModel: 'doubao-seedance-2-5-260628', label: 'My renamed model' } as any] }
    const collector = new CanvasProjectCollector({ dataDirectory: f.root, store: f.db, managed: new ManagedContentStore(f.root, f.db), readData: async () => data, getWorkflow: async () => workflow, getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }), resolveArtifact: vi.fn(), resolveImageArtifact: vi.fn(), resolveVideoTask: vi.fn(), captureInput: vi.fn() })
    const collected = await collector.collect({ workspaceItemId: workflow.projectId, expectedRevision: workflow.revision, operationId: 'standard-model-export' })
    expect(collected.bundle.manifest.runtimeBindingHints).toEqual([{ nodeId: video.id, mediaKind: 'video', modelLabel: 'Doubao-Seedance-2.5', requiredCapabilities: ['video-edit'] }])
    expect(JSON.stringify(collected.bundle)).not.toContain('model_opaque_local_identity')
  })
  it.each(['visible', 'inactive'] as const)('S01-%s structure-only template retains fixed imported frame used outside current selection', async (mode) => {
    const f = await fixture(), bundle: any = structuredClone(f.bundle); removeOtherAReferences(bundle)
    const video = bundle.canvas.nodes.find((n: any) => n.id === 'node-video')
    const frameData = { ...video.data, generationMode: 'first_frame', frameInputs: { version: 1, slots: [{ role: 'first_frame', edgeId: 'edge-frame', sourceNodeId: 'node-image', source: { kind: 'imported', snapshotId: 'snapshot-A', outputId: 'output-A' } }] } }
    if (mode === 'visible') video.data = frameData
    else video.data.videoOperationDrafts = { normal: frameData }
    bundle.canvas.edges.push({ id: 'edge-frame', sourceNodeId: 'node-image', sourceHandle: 'image', targetNodeId: 'node-video', targetHandle: 'referenceImages', order: 0, binding: { mode: 'follow_active', sourceNodeId: 'node-image' } })
    expect(() => validatePortableReferenceClosure(bundle)).not.toThrow()
    expect(() => createCanvasTemplateBlueprint(bundle, f.originals, { title: 'With examples', includeExamples: true })).not.toThrow()
    const blueprint = createCanvasTemplateBlueprint(bundle, f.originals, { title: 'Structure', includeExamples: false })
    expect(blueprint.assembled.bundle.results.some(result => result.id === 'snapshot-A')).toBe(true)
    if (mode === 'visible') expect(blueprint.assembled.bundle.results.some(result => result.id === 'snapshot-B')).toBe(false)
  })
  it('S02 structure-only template retains dependency hidden inside converted material origin', async () => {
    const f = await fixture(), bundle: any = structuredClone(f.bundle); removeOtherAReferences(bundle)
    const index = bundle.canvas.nodes.findIndex((n: any) => n.id === 'node-image'), original = bundle.canvas.nodes[index]
    original.data.invocationInputs = [{ ...original.data.invocationInputs[0], assetId: 'material-A' }]
    original.data.imageEditorSource = { sourceNodeId: 'node-asset', assetId: 'material-A' }
    bundle.canvas.nodes[index] = { id: original.id, groupId: original.groupId, type: 'image_asset', position: original.position, data: { assetId: 'material-B', assetUrl: portableAssetUrl('material-B'), name: 'Converted', namespace: 'public', status: 'Active' }, materialOrigin: { node: original, incomingEdges: [] } }
    bundle.canvas.edges = []
    expect(() => validatePortableReferenceClosure(bundle)).not.toThrow()
    expect(() => createCanvasTemplateBlueprint(bundle, f.originals, { title: 'With examples', includeExamples: true })).not.toThrow()
    const error = errorOf(() => createCanvasTemplateBlueprint(bundle, f.originals, { title: 'Structure', includeExamples: false }))
    expect(error).toBe('')
  })
  it('S08 project collector removes private voice values while preserving nonvoice parameters', async () => {
    const f = await fixture(), workflow: any = createPrimaryWorkflow('voice-project')
    const audio: any = structuredClone(f.bundle.canvas.nodes.find(n => n.type === 'audio_generation')!); delete audio.importedSelection
    audio.data.parameterState = { schemaId: 'seed_audio_v1', values: { voiceId: 'private-voice-demo', voiceResourceId: 'voice-resource-demo', speed: 1.2 } }
    workflow.nodes = [audio]; workflow.edges = []
    const data = createDefaultVideoToolData(); data.workspaceItems = [{ id: workflow.projectId, title: 'Voice', kind: 'canvas', workflowOwnerId: workflow.projectId, createdAt: workflow.createdAt, updatedAt: workflow.updatedAt, sortOrder: 0 }]
    const collector = new CanvasProjectCollector({ dataDirectory: f.root, store: f.db, managed: new ManagedContentStore(f.root, f.db), readData: async () => data, getWorkflow: async () => workflow, getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }), resolveArtifact: vi.fn(), resolveImageArtifact: vi.fn(), resolveVideoTask: vi.fn(), captureInput: vi.fn() } as any)
    const collected = await collector.collect({ workspaceItemId: workflow.projectId, expectedRevision: workflow.revision, operationId: 'voice-export' })
    const exported: any = collected.bundle.canvas.nodes[0]
    expect(exported.data.parameterState.values.voiceId).toBeUndefined()
    expect(exported.data.parameterState.values.voiceResourceId).toBeUndefined()
    expect(collected.bundle.manifest.runtimeBindingHints[0]!.requiresVoiceBinding).toBe(true)
  })
  it('S09 production project runtime exports the original bytes of an existing native video', async () => {
    const f = await fixture(), workflow: any = createPrimaryWorkflow('native-video-project')
    const video: any = structuredClone(f.bundle.canvas.nodes.find(n => n.type === 'video_generation')!); delete video.importedSelection; video.data.prompt = 'Animate'
    workflow.nodes = [video]; workflow.edges = []
    const data = createDefaultVideoToolData(); data.workspaceItems = [{ id: workflow.projectId, title: 'Native video', kind: 'canvas', workflowOwnerId: workflow.projectId, createdAt: workflow.createdAt, updatedAt: workflow.updatedAt, sortOrder: 0 }]
    const directory = join(f.root, 'generated-results', 'videos'); await mkdir(directory, { recursive: true })
    const bytes = Buffer.alloc(32); bytes.writeUInt32BE(24, 0); bytes.write('ftypqt  ', 4); bytes.write('qt  ', 16); bytes.writeUInt32BE(8, 24); bytes.write('mdat', 28)
    const sha = createHash('sha256').update(bytes).digest('hex'), artifactId = 'native-video-artifact'; await writeFile(join(directory, `${artifactId}.mov`), bytes); await writeFile(join(f.root, 'data.json'), JSON.stringify(data))
    const contentIdentity = `sha256:${sha}`
    expect(await new VideoArtifactMaterializer({ directory }).resolveArtifact(artifactId, contentIdentity)).toBeDefined()
    const run = { id: 'native-video-run', nodeId: video.id, workflowId: workflow.id, status: 'succeeded', inputSnapshot: {}, configurationSnapshot: {}, submissionSequence: 1, mediaKind: 'video', acceptedAt: workflow.createdAt, artifactIds: [artifactId] }
    const artifact = { id: artifactId, nodeId: video.id, workflowId: workflow.id, runId: run.id, mediaKind: 'video', availability: 'available', outputIndex: 0, role: 'primary', isPrimary: true, contentIdentity, metadata: { mimeType: 'video/quicktime', sizeBytes: bytes.length, sha256: sha }, locator: { kind: 'controlled_local', url: `hoodmagic-media://artifact/${artifactId}` } }
    const runtime = createWorkbenchProjectRuntime({ dataDirectory: f.root, store: f.db, managed: new ManagedContentStore(f.root, f.db), readData: async () => data, transactData: vi.fn(), getWorkflow: async () => workflow, getProjection: async () => ({ watermark: 1, runs: [run], artifacts: [artifact], selections: [{ nodeId: video.id, runId: run.id, artifactId }] }), applyCommand: vi.fn(), dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() }, documents: {}, annotations: {} } as any)
    close.push(() => runtime.dispose())
    const collected = await runtime.collector.collect({ workspaceItemId: workflow.projectId, expectedRevision: workflow.revision, operationId: 'native-video-export' })
    expect(collected.bundle.results[0]!.outputs[0]!.content.kind).toBe('managed')
  })

})

