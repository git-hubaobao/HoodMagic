import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import type { GenerationArtifact, GenerationSelection } from '@hoodmagic/generation-core'
import type { AnimationRender } from '../../shared/animation/contracts'
import { createAnimationContent } from '../../shared/animation/model'
import type { CanvasPlanStep } from '../../shared/creative/canvasPlan'
import { AnimationAdoptionService } from '../animation/AnimationAdoptionService'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { EditProjectAssets } from '../editProjects/EditProjectAssets'
import { EditProjectService } from '../editProjects/EditProjectService'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoArtifactMaterializer } from '../features/generation/video/VideoArtifactMaterializer'
import { VideoToolDataStore } from '../videoToolDataStore'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { WorkflowRepository } from '../workflows/workflowRepository'
import type { ShotAssemblyRequest } from './ShotAssembly'
import { canvasShotResolver } from './ShotAssemblyCanvas'

export const ffmpeg = (args: string[]) => promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', ...args],
  { windowsHide: true, encoding: 'buffer', maxBuffer: 2_000_000 })
// Only the provider run/selection rows and completed title render are fixtures.
// The adoption, local originals, probes, timeline commits, archive and encode are real.
export async function fixture(cleanup: (() => void | Promise<unknown>)[]) {
  const tmp = resolve('../../tmp'), output = resolve('../../output')
  await Promise.all([tmp, output].map(p => mkdir(p, { recursive: true })))
  const root = await mkdtemp(join(tmp, 'shot-assembly-')), generated = join(root, 'generated')
  await mkdir(generated)
  const dataPath = join(root, 'data.json'), boardId = 'visible-board', owner = 'workflow-owner', now = new Date().toISOString()
  await writeFile(dataPath, JSON.stringify({ version: 2, settings: createDefaultLegacyVideoToolSettings(),
    folders: [{ id: 'folder', name: 'Fixture', createdAt: now, updatedAt: now, sortOrder: 0 }],
    workspaceItems: [{ id: boardId, kind: 'canvas', title: 'Film', folderId: 'folder', workflowOwnerId: owner, sortOrder: 0, createdAt: now, updatedAt: now }],
    activeWorkspaceItem: { id: boardId, kind: 'canvas' }, tasks: [], assetCache: { groups: [], items: [], updatedAt: now }, pendingProjectCleanups: [] }))
  const data = new VideoToolDataStore(dataPath), store = new SqliteGenerationRepository(join(root, 'store.sqlite'))
  cleanup.push(() => store.close())
  const projects = new CreativeProjectService(store, data), workflows = new WorkflowRepository({ dataDirectory: root })
  const forbidden = async (): Promise<never> => { throw new Error('No network or picker') }
  const library = new WorkbenchLibraryService({ dataDirectory: root, store, readData: () => data.readStrict(), transactData: update => data.transact(update),
    getTextItem: async () => undefined, listCloudConnections: async () => [], listControlledArtifacts: async () => [],
    cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden,
    dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } })
  cleanup.push(() => library.dispose())
  await library.initialize()
  for (const [i, color] of ['white','red','lime','blue'].entries()) {
    await ffmpeg(['-f','lavfi','-i',`color=${color}:s=128x96:r=30:d=${i === 0 ? 2 : 1}`,
      ...(i === 1 ? ['-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','aac'] : []),
      '-c:v','libx264','-pix_fmt','yuv420p',join(generated, `part-${i}.mp4`)])
  }
  const { content } = await library.managed.importFile(join(generated, 'part-0.mp4'))
  const [registered] = await store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: content.id }, title: 'Title',
    contentKind: 'video', createdAt: now, metadata: { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes },
    placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
  const snapshot = createAnimationContent('Title', 'title', k => `title-${k}`)
  const render: AnimationRender = { id: 'render-title', animationId: 'animation-title', sourceRevision: 1, snapshot, format: 'mp4',
    sourceHash: createHash('sha256').update(snapshot.source).digest('hex'), environment: 'local-frozen-render-fixture', state: 'succeeded',
    completedFrames: 60, totalFrames: 60, contentId: content.id, entryId: registered!.entry.id, createdAt: now, updatedAt: now }
  await store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'title-create', animationId: render.animationId, content: snapshot } } })
  await store.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'title-render', render } } })
  const adoption = new AnimationAdoptionService({ projects, workflows: { getWorkflowRepository: () => workflows } as unknown as MainWorkflowRuntime,
    core: { readVideoToolData: () => data.readStrict(), getWorkbenchLibraryService: () => library } as unknown as MainCoreRuntime })
  const initial = await workflows.getPrimaryWorkflow(owner)
  const title = { operationId: 'title-adopt', renderId: render.id, target: { kind: 'canvas', workspaceItemId: boardId, expectedGraphRevision: initial.revision } } as const
  const adopted = await adoption.adopt(title)
  const { workflow } = await workflows.applyCanvasCommand({ workflowId: initial.id, commandId: 'add-shots', expectedGraphRevision: adopted.graphRevision!,
    operations: [{ type: 'add_nodes', nodes: [1,2,3].map(i => ({ id: `shot-${i}`, type: 'video_generation', position: { x: i * 200, y: 0 },
      data: { label: `Shot ${i}`, prompt: 'Test', provider: 'hoodmagic', model: 'video-model', resolution: '720p', ratio: '16:9', duration: 5,
        generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } })) }] })
  const nodes = workflow.nodes.filter(n => n.type === 'video_generation' && n.data.label.startsWith('Shot ')).map(n => n.id)
  const materializer = new VideoArtifactMaterializer({ directory: generated })
  const steps: CanvasPlanStep[] = [], selections = new Map<string, GenerationSelection>(), artifacts = new Map<string, GenerationArtifact>()
  const workflowId = workflow.id
  for (const [i, nodeId] of nodes.entries()) {
    const runId = `run-${i}`, artifactId = `part-${i+1}`, file = (await materializer.resolveArtifact(artifactId))!
    steps.push({ nodeId, label: nodeId, kind: 'video', modelLabel: 'fixture', sourceNodeIds: [], dependsOn: [], state: 'succeeded', attempt: 1,
      runId, outputRefs: [{ runId, artifactId, outputIndex: 0 }], diagnostics: [] })
    selections.set(nodeId, { id: `selected-${i}`, nodeId, workflowId, policy: 'pinned', availability: 'available', revision: 1, runId, artifactId, hasNewerVersion: false, updatedAt: now })
    artifacts.set(artifactId, { id: artifactId, runId, nodeId, workflowId, mediaKind: 'video', role: 'primary', outputIndex: 0, isPrimary: true,
      availability: 'available', locator: file.locator, contentIdentity: file.contentIdentity, metadata: {}, createdAt: now })
  }
  const resolver = (rows = selections, planSteps = steps) => canvasShotResolver({ projects, workflows, title, plan: { boardId, workflowId, steps: planSteps },
    shotNodeIds: [nodes[0]!, nodes[1]!, nodes[2]!], core: { readVideoToolData: () => data.readStrict(), resolveVideoGenerationArtifact: materializer.resolveArtifact.bind(materializer) },
    host: { queries: { getSelection: async (_, nodeId) => rows.get(nodeId) }, getArtifact: async (_, __, id) => artifacts.get(id) } })
  const assets = new EditProjectAssets({ directory: root, library: async () => library, chooseFiles: forbidden })
  const open = (directory = root) => new EditProjectService(directory, workflows, undefined, undefined, assets)
  const ports = { projects: open(), assets, managed: library.managed, resolveAdopted: resolver() }
  const shot = (i: number) => ({ adoptionId: `part-${i}`, contentId: `${artifacts.get(`part-${i}`)!.contentIdentity.slice(7)}.mp4` })
  const request = async (gapMs?: number): Promise<ShotAssemblyRequest> => {
    const doc = await ports.projects.create({ operationId: randomUUID(), name: '三镜' })
    return { operationId: randomUUID(), editProjectId: doc.id, expectedRevision: doc.revision, title: { adoptionId: title.operationId, contentId: content.id },
      shots: [shot(1), gapMs === undefined ? shot(2) : { gapMs }, shot(3)] }
  }
  return { root, output, open, ports, request, shot, steps, selections, resolver, nodes, workflows, workflow, adopted,
    projects, boardId, data, library, artifacts, materializer, generated }
}
