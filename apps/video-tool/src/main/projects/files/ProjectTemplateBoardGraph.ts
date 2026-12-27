import { randomUUID } from 'node:crypto'
import type { WorkflowEdge, WorkflowNode, WorkflowRecipeReferenceAsset } from '@hoodmagic/video-core'
import type { PortableExternalDependency, PortableProjectMaterial, PortableRuntimeBindingHint } from '../../../shared/workbench/portableProject'
import { portableAssetUrl } from '../../workbench/projects/PortableProjectIdentityMap'
import type { ProjectFileEdits } from './ProjectFileEdits'

type Media = PortableProjectMaterial['mediaKind']
type Generation = Extract<WorkflowNode, { type: `${string}_generation` }>
const labels = { image: '图片', video: '视频', audio: '音频', text: '文本' }

/** A capture is already portable, but may still contain private example data,
 * receipts and hidden versions. Construct new node data, never redact by spread. */
export class ProjectTemplateBoardGraph {
  readonly materials: PortableProjectMaterial[] = []
  readonly dependencies: PortableExternalDependency[] = []
  readonly hints: PortableRuntimeBindingHint[] = []
  private readonly assets = new Map<string, PortableProjectMaterial>()


  constructor(private readonly boardId: string, private readonly edits: ProjectFileEdits, private readonly validating = false) {}

  private slot(nodeId: string, slot: string, label: string) {
    const id = randomUUID()
    this.dependencies.push({ id, kind: 'missing_original', label, reason: '模板不含原件，请重新绑定。', references: [{ nodeId, slot }] })
    return id
  }

  private material(nodeId: string, field: string, mediaKind: Media, original?: string) {
    let material = original && this.assets.get(original)
    if (!material) {
      const name = `待补充${labels[mediaKind]}`
      const dependencyId = this.slot(nodeId, field, name)
      material = { id: this.validating && original ? original : randomUUID(), name, mediaKind, content: { kind: 'missing', dependencyId, label: name } }
      this.materials.push(material)
      if (original) this.assets.set(original, material)
    } else {
      if (material.mediaKind !== mediaKind || material.content.kind !== 'missing') throw new Error('project_template_material_kind_conflict')
      const { dependencyId } = material.content
      const index = this.dependencies.findIndex(d => d.id === dependencyId)
      const dependency = this.dependencies[index]!
      this.dependencies[index] = { ...dependency, references: [...dependency.references, { nodeId, slot: field }] }
    }
    return { assetId: material.id, assetUrl: portableAssetUrl(material.id), status: 'Unknown' as const, namespace: 'public' as const, name: material.name }
  }

  private references(nodeId: string, field: string, assets: readonly WorkflowRecipeReferenceAsset[]) {
    return assets.map(({ assetId, mediaType, role, order }, i) => ({
      ...this.material(nodeId, `${field}.${i}`, mediaType === 'Image' ? 'image' : mediaType === 'Audio' ? 'audio' : 'video', assetId),
      mediaType, ...(role ? { role } : {}), ...(order !== undefined ? { order } : {}),
    }))
  }

  private generation(node: Generation, owner = node.id): Generation {
    const { id, position, groupId } = node
    const base = { id, position: { x: position.x, y: position.y }, ...(groupId ? { groupId } : {}) }
    const mediaKind = node.type === 'text_generation' ? 'text' : node.type === 'image_generation' ? 'image' : node.type === 'audio_generation' ? 'audio' : 'video'
    const voice = node.type === 'audio_generation' && (node.data.audioIntent === 'speech' || !!node.data.voice || !!node.data.parameterState?.values.voiceId)
    this.hints.push({ nodeId: owner, mediaKind, requiredCapabilities: [`${mediaKind}-generation`], ...(voice ? { requiresVoiceBinding: true } : {}) })
    const heading = { label: `${labels[mediaKind]}生成`, prompt: '' }
    if ('transferRecipe' in node.data) node.data.transferRecipe?.inputs?.forEach((_, i) => this.slot(owner, `transfer.${i}`, '待补充输入'))
    switch (node.type) {
      case 'text_generation': {
        const { temperature, maxTokens, attachments } = node.data
        attachments?.forEach((_, i) => this.slot(owner, `attachments.${i}`, '待补充附件'))
        return { ...base, type: node.type, data: { ...heading, providerId: '', model: '', temperature, maxTokens } }
      }
      case 'image_generation': {
        const d = node.data
        d.invocationInputs?.forEach((input, i) => this.slot(owner, `invocationInputs.${i}`, input.role === 'mask' ? '待补充蒙版' : '待补充图片'))
        if (d.imageEditorSource && !d.invocationInputs?.length) this.slot(owner, 'imageEditorSource', '待补充编辑原图')
        return { ...base, type: node.type, data: { ...heading, providerProfileId: '', modelConfigId: '',
          size: d.size, quality: d.quality, outputFormat: d.outputFormat, count: d.count,
          ...(d.aspectRatio && d.resolutionTier ? { aspectRatio: d.aspectRatio, resolutionTier: d.resolutionTier } : {}),
          ...(d.functionMode ? { functionMode: d.functionMode } : {}),
          ...(d.sourceAsset ? { sourceAsset: this.material(owner, 'sourceAsset', 'image', d.sourceAsset.assetId) } : {}),
          ...(d.imageReferenceAssets ? { imageReferenceAssets: this.references(owner, 'imageReferenceAssets', d.imageReferenceAssets) } : {}),
        } }
      }
      case 'audio_generation': {
        const d = node.data
        return { ...base, type: node.type, data: { ...heading, providerId: '', model: '',
          ...(d.audioIntent ? { audioIntent: d.audioIntent } : {}),
          ...(d.sourceAsset ? { sourceAsset: this.material(owner, 'sourceAsset', 'audio', d.sourceAsset.assetId) } : {}),
          ...(d.audioReferenceAssets ? { audioReferenceAssets: this.references(owner, 'audioReferenceAssets', d.audioReferenceAssets) } : {}),
        } }
      }
      case 'video_generation': {
        const d = node.data, shot = d.storyboardInput
        if ((d.generationMode !== 'edit' && d.generationMode !== 'reference') || d.frameInputs?.slots.length ||
          (d.functionMode && d.functionMode !== (d.generationMode === 'edit' ? 'video_editor' : 'generate')))
          throw new Error('project_template_legacy_video_requires_review')
        if (shot?.retainedSnapshotId) this.slot(owner, 'storyboardInput', '请重新选择分镜行')
        if (d.primarySource) this.slot(owner, 'primarySource', '待补充视频源')
        if (d.annotationDocument) this.slot(owner, 'annotationDocument', '待补充视频标注')
        d.frameInputs?.slots.forEach(frame => this.slot(owner, frame.role, frame.role === 'first_frame' ? '待补充首帧' : '待补充尾帧'))
        if (d.officialRegistrations?.length || d.providerResources?.length) this.slot(owner, 'resources', '请重新绑定资源')
        return { ...base, type: node.type, data: { ...heading, resolution: d.resolution, ratio: d.ratio, duration: d.duration,
          generateAudio: d.generateAudio, enableWebSearch: false, watermark: d.watermark, returnLastFrame: d.returnLastFrame,
          ...(d.functionMode ? { functionMode: d.functionMode } : {}), ...(d.generationMode ? { generationMode: d.generationMode } : {}),
          ...(d.sourceAsset ? { sourceAsset: this.material(owner, 'sourceAsset', 'video', d.sourceAsset.assetId) } : {}),
          ...(d.operationReferenceAssets ? { operationReferenceAssets: this.references(owner, 'operationReferenceAssets', d.operationReferenceAssets) } : {}),
          ...(shot?.source ? { storyboardInput: { bindingPolicyVersion: 1, overrides: {}, source: { bookId: shot.source.bookId, rowId: shot.source.rowId } } } : {}),
        } }
      }
    }
  }

  nodes(source: readonly WorkflowNode[]): WorkflowNode[] {
    const nodes = source.map(n => this.node(n))
    // Hidden origin edges may point forward to an asset later in the graph.
    return nodes.map((node, i) => {
      if (!('materialOrigin' in node) || !node.materialOrigin) return node
      const original = source[i]!
      if (!('materialOrigin' in original) || !original.materialOrigin) throw new Error('project_template_material_origin_invalid')
      return { ...node, materialOrigin: { node: node.materialOrigin.node, incomingEdges: original.materialOrigin.incomingEdges.map(e => this.edge(e)) } }
    })
  }

  private node(node: WorkflowNode): WorkflowNode {
    const { id, position, groupId } = node
    const base = { id, position: { x: position.x, y: position.y }, ...(groupId ? { groupId } : {}) }
    switch (node.type) {
      case 'prompt': return { ...base, type: 'prompt', data: { label: this.validating && node.data.label === '待补充文本' ? '待补充文本' : '提示词', text: '' } }
      case 'text_generation': case 'image_generation': case 'audio_generation': case 'video_generation': return this.generation(node)
      case 'director_stage': case 'director_scene': case 'animation_source': return { ...base, type: node.type, data: {
        documentId: node.data.documentId, label: node.type !== 'animation_source' ? '导演场景' : '动画原件', sourceRevision: 1,
      } }
      case 'storyboard_source': return { ...base, type: node.type, data: { bookId: node.data.bookId, rowScope: node.data.rowScope.kind === 'all' ? { kind: 'all' } : { kind: 'selected', rowIds: [...node.data.rowScope.rowIds] } } }
      case 'local_media_recipe': return { ...base, type: node.type, data: { name: '媒体处理', recipe: node.data.recipe } }
      case 'edit_sequence': {
        const matching = this.edits.projects.filter(p => p.canvas?.workflowOwnerId === this.boardId && p.canvas.nodeId === id)
        const current = matching[0]
        if (matching.length !== 1 || !current || current.id !== node.data.editProjectId || current.canvas?.legacySequenceRevision !== 0 ||
            current.sequence.revision !== 0 || current.sequence.tracks.some(t => t.clips.length)) throw new Error('project_template_edit_shell_missing_or_not_empty')
        const tracks = current.sequence.tracks.map(({ kind }, index) => ({ id: this.validating ? node.data.sequence.tracks[index]!.id : `track-${index + 1}`, kind, clips: [] }))
        if (node.data.sequence.tracks.some(t => t.clips.length)) this.slot(id, 'sequence', '待补充剪辑素材')
        return { ...base, type: node.type, data: { name: '剪辑', editProjectId: current.id,
          sequence: { id: this.validating ? node.data.sequence.id : `sequence-${randomUUID()}`, revision: 0, tracks } } }
      }
      case 'imported_result': case 'image_result': case 'video_result': case 'audio_result':
      case 'image_asset': case 'video_asset': case 'audio_asset': {
        const media = node.type === 'imported_result' ? node.data.mediaKind :
          node.type === 'image_asset' || node.type === 'image_result' ? 'image' : node.type === 'video_asset' || node.type === 'video_result' ? 'video' : 'audio'
        if (media === 'text') {
          this.slot(id, 'text', '待补充文本')
          return { ...base, type: 'prompt', data: { label: '待补充文本', text: '' } }
        }
        const data = this.material(id, 'asset', media, 'assetId' in node.data ? node.data.assetId : undefined)

        const type = media === 'image' ? 'image_asset' : media === 'video' ? 'video_asset' : 'audio_asset'
        if ('materialOrigin' in node && node.materialOrigin) {
          const origin = this.generation(node.materialOrigin.node, id)
          if (origin.type === 'text_generation') throw new Error('project_template_material_origin_invalid')
          return { ...base, type, data, materialOrigin: { node: origin, incomingEdges: [] } }
        }
        return { ...base, type, data }
      }
      default: throw new Error(`project_template_unsupported_node: ${node.type}`)
    }
  }

  edge(edge: WorkflowEdge): WorkflowEdge {
    const { id, sourceNodeId, sourceHandle, targetNodeId, targetHandle, order, inputRole, binding } = edge
    const connection = { id, sourceNodeId, sourceHandle, targetNodeId, targetHandle, order, ...(inputRole ? { inputRole } : {}) }
    if (!binding) return connection
    if (binding.sourceNodeId !== sourceNodeId) throw new Error('project_template_edge_owner_mismatch')
    if (binding.mode === 'storyboard_row') return { ...connection, binding: {
      mode: 'storyboard_row', sourceNodeId, bookId: binding.bookId, rowId: binding.rowId, policy: 'follow_latest',
    } }
    const role = binding.outputRole ? { outputRole: binding.outputRole } : {}
    if (binding.mode === 'asset') {
      const assetId = this.assets.get(binding.assetId)?.id
      if (!assetId) throw new Error('project_template_edge_asset_missing')
      return { ...connection, binding: { mode: 'asset', sourceNodeId, assetId, ...role } }
    }
    // Never leave a pin to an example run in a fresh graph.
    return { ...connection, binding: { mode: 'follow_active', sourceNodeId, ...role } }
  }
}
