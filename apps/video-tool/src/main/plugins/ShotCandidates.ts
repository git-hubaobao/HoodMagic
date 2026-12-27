import { generationArtifactOrigin } from '@hoodmagic/generation-core'
import { createCanvasPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import type { AnimationAdoptionRequest } from '../../shared/animation/adoption'
import type { AnimationRender } from '../../shared/animation/contracts'
import type { ShotAssemblyCommand, ShotCandidate, ShotCandidateList, ShotEdit } from '../../shared/creative/shotAssembly'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import { creativeObjectLinks } from '../creative/CreativeObjectIdentity'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import type { EditProjectService } from '../editProjects/EditProjectService'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import { assembleShots, shotAssemblyTarget, undoShotAssembly, type ShotAssemblyPorts } from './ShotAssembly'
import { adoptedCanvasTitle, selectedVideoOriginal } from './ShotAssemblyCanvas'

export type { ShotCandidate, ShotCandidateList, ShotEdit } from '../../shared/creative/shotAssembly'
export type ShotCandidatePorts = Readonly<{
  projectId: string
  projects: Pick<CreativeProjectService, 'store' | 'requireProject' | 'get' | 'list' | 'replay' | 'canvasWorkflowOwnerId' | 'canvasWorkspaceItemId'>
  workflows: Pick<WorkflowRepository, 'getWorkflow'>
  host: Pick<GenerationRuntimeHost, 'getArtifact'> & { queries: Pick<GenerationRuntimeHost['queries'], 'getSelection' | 'getRun'> }
  core: Pick<MainCoreRuntime, 'getWorkbenchLibraryService' | 'resolveVideoGenerationArtifact' | 'readVideoToolData'>
  edits: Pick<EditProjectService, 'get' | 'apply' | 'getOperation' | 'mutateAssets'>
  assets: ShotAssemblyPorts['assets']
  authorize?(): void
}>

const denied = () => new Error('shot_assembly_scope_invalid')
const identity = (id: unknown): id is string => typeof id === 'string' && !!id && id.length <= 256 && id.trim() === id && !/[\\/\p{Cc}]/u.test(id)
type Board = { graph: WorkflowDocument; boardId: string; file: boolean; taskId: string }

/** Main-only proof boundary. Never use a renderer-supplied path, content hash,
 * run, task owner, graph or project ID as authority to access an original. */
export class ShotCandidates {
  constructor(private readonly d: ShotCandidatePorts) {}

  private async board(boardId: string): Promise<Board> {
    this.d.authorize?.()
    const { projects, projectId, workflows } = this.d
    if (!identity(boardId) || !identity(projectId)) throw denied()
    await projects.requireProject(projectId)
    const root = await projects.get('settings', 'project-file-root-v2')
    if (root && (root.value.projectId !== projectId || (await projects.list('project')).length !== 1)) throw denied()
    const tasks = (await projects.list('task')).filter(t => t.value.workspaceItemId === boardId)
    const task = tasks[0]
    if (!task || tasks.length !== 1 || task.projectId !== projectId || task.value.taskKind !== 'canvas' || task.value.phase !== 'committed') throw denied()
    const owner = await projects.canvasWorkflowOwnerId(boardId)
    if (await projects.canvasWorkspaceItemId(owner) !== boardId) throw denied()
    const workflowId = createCanvasPrimaryWorkflow(owner).id
    const graph = await workflows.getWorkflow(workflowId)
    if (graph.id !== workflowId || graph.projectId !== owner) throw denied()
    return { graph, boardId, file: !!root, taskId: task.id }
  }

  private async edit({ graph }: Board, editProjectId: string): Promise<ShotEdit> {
    const matches = graph.nodes.filter(n => n.type === 'edit_sequence' && n.data.editProjectId === editProjectId)
    const node = matches[0]
    if (matches.length !== 1 || node?.type !== 'edit_sequence') throw denied()
    const project = await this.d.edits.get(editProjectId), link = project.canvas
    if (project.id !== editProjectId || link?.workflowOwnerId !== graph.projectId || link.workflowId !== graph.id ||
        link.nodeId !== node.id || link.legacySequenceRevision !== node.data.sequence.revision) throw denied()
    return { nodeId: node.id, editProjectId, label: project.name, revision: project.revision }
  }

  private async managed(contentId: string) {
    if (!/^[a-f0-9]{64}\.(mp4|webm)$/u.test(contentId)) throw denied()
    const { content } = await this.d.core.getWorkbenchLibraryService().managed.resolve(contentId).catch(() => { throw new Error('shot_assembly_original_unavailable') })
    if (content.id !== contentId || content.contentKind !== 'video' || content.sha256 !== contentId.slice(0, 64)) throw denied()
    return contentId
  }

  private async title({ graph, boardId, file }: Board, adoptionId: string): Promise<ShotCandidate | undefined> {
    const { projects, projectId } = this.d
    // Lookup is only a hint. Re-verify both native receipt fingerprints, the
    // permanent insertion, live assignment, render and original before returning.
    const frozen = await projects.store.workbench({ type: 'creativeReceipt', input: { operationId: `${adoptionId}:selection` } })
    const request = (frozen?.result as { request?: AnimationAdoptionRequest } | undefined)?.request
    if (request?.operationId !== adoptionId || request.target?.kind !== 'canvas' || request.target.workspaceItemId !== boardId) return
    const proof = await adoptedCanvasTitle(projects, graph, request, this.d.core)
    if (!proof) return
    const { node, receipt } = proof
    const links = creativeObjectLinks(await projects.list('link'), { kind: 'animation', id: receipt.animationId })
    if ((!file && !links.length) || links.some(l => l.projectId !== projectId || l.value.parentId != null || !['read','write'].includes(String(l.value.access)))) return
    const render = await projects.store.workbench({ type: 'animationCall', input: { type: 'renderGet', input: { renderId: receipt.renderId } } }) as AnimationRender | undefined
    if (render?.state !== 'succeeded' || render.id !== receipt.renderId || render.animationId !== receipt.animationId || render.format !== 'mp4' ||
        render.sourceRevision !== receipt.sourceRevision || render.contentId !== receipt.contentId || render.entryId !== receipt.entryId) return
    return { nodeId: node.id, label: node.data.name, adoptionId, contentId: await this.managed(receipt.contentId) }
  }

  private async video({ graph, boardId }: Board, nodeId: string, expectedId?: string) {
    const { host } = this.d
    const node = graph.nodes.find(n => n.id === nodeId)
    if (node?.type !== 'video_generation') return
    const selection = await host.queries.getSelection(graph.id, nodeId)
    if (selection?.availability !== 'available' || selection.workflowId !== graph.id || selection.nodeId !== nodeId ||
        !selection.runId || !identity(selection.artifactId) || expectedId && expectedId !== selection.artifactId) return
    const { artifactId, runId } = selection
    const run = await host.queries.getRun(runId)
    if (run?.id !== runId || run.workflowId !== graph.id || run.nodeId !== nodeId || run.mediaKind !== 'video' || run.status !== 'succeeded' ||
        run.owner?.kind !== 'canvas' || run.owner.workspaceItemId !== boardId || run.owner.workflowId !== graph.id || run.owner.nodeId !== nodeId ||
        run.purpose && run.purpose !== 'generation' || run.outputSummary?.failedOutputCount || !run.artifactIds.includes(artifactId)) return
    const artifact = await host.getArtifact(graph.id, runId, artifactId)
    if (!artifact || artifact.id !== artifactId || artifact.workflowId !== graph.id || artifact.runId !== runId || artifact.nodeId !== nodeId ||
        artifact.mediaKind !== 'video' || artifact.availability !== 'available' || generationArtifactOrigin(artifact) !== 'provider_generation') return
    const source = await selectedVideoOriginal(this.d.core, artifact)
    if (!source) return
    const contentId = typeof source === 'string' ? await this.managed(source) : source.contentId
    const current = await host.queries.getSelection(graph.id, nodeId)
    if (current?.id !== selection.id || current.revision !== selection.revision || current.availability !== 'available' ||
        current.runId !== runId || current.artifactId !== artifactId) return
    return { source, candidate: { nodeId, label: node.data.label, adoptionId: artifactId, contentId } }
  }

  async list(boardId: string, titleOperationIds?: readonly string[]): Promise<ShotCandidateList> {
    const scope = await this.board(boardId)
    titleOperationIds ??= await this.d.projects.store.workbench({ type: 'creativeBoardTitles', input: { boardId } })
    if (!Array.isArray(titleOperationIds) || titleOperationIds.length > 64 || !Array.from(titleOperationIds).every(identity)) throw denied()
    const ids = new Set(titleOperationIds)
    const titles: ShotCandidate[] = [], videos: ShotCandidate[] = [], edits: ShotEdit[] = []
    for (const id of ids) {
      const title = await this.title(scope, id).catch(() => undefined)
      if (title) titles.push(title)
    }
    for (const node of scope.graph.nodes) {
      if (node.type === 'video_generation') {
        const video = await this.video(scope, node.id).catch(() => undefined)
        if (video) videos.push(video.candidate)
      } else if (node.type === 'edit_sequence' && node.data.editProjectId) {
        const edit = await this.edit(scope, node.data.editProjectId).catch(() => undefined)
        if (edit) edits.push(edit)
      }
    }
    const current = await this.board(boardId)
    if (current.taskId !== scope.taskId || current.graph.id !== scope.graph.id || current.graph.revision !== scope.graph.revision) throw denied()
    return { boardId, workflowRevision: scope.graph.revision, titles, videos, edits }
  }

  assemble(boardId: string, request: ShotAssemblyCommand) { return this.run(boardId, request, assembleShots) }
  undo(boardId: string, request: ShotAssemblyCommand) { return this.run(boardId, request, undoShotAssembly) }

  private async run(boardId: string, request: ShotAssemblyCommand, execute: typeof assembleShots) {
    const input = structuredClone(request), editProjectId = shotAssemblyTarget(input)
    const scope = await this.board(boardId), target = await this.edit(scope, editProjectId)
    const { edits, assets, core, projectId } = this.d
    const binding = creativeFingerprint([projectId, boardId, scope.taskId, scope.graph.id, target.nodeId])
    const verify = async () => {
      const current = await this.board(boardId)
      if (current.taskId !== scope.taskId || current.graph.id !== scope.graph.id ||
          (await this.edit(current, editProjectId)).nodeId !== target.nodeId) throw denied()
      return current
    }
    const result = await execute(input, {
      binding, assets, managed: core.getWorkbenchLibraryService().managed, authorize: () => this.d.authorize?.(),
      projects: {
        getOperation: identity => edits.getOperation(identity),
        mutateAssets: (command, fingerprint, authorize, prepare) => edits.mutateAssets(command, fingerprint, authorize, async project => {
          const prepared = await prepare(project)
          await verify()
          return prepared
        }),
        apply: async command => { await verify(); return edits.apply(command) },
      },
      resolveAdopted: async (slot, id) => {
        const board = await verify()
        if (!slot) return (await this.title(board, id))?.contentId
        for (const node of board.graph.nodes) if (node.type === 'video_generation') {
          const proof = await this.video(board, node.id, id)
          if (proof) return proof.source
        }
        return undefined
      },
    })
    const current = await verify()
    const revision = (await this.edit(current, editProjectId)).revision
    return { ...result, current: revision === result.resultingRevision }
  }
}
