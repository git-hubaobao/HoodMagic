import type { WorkflowDocument, WorkflowEdge, WorkflowImportedResultRef } from '@hoodmagic/video-core'
import type { StoryboardShotPlanRequest } from '../../shared/creative/storyboardPlan'
import { resolveGenerationCatalogCapabilityForIdentity } from '../features/generation/GenerationCatalogCapabilityResolver'
import type { StoryboardShotPlanPorts } from './StoryboardShotPlan'

const invalid = () => new Error('storyboard_shot_plan_reference_invalid')
type Original = { sourceHandle: 'image' | 'video'; binding: NonNullable<WorkflowEdge['binding']> }

// Resolve published originals, not preview URLs, display labels or a live
// Director scene. Only a Director original is accepted as a rehearsal video.
async function imported(d: StoryboardShotPlanPorts, graph: WorkflowDocument, boardId: string, sourceNodeId: string,
  reference: WorkflowImportedResultRef, kind: 'image' | 'video'): Promise<Original> {
  const { snapshot, output } = await d.core.getWorkbenchProjectRuntime().results.originalFromWorkflow(graph, reference)
  if (snapshot.id !== reference.snapshotId || snapshot.workflowId !== graph.id || snapshot.workspaceItemId !== boardId ||
      snapshot.sourceNodeId !== sourceNodeId || snapshot.mediaKind !== kind || output.id !== reference.outputId ||
      output.mediaKind !== kind || output.content.kind !== 'managed' || !/^[a-f0-9]{64}$/u.test(output.content.sha256) ||
      kind === 'video' && (!snapshot.directorExportId || snapshot.selectedOutputId !== output.id || output.role !== 'original')) throw invalid()
  return { sourceHandle: kind, binding: { mode: 'imported', sourceNodeId, snapshotId: snapshot.id, outputId: output.id } }
}

async function original(d: StoryboardShotPlanPorts, graph: WorkflowDocument, boardId: string, sourceNodeId: string): Promise<Original> {
  const source = graph.nodes.find(n => n.id === sourceNodeId)
  if (source?.type === 'imported_result' && (source.data.mediaKind === 'image' || source.data.mediaKind === 'video'))
    return imported(d, graph, boardId, sourceNodeId, source.data.reference, source.data.mediaKind)
  // The repository rechecks asset ownership, availability and the file hash
  // inside the serialized CAS, just as it does for hand-connected references.
  if (source?.type === 'image_asset' && !source.data.placeholder && !source.importedSelection &&
      (source.data.status === 'Active' || source.data.status === 'Unknown'))
    return { sourceHandle: 'image', binding: { mode: 'asset', sourceNodeId, assetId: source.data.assetId } }
  if (source?.type !== 'image_generation') throw invalid()
  const selection = await d.host.queries.getSelection(graph.id, sourceNodeId)
  const historical = source.importedSelection
  if (historical && (historical.mode === 'pinned' || !selection?.artifactId))
    return imported(d, graph, boardId, sourceNodeId, historical, 'image')
  if (!selection?.artifactId || !selection.runId || selection.workflowId !== graph.id || selection.nodeId !== sourceNodeId ||
      selection.availability !== 'available') throw invalid()
  const { runId, artifactId } = selection
  const artifact = await d.host.getArtifact(graph.id, runId, artifactId)
  if (artifact?.id !== artifactId || artifact.workflowId !== graph.id || artifact.nodeId !== sourceNodeId || artifact.runId !== runId ||
      artifact.availability !== 'available' || artifact.mediaKind !== 'image' || !/^sha256:[a-f0-9]{64}$/u.test(artifact.contentIdentity)) throw invalid()
  return { sourceHandle: 'image', binding: { mode: 'pinned', sourceNodeId, runId, artifactId, contentIdentity: artifact.contentIdentity } }
}

export async function storyboardShotReferences(r: StoryboardShotPlanRequest, d: StoryboardShotPlanPorts, graph: WorkflowDocument,
  refs: readonly Pick<WorkflowEdge, 'id' | 'sourceNodeId' | 'targetNodeId'>[]): Promise<WorkflowEdge[]> {
  const catalog = await d.core.getMediaConfigurationV5Service().listRuntimeCatalog({ persistUpgrades: false })
  const model = catalog.mediaModelConfigs.find(m => m.id === r.modelConfigId && m.mediaKind === 'video')
  const connection = model && catalog.providerConnections.find(c => c.id === model.providerConnectionId)
  const capability = model && connection && resolveGenerationCatalogCapabilityForIdentity({ mediaKind: 'video',
    modelConfigId: model.id, modelId: model.upstreamModel, providerId: connection.providerProfileId }, catalog)
  const policy = capability?.videoProductPolicy
  if (!policy || capability.videoOperations?.reference !== 'ready') throw new Error('storyboard_shot_plan_model_invalid')
  const originals = new Map<string, Original>(), edges: WorkflowEdge[] = []
  for (const ref of refs) {
    const { sourceNodeId, targetNodeId } = ref
    const value = originals.get(sourceNodeId) ?? await original(d, graph, r.boardId, sourceNodeId)
    originals.set(sourceNodeId, value)
    const { sourceHandle, binding } = value
    const prior = edges.filter(e => e.targetNodeId === targetNodeId)
    const order = prior.filter(e => e.sourceHandle === sourceHandle).length
    if (order >= (sourceHandle === 'image' ? policy.imageMax : policy.videoMax) || policy.visualMax && prior.length >= policy.visualMax) throw invalid()
    edges.push({ ...ref, sourceHandle, binding, order, targetHandle: sourceHandle === 'image' ? 'referenceImages' : 'referenceVideos' })
  }
  return edges
}
