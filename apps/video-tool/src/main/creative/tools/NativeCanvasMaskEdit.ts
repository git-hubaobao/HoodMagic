import { type CanvasCommandResult, type WorkflowImageGenerationNode, type WorkflowPosition } from '@hoodmagic/video-core'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { CanvasMediaSource, OpenCanvasMediaWindowRequest } from '../../../shared/ipc/canvasMediaWindow'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createCanvasMediaGeneration } from '../../media/windows/CanvasMediaWindowGeneration'
import { createCanvasMediaSourceResolver } from '../../media/windows/CanvasMediaWindowSource'
import type { ResolvedCanvasMedia } from '../../media/windows/CanvasMediaWindowService'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import type { CreativeCanvasHistoryService } from './CreativeCanvasHistoryService'
import { canvasImageDefaults } from '../../../shared/nativeTools/canvasDefaults'

type ImageSource = Exclude<CanvasMediaSource, { kind: 'video_task' }>
export type NativeCanvasMaskEditRequest = Readonly<{
  workspaceItemId: string; workflowId: string; expectedGraphRevision: number
  sourceNodeId: string; source: ImageSource; expectedSourceHash: string
  maskNodeId: string; maskSource: ImageSource; expectedMaskHash: string
  modelConfigId: string; prompt: string; position?: WorkflowPosition
  commandId: string; scope: CreativeToolScope
}>

/** Main captures both originals through the same resolver as the human editor. */
export class NativeCanvasMaskEdit {
  private readonly resolveSource: ReturnType<typeof createCanvasMediaSourceResolver>
  private readonly resolveMask: ReturnType<typeof createCanvasMediaSourceResolver>
  private readonly generation: ReturnType<typeof createCanvasMediaGeneration>
  constructor(private readonly d: { core: MainCoreRuntime; workflows: MainWorkflowRuntime; history: Pick<CreativeCanvasHistoryService, 'apply'>; resolveSource?: (request: OpenCanvasMediaWindowRequest) => Promise<ResolvedCanvasMedia> }) {
    this.resolveSource = d.resolveSource ?? createCanvasMediaSourceResolver({ ...d, allowInputPersistence: false })
    this.resolveMask = d.resolveSource ?? createCanvasMediaSourceResolver({ ...d, allowInputPersistence: false, managedInputRole: 'mask' })
    this.generation = createCanvasMediaGeneration({ ...d, resolveSource: this.resolveSource })
  }
  async prepare(input: NativeCanvasMaskEditRequest): Promise<CanvasCommandResult> {
    let prepared!: { original: ResolvedCanvasMedia; mask: ResolvedCanvasMedia; defaults: ReturnType<typeof canvasImageDefaults>; position: WorkflowPosition }
    let rejectionPath = '$.maskSource'
    // Every failure in this region is before native graph/input persistence.
    // Do not extend this catch across persistInput or history.apply.
    try {
      if (!input.maskSource) throw new Error('A real mask original is required.')
      rejectionPath = '$.maskNodeId'
      if (!input.maskNodeId) throw new Error('A native mask node identity is required.')
      rejectionPath = '$.expectedSourceHash'
      if (!/^[a-f0-9]{64}$/u.test(input.expectedSourceHash)) throw new Error('The exact source content hash is required.')
      rejectionPath = '$.expectedMaskHash'
      if (!/^[a-f0-9]{64}$/u.test(input.expectedMaskHash)) throw new Error('The exact mask content hash is required.')
      rejectionPath = '$.workflowId'
      const workflow = await this.d.workflows.getWorkflowRepository().getWorkflow(input.workflowId)
      rejectionPath = '$.expectedGraphRevision'
      if (workflow.revision !== input.expectedGraphRevision) throw new Error('The native graph changed; read and merge before preparing an editor.')
      rejectionPath = '$.sourceNodeId'
      const source = workflow.nodes.find(node => node.id === input.sourceNodeId)
      if (!source) throw new Error('The source must belong to the exact current Canvas.')
      rejectionPath = '$.maskNodeId'
      if (!workflow.nodes.some(node => node.id === input.maskNodeId)) throw new Error('The mask must belong to the exact current Canvas.')
      const request = (nodeId: string, ref: ImageSource): OpenCanvasMediaWindowRequest => ({ workspaceItemId: input.workspaceItemId, workflowId: input.workflowId, nodeId, source: ref, target: { kind: 'derived' }, initialMode: 'edit' })
      rejectionPath = '$.source'
      const original = await this.resolveSource(request(input.sourceNodeId, input.source))
      if (original.kind !== 'image' || !original.bytes || !original.width || !original.height) throw new Error('The source image original is unreadable.')
      rejectionPath = '$.expectedSourceHash'
      if (original.revision !== input.expectedSourceHash) throw new Error('The frozen source original changed.')
      rejectionPath = '$.maskSource'
      const mask = await this.resolveMask(request(input.maskNodeId, input.maskSource))
      if (mask.kind !== 'image' || !mask.bytes || mask.mimeType !== 'image/png' || original.width !== mask.width || original.height !== mask.height) throw new Error('The PNG mask is unreadable or has different dimensions.')
      rejectionPath = '$.expectedMaskHash'
      if (mask.revision !== input.expectedMaskHash) throw new Error('The frozen mask original changed.')
      rejectionPath = '$.prompt'
      if (typeof input.prompt !== 'string' || !input.prompt.trim()) throw new Error('An explicit mask-edit prompt is required.')
      rejectionPath = '$.modelConfigId'
      const catalog = await this.d.core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()
      const defaults = canvasImageDefaults(catalog, input.modelConfigId)
      if (defaults.modelConfigId !== input.modelConfigId) throw new Error('The exact editing model is unavailable.')
      // Native draft validation checks actual model capabilities and prompt.
      // Keep its refusal before either original is persisted.
      rejectionPath = '$.modelConfigId'
      await this.generation.validateDraft(request(input.sourceNodeId, input.source), original, { kind: 'image', modelConfigId: input.modelConfigId, prompt: input.prompt, size: defaults.size, quality: defaults.quality, outputFormat: defaults.outputFormat, mask: { mimeType: 'image/png', base64: Buffer.from(mask.bytes).toString('base64') } }, true)
      prepared = { original, mask, defaults, position: input.position ?? { x: source.position.x + 420, y: source.position.y } }
    } catch {
      const messageZh = '蒙版编辑尚未执行。请回读画板及源图版本，提供同尺寸 PNG 蒙版，并选择支持蒙版编辑的真实模型。'
      const messageEn = 'Mask editing was rejected before writing: reread the exact graph/source hashes, provide a matching PNG mask, and select an available masked-edit model.'
      throw new KnownToolRejectionError('canvas_mask_edit_preflight_rejected', `${messageZh} ${messageEn}`, 'not_executed', [{ code: 'canvas_mask_edit_preflight_rejected', category: rejectionPath === '$.expectedGraphRevision' ? 'conflict' : 'parameter', path: rejectionPath, messageZh, messageEn, effect: 'none', recovery: 'after_reread', operationId: input.commandId }])
    }
    const runtime = this.d.core.getImageGenerationRuntime()
    const [imageBinding, maskBinding] = await Promise.all([
      runtime.persistInput({ kind: 'bytes', bytes: prepared.original.bytes!, expectedMimeType: prepared.original.mimeType! }),
      runtime.persistInput({ kind: 'bytes', bytes: prepared.mask.bytes!, expectedMimeType: 'image/png' }),
    ])
    if (imageBinding.contentHash !== input.expectedSourceHash || maskBinding.contentHash !== input.expectedMaskHash) throw new Error('Native image input persistence returned a different content identity.')
    const key = 'native-mask-editor'
    const node: WorkflowImageGenerationNode = {
      id: key, type: 'image_generation', position: prepared.position,
      data: {
        label: 'Image editor', labelMode: 'custom', ...prepared.defaults,
        prompt: input.prompt, functionMode: 'image_editor', imageEditorSource: { sourceNodeId: key },
        invocationInputs: [{ ...imageBinding, role: 'image', order: 0 }, { ...maskBinding, role: 'mask', order: 1 }],
      },
    }
    return this.d.history.apply({ commandId: input.commandId, workflowId: input.workflowId, expectedGraphRevision: input.expectedGraphRevision, scope: input.scope, operations: [{ type: 'add_nodes', nodes: [node] }] })
  }
}

const id = { type: 'string', minLength: 1, maxLength: 128 }
const sourceVariant = (kind: string, fields: Record<string, unknown>) => ({ type: 'object', properties: { kind: { enum: [kind] }, ...fields }, required: ['kind', ...Object.keys(fields)], additionalProperties: false })
export const nativeCanvasImageSourceSchema = { oneOf: [sourceVariant('asset', { assetId: id }), sourceVariant('generation_artifact', { runId: id, artifactId: id }), sourceVariant('image_artifact', { artifactId: id }), sourceVariant('managed_input', { inputId: id }), sourceVariant('imported_result', { snapshotId: id, outputId: id })] }
export const nativeCanvasMaskEditFields = {
  workspaceItemId: id, workflowId: id, expectedGraphRevision: { type: 'integer', minimum: 0 },
  sourceNodeId: id, source: nativeCanvasImageSourceSchema, expectedSourceHash: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
  maskNodeId: id, maskSource: nativeCanvasImageSourceSchema, expectedMaskHash: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
  modelConfigId: id, prompt: { type: 'string', minLength: 1, maxLength: 32000 },
  position: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'], additionalProperties: false },
} as const
