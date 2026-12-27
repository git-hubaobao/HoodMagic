import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import type { AnimationAdoptionReceipt, AnimationAdoptionRequest } from '../../shared/animation/adoption'
import type { CanvasPlanReceipt } from '../../shared/creative/canvasPlan'
import { parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { creativeFingerprint } from '../creative/CreativeStore'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import type { ShotAssemblyPorts } from './ShotAssembly'

type CanvasSources = Readonly<{
  /** Trusted plan read by Main, not a plan supplied by an agent/renderer. */
  plan: Pick<CanvasPlanReceipt, 'boardId' | 'workflowId' | 'steps' | 'historical'>
  shotNodeIds: readonly [string, string, string]
  title: AnimationAdoptionRequest
  projects: Pick<CreativeProjectService, 'canvasWorkflowOwnerId' | 'replay'>
  workflows: Pick<WorkflowRepository, 'getWorkflow'>
  host: Pick<GenerationRuntimeHost, 'getArtifact'> & { queries: Pick<GenerationRuntimeHost['queries'], 'getSelection'> }
  core: Pick<MainCoreRuntime, 'resolveVideoGenerationArtifact' | 'readVideoToolData'>
}>

export async function adoptedCanvasTitle(projects: Pick<CreativeProjectService, 'replay'>, graph: WorkflowDocument,
  title: AnimationAdoptionRequest, core: Pick<MainCoreRuntime, 'readVideoToolData'>) {
  const { operationId, target } = title
  if (target.kind !== 'canvas') return
  const receipt = (await projects.replay(operationId, title))?.result as AnimationAdoptionReceipt | undefined
  if (receipt?.targetKind !== 'canvas' || receipt.operationId !== operationId || receipt.renderId !== title.renderId ||
      receipt.workspaceItemId !== target.workspaceItemId || receipt.graphRevision !== target.expectedGraphRevision + 1) return
  const node = graph.nodes.find(n => n.id === receipt.nodeId)
  if (node?.type !== 'video_asset' || node.data.placeholder || (node.data.status !== 'Active' && node.data.status !== 'Unknown')) return
  const token = creativeFingerprint(operationId).slice(0, 40)
  const insertion = graph.appliedCanvasCommands?.find(c => c.commandId === `animation-adopt-${token}`)
  if (insertion?.graphRevision !== receipt.graphRevision || !insertion.nodeIdentityAssignments?.some(n =>
      n.draftNodeId === `animation-draft-${token}` && n.permanentNodeId === node.id)) return
  const frozen = (await projects.replay(`${operationId}:selection`, { request: title, contentId: receipt.contentId }))?.result as
    { entryId: string; placementId: string } | undefined
  if (!frozen?.placementId || frozen.entryId !== receipt.entryId) return
  // Same immutable assignment as prepareLibraryAsset. The receipt alone survives undo.
  const key = workbenchFingerprint({ entryId: frozen.entryId, placementId: frozen.placementId, contentId: receipt.contentId })
  const assetId = `artifact-${key.slice(0, 32)}`
  if (node.data.assetId !== assetId || node.data.assetUrl !== `hoodmagic-media://artifact/${assetId}`) return
  // Canvas directory reconciliation may persist Unknown while Main still has
  // the adopted asset. Require its exact active placement, not a status guess.
  if (node.data.status === 'Unknown') {
    const matches = (await core.readVideoToolData()).assetCache.items.filter(a => a.id === assetId)
    const asset = matches[0]
    if (matches.length !== 1 || asset?.assetType !== 'Video' || asset.status !== 'Active' || asset.originalAvailability !== 'available' ||
        asset.assetUrl !== node.data.assetUrl || asset.librarySelection?.entryId !== frozen.entryId ||
        asset.librarySelection.placementId !== frozen.placementId || `${asset.contentHash}.mp4` !== receipt.contentId) return
  }
  return { node, receipt }
}

export async function selectedVideoOriginal(core: CanvasSources['core'], artifact: GenerationArtifact) {
  if (artifact.locator.kind !== 'controlled_local' || !/^sha256:[a-f0-9]{64}$/u.test(artifact.contentIdentity)) return
  const managed = parseManagedContentLocator(artifact.locator.url)
  if (managed) return managed.id.startsWith(`${artifact.contentIdentity.slice(7)}.`) ? managed.id : undefined
  const file = await core.resolveVideoGenerationArtifact(artifact.id, artifact.contentIdentity)
  if (!file || file.artifactId !== artifact.id || file.locator.url !== artifact.locator.url || file.contentIdentity !== artifact.contentIdentity ||
      `sha256:${file.sha256}` !== artifact.contentIdentity) return
  const ext = file.mimeType === 'video/mp4' ? 'mp4' : file.mimeType === 'video/webm' ? 'webm' : undefined
  return ext ? { contentId: `${file.sha256}.${ext}`, filePath: file.filePath } : undefined
}

/** Resolve only the live Canvas adoption of the animation and the selected
 * outputs of these three plan nodes. Never fetch, generate or choose a fallback. */
export function canvasShotResolver(d: CanvasSources): ShotAssemblyPorts['resolveAdopted'] {
  const { plan, title, shotNodeIds } = structuredClone({ plan: d.plan, title: d.title, shotNodeIds: d.shotNodeIds })
  return async (slot, adoptionId) => {
    if (plan.historical || title.target.kind !== 'canvas' || title.target.workspaceItemId !== plan.boardId ||
        new Set(shotNodeIds).size !== 3) return
    const owner = await d.projects.canvasWorkflowOwnerId(plan.boardId)
    if (createPrimaryWorkflow(owner).id !== plan.workflowId) return
    const graph = await d.workflows.getWorkflow(plan.workflowId)
    if (graph.projectId !== owner || graph.id !== plan.workflowId) return
    if (slot === 0) return title.operationId === adoptionId ? (await adoptedCanvasTitle(d.projects, graph, title, d.core))?.receipt.contentId : undefined
    const nodeId = shotNodeIds[slot - 1]
    if (!nodeId || !graph.nodes.some(n => n.id === nodeId && n.type === 'video_generation')) return
    const step = plan.steps.find(s => s.nodeId === nodeId)
    if (step?.kind !== 'video' || step.state !== 'succeeded' || !step.runId) return
    const selected = await d.host.queries.getSelection(graph.id, nodeId)
    if (selected?.availability !== 'available' || selected.workflowId !== graph.id || selected.nodeId !== nodeId ||
        selected.runId !== step.runId || selected.artifactId !== adoptionId) return
    const artifact = await d.host.getArtifact(graph.id, step.runId, adoptionId)
    if (artifact?.availability !== 'available' || artifact.mediaKind !== 'video' || artifact.origin === 'uploaded_asset' ||
        artifact.workflowId !== graph.id || artifact.nodeId !== nodeId || artifact.id !== adoptionId || artifact.runId !== step.runId ||
        artifact.locator.kind !== 'controlled_local' || !/^sha256:[a-f0-9]{64}$/u.test(artifact.contentIdentity) ||
        !step.outputRefs.some(o => o.runId === step.runId && o.artifactId === adoptionId && o.outputIndex === artifact.outputIndex)) return
    return selectedVideoOriginal(d.core, artifact)
  }
}
