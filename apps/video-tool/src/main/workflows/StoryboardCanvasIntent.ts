import type { GenerationRun, StartGenerationCommand } from '@hoodmagic/generation-core'
import type { WorkflowAudioGenerationNode, WorkflowImageGenerationNode, WorkflowNode, WorkflowRecipeReferenceAsset, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { StoryboardCellAddress } from '../../shared/workbench/storyboardContracts'
import { StoryboardInputError, storyboardIdentity } from '../../shared/workbench/storyboardValidation'
import type { CanvasGenerationApplicationService } from '../features/generation/canvas/CanvasGenerationApplicationService'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import type { StoryboardPreparedInvocation } from '../workbench/storyboard/StoryboardCellGenerationService'
import type { StoryboardCanvasBinding } from '../workbench/storyboard/StoryboardStoreContracts'
import type { WorkflowRepository } from './workflowRepository'

export type StoryboardCanvasIntentDependencies = Readonly<{
  workflows: Pick<WorkflowRepository, 'getWorkflow' | 'applyCanvasCommand'>
  application: Pick<CanvasGenerationApplicationService, 'preflight' | 'start'>
  resolveBoard(target: StoryboardCellAddress): Promise<{ workspaceItemId: string; workflowId: string }>
}>

export type StoryboardCanvasSubmission = Readonly<{
  command: StartGenerationCommand
  target: StoryboardCellAddress
  recipe: StoryboardPreparedInvocation
  bind(binding: StoryboardCanvasBinding, references: readonly WorkflowRecipeReferenceAsset[]): Promise<void>
  dispatching(): void
}>

const changed = () => new StoryboardInputError('storyboard_input_changed', 'The cell, board or generation inputs changed. Refresh before generating.')

/** Only the Main-compiled, acknowledged recipe can supply node parameters. Never spread
 * invocation snapshots into a workflow (they also contain transport/binding details). */
export function storyboardCanvasNode(recipe: StoryboardPreparedInvocation, id: string, position: { x: number; y: number }, references: readonly WorkflowRecipeReferenceAsset[]): WorkflowNode {
  const { inputSnapshot: input, configurationSnapshot: config } = recipe
  if (typeof input.prompt !== 'string') throw changed()
  const base = { label: '分镜 / Storyboard', prompt: input.prompt, modelConfigId: storyboardIdentity(config.modelConfigId) }
  const fields = (names: string[]) => Object.fromEntries(names.filter(key => config[key] !== undefined).map(key => [key, config[key]]))
  switch (recipe.mediaKind) {
    case 'image': return { id, position, type: 'image_generation', data: {
      ...base, ...fields(['providerProfileId', 'size', 'aspectRatio', 'resolutionTier', 'quality', 'outputFormat', 'count', 'advancedOptions']),
      ...(references.length ? { imageReferenceAssets: references } : {}),
    } as WorkflowImageGenerationNode['data'] }
    case 'video': return { id, position, type: 'video_generation', data: {
      ...base, ...fields(['resolution', 'ratio', 'duration', 'generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame', 'generationMode', 'officialRegistrations', 'seed']),
      ...(references.length ? { operationReferenceAssets: references } : {}),
    } as WorkflowVideoGenerationNode['data'] }
    case 'audio': {
      const creation = input.creation as Record<string, unknown> | undefined
      if (!creation?.intent) throw changed()
      const { intent, ...content } = creation
      return { id, position, type: 'audio_generation', data: {
        ...base, providerId: '', model: config.upstreamModel, audioIntent: intent, parameterState: config.parameterState,
        audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description', ...content },
        ...(references.length ? { audioReferenceAssets: references } : {}),
      } as WorkflowAudioGenerationNode['data'] }
    }
    default: throw changed()
  }
}

/** One native graph write and the same Canvas application admission used by hand-authored nodes. */
export async function submitStoryboardCanvasIntent(d: StoryboardCanvasIntentDependencies, submission: StoryboardCanvasSubmission,
  prepareReferences: (recipe: StoryboardPreparedInvocation) => Promise<readonly WorkflowRecipeReferenceAsset[]>): Promise<GenerationRun> {
  const { command, target, recipe } = submission
  const board = await d.resolveBoard(target)
  const workflowId = storyboardIdentity(board.workflowId), workspaceItemId = storyboardIdentity(board.workspaceItemId)
  const workflow = await d.workflows.getWorkflow(workflowId)
  if (workflow.id !== workflowId) throw changed()
  const references = await prepareReferences(recipe)
  const key = workbenchFingerprint({ target, commandId: command.commandId })
  const position = { x: 80, y: 80 }
  const occupied = new Set(workflow.nodes.filter(n => Math.abs(n.position.x - position.x) < 520).flatMap(n => {
    const row = (n.position.y - position.y) / 560
    return [Math.floor(row), Math.ceil(row)]
  }))
  for (let row = 0; occupied.has(row); row++) position.y += 560
  const node = storyboardCanvasNode(recipe, `cell-${key}`, position, references)
  const saved = await d.workflows.applyCanvasCommand({ workflowId, commandId: `cell-draft-${key}`,
    expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [node] }] })
  const nodeId = saved.nodeIdentityAssignments.find(a => a.draftNodeId === node.id)?.permanentNodeId
  const created = saved.workflow.nodes.find(n => n.id === nodeId)
  if (!nodeId || !created || saved.workflow.id !== workflowId || saved.workflow.revision !== saved.graphRevision ||
    created.type !== node.type || !('modelConfigId' in created.data) || created.data.modelConfigId !== recipe.configurationSnapshot.modelConfigId) throw changed()
  const identity = { workflowId, nodeId, expectedWorkflowRevision: saved.graphRevision }
  const check = async () => {
    const current = await d.resolveBoard(target)
    if (current.workflowId !== workflowId || current.workspaceItemId !== workspaceItemId) throw changed()
    const result = await d.application.preflight(identity)
    if (!result.ok || !result.fingerprint || result.workflowId !== workflowId || result.nodeId !== nodeId ||
      result.workflowRevision !== saved.graphRevision || result.mediaKind !== recipe.mediaKind) throw changed()
    return result.fingerprint
  }
  const fingerprint = await check()
  await submission.bind({ workspaceItemId, workflowId, nodeId, workflowRevision: saved.graphRevision, fingerprint }, references)
  return d.application.start({ ...identity, commandId: command.commandId }, async transfer => {
    if (transfer.kind !== recipe.mediaKind || transfer.modelConfigId !== recipe.configurationSnapshot.modelConfigId ||
      transfer.hasReferences !== Boolean(references.length) || await check() !== fingerprint) throw changed()
    submission.dispatching()
  })
}
