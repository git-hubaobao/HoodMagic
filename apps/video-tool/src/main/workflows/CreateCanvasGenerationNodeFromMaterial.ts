import type {
  AssetItem,
  CanvasCommandEnvelope,
  WorkflowAudioGenerationNode,
  WorkflowImageGenerationNode,
  WorkflowNode,
  WorkflowPosition,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { TextLibraryItem } from '@hoodmagic/storage'
import type { CanvasAssetAdoptionService } from '../features/generation/canvas/CanvasAssetAdoptionService'
import type {
  CreateCanvasGenerationNodeFromMaterialRequest,
  CreateCanvasGenerationNodeFromMaterialResult,
} from '../../shared/ipc/canvasGenerationNodeCreation'
import { StaleWorkflowRevisionError } from './workflowRepositoryErrors'

export type { CreateCanvasGenerationNodeFromMaterialRequest, CreateCanvasGenerationNodeFromMaterialResult }

export class CreateCanvasGenerationNodeFromMaterialError extends Error {
  constructor(
    readonly code: 'asset_not_found' | 'asset_type_mismatch' | 'material_not_found' | 'workflow_revision_conflict',
  ) {
    super(code)
    this.name = 'CreateCanvasGenerationNodeFromMaterialError'
  }
}

type Dependencies = Readonly<{
  getAsset: (assetId: string) => Promise<AssetItem | undefined>
  getTextLibraryItem: (itemId: string) => Promise<TextLibraryItem | undefined>
  getWorkflow: (workflowId: string) => Promise<import('@hoodmagic/video-core').WorkflowDocument | undefined>
  applyCanvasCommand: (command: CanvasCommandEnvelope) => Promise<import('@hoodmagic/video-core').CanvasCommandResult>
  assetAdoption?: Pick<CanvasAssetAdoptionService, 'bindAndAdopt'>
}>

const safeEmbeddedAsset = (asset: AssetItem): NonNullable<WorkflowImageGenerationNode['data']['sourceAsset']> => ({
  assetId: asset.id,
  assetUrl: asset.assetUrl,
  name: asset.name,
  status: asset.status,
  namespace: 'hoodmagic',
})

const assetNode = (asset: AssetItem, position: WorkflowPosition): WorkflowNode => {
  if (asset.status !== 'Active') throw new CreateCanvasGenerationNodeFromMaterialError('asset_not_found')
  const sourceAsset = safeEmbeddedAsset(asset)
  const id = `main-material-${asset.id}`
  if (asset.assetType === 'Image') {
    const node: WorkflowImageGenerationNode = {
      id,
      type: 'image_generation',
      position: { ...position },
      data: {
        label: asset.name,
        labelMode: 'custom',
        prompt: '',
        providerProfileId: '',
        modelConfigId: '',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        aspectRatio: '1:1',
        resolutionTier: '2k',
        sourceAsset,
      },
    }
    return node
  }
  if (asset.assetType === 'Video') {
    const node: WorkflowVideoGenerationNode = {
      id,
      type: 'video_generation',
      position: { ...position },
      data: {
        label: asset.name,
        labelMode: 'custom',
        prompt: '',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
        generationMode: 'reference',
        sourceAsset,
      },
    }
    return node
  }
  if (asset.assetType === 'Audio') {
    const node: WorkflowAudioGenerationNode = {
      id,
      type: 'audio_generation',
      position: { ...position },
      data: {
        label: asset.name,
        labelMode: 'custom',
        prompt: '',
        providerId: '',
        model: '',
        voice: '',
        responseFormat: 'mp3',
        sourceAsset,
      },
    }
    return node
  }
  throw new CreateCanvasGenerationNodeFromMaterialError('asset_type_mismatch')
}

const textNode = (item: TextLibraryItem, position: WorkflowPosition): WorkflowTextGenerationNode => ({
  id: `main-material-${item.id}`,
  type: 'text_generation',
  position: { ...position },
  data: {
    label: item.title,
    labelMode: 'custom',
    prompt: '',
    documentText: item.content,
    generationPrompt: '',
    providerId: '',
    model: 'gpt-5.5',
    temperature: 0.7,
    maxTokens: 2048,
  },
})

/** Main resolves a controlled material then relies on the repository ledger for the durable node identity. */
export class CreateCanvasGenerationNodeFromMaterial {
  constructor(private readonly dependencies: Dependencies) {}

  async create(
    request: CreateCanvasGenerationNodeFromMaterialRequest,
  ): Promise<CreateCanvasGenerationNodeFromMaterialResult> {
    let node: WorkflowNode
    let sourceAssetId: string | undefined
    if (request.material.kind === 'asset') {
      const asset = await this.dependencies.getAsset(request.material.assetId)
      if (!asset || asset.id !== request.material.assetId) throw new CreateCanvasGenerationNodeFromMaterialError('asset_not_found')
      node = assetNode(asset, request.position)
      sourceAssetId = asset.id
    } else {
      const item = await this.dependencies.getTextLibraryItem(request.material.textItemId)
      if (!item || item.id !== request.material.textItemId) throw new CreateCanvasGenerationNodeFromMaterialError('material_not_found')
      node = textNode(item, request.position)
    }
    const result = await this.dependencies.applyCanvasCommand({
      commandId: request.commandId,
      workflowId: request.workflowId,
      expectedGraphRevision: request.expectedWorkflowRevision,
      operations: [{ type: 'add_nodes', nodes: [node] }],
    }).catch(error => {
      if (error instanceof StaleWorkflowRevisionError) {
        throw new CreateCanvasGenerationNodeFromMaterialError('workflow_revision_conflict')
      }
      throw error
    })
    const [assignment] = result.nodeIdentityAssignments
    const nodeId = assignment?.permanentNodeId
    const matchesMaterial = (workflow: typeof result.workflow) => {
      const saved = workflow.nodes.find(candidate => candidate.id === nodeId)
      return workflow.id === request.workflowId && saved?.type === node.type && (
        node.type === 'text_generation'
          ? saved.type === 'text_generation' && saved.data.documentText === node.data.documentText
          : 'sourceAsset' in saved.data && saved.data.sourceAsset?.assetId === sourceAssetId
      )
    }
    if (result.commandId !== request.commandId || result.graphRevision !== request.expectedWorkflowRevision + 1 ||
      result.workflow.revision < result.graphRevision || result.nodeIdentityAssignments.length !== 1 ||
      assignment?.draftNodeId !== node.id || !nodeId || !result.changedNodeIds.includes(nodeId) ||
      !matchesMaterial(result.workflow)) throw new Error('Canvas material creation receipt could not be verified.')
    if (!sourceAssetId || !this.dependencies.assetAdoption) return Object.freeze({ workflow: result.workflow, nodeId })
    // A duplicate returns the original revision alongside the current graph. Never adopt against a newer graph.
    const adopted = await this.dependencies.assetAdoption.bindAndAdopt({
      commandId: `${request.commandId}:adopt`,
      workflowId: request.workflowId,
      nodeId,
      expectedWorkflowRevision: result.graphRevision,
      assetId: sourceAssetId,
    })
    if (!matchesMaterial(adopted.workflow)) throw new Error('Canvas material adoption receipt could not be verified.')
    return Object.freeze({ workflow: adopted.workflow, nodeId })
  }
}
