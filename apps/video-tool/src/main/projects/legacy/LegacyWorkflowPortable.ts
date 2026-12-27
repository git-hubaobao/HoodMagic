import {
  archiveUnsupportedWorkflowNode, type WorkflowDocument, type WorkflowEmbeddedAsset,
  type WorkflowImportedSelection, type WorkflowNode, type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import type { PortableProjectMaterial, PortableRuntimeBindingHint } from '../../../shared/workbench/portableProject'
import type { CreativeArchiveLibrary, CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import type { PortableProjectOriginal } from '../../workbench/projects/PortableProjectAssembly'
import { portableAssetUrl } from '../../workbench/projects/PortableProjectIdentityMap'
import type { ProjectWriteEntry } from '../../workbench/projects/ProjectContainerWriter'
import { isLegacyVideoArchive, LEGACY_VIDEO_ARCHIVE } from '../files/LegacyVideoArchive'
import { legacyProse, type LegacyHistory } from './LegacyHistory'
import type { LegacySource } from './legacyProjectPreflight'
import type { captureLegacySource } from './LegacySourceSnapshot'

type Frozen = Awaited<ReturnType<typeof captureLegacySource>>
type Original = Readonly<{
  filePath: string; sha256: string; sizeBytes: number; mimeType: string; contentId: string
  mediaKind: 'image' | 'video'; width?: number; height?: number; durationMs?: number
}>
type Version = {
  source: 'native' | 'image' | 'video'; id: string; runId: string; nodeId: string; createdAt: string; prompt: string
  selected?: string; pinned?: boolean
  outputs: { artifactId: string; index: number; role: string; primary: boolean; original: Original; outputId?: string }[]
}
const invalid = () => new Error('Legacy project contains unresolved history: workflow source or selection cannot be verified.')
const sha = (original: Original) => 'sha256:' + original.sha256
const content = ({ filePath: _private, mediaKind: _kind, ...facts }: Original) => ({ kind: 'managed' as const, ...facts })

/** Keep all versions, including candidates that are no longer selected. Portable
 * references never acquire the original local generation or submission identity. */
export function migrateLegacyWorkflow(workflow: WorkflowDocument, source: LegacySource, frozen: Frozen, history: LegacyHistory,
  identity: (kind: string, old: string) => string, idMap: Record<string, string>) {
  const { data } = source
  const lines: string[] = [], versions: Version[] = [], originals = new Map<string, PortableProjectOriginal>()
  const results: ImportedResultSnapshot[] = [], materials: PortableProjectMaterial[] = [], hints: PortableRuntimeBindingHint[] = []
  const names = new Map<string, string>()
  function keep(original: Original, name: string, createdAt: string) {
    const { filePath, contentId, sha256, mimeType, sizeBytes, mediaKind } = original
    if (!originals.has(contentId)) {
      originals.set(contentId, { filePath, content: { id: contentId, sha256, mimeType, sizeBytes,
        relativePath: 'blobs/' + contentId, contentKind: mediaKind, originalName: name, createdAt } })
      names.set(contentId, name)
    }
    return names.get(contentId)!
  }
  const assets = frozen.workflowMedia.assets.filter(a => a.workflowId === workflow.id)
  for (const { assetId, name, original } of assets) {
    const label = keep(original, name, workflow.createdAt)
    idMap['asset:' + assetId] = original.contentId
    materials.push({ id: assetId, name: label, mediaKind: original.mediaKind, content: content(original) })
  }
  for (const run of frozen.workflowMedia.runs.filter(r => r.workflowId === workflow.id)) {
    const outputs = run.outputs.flatMap(o => 'original' in o ? [o] : [])
    if (!outputs.length) {
      lines.push(run.nodeId + ' · ' + run.status + ' · ' + run.createdAt, run.prompt)
      for (const output of run.outputs) {
        if (!('text' in output)) throw invalid()
        lines.push((output.artifactId === run.selected ? '已选择 · ' : '') + output.text)
      }
    } else versions.push({ ...run, source: 'native', id: run.runId, outputs })
  }
  for (const image of history.images.filter(i => !i.chatId)) {
    const task = data.imageTasks.find(t => t.id === image.id), origin = task?.request.origin
    if (!task || origin?.kind !== 'workflow') throw invalid()
    if (origin.workflowId !== workflow.id) continue
    if (task.status !== 'succeeded' || !image.candidates.length || image.candidates.length !== task.result?.outputCount) throw invalid()
    const outputs = image.candidates.map(c => {
      const file = data.imageArtifacts.find(a => a.taskId === task.id && a.id === c.id)
      if (!file || file.contentHash !== c.sha256 || file.sizeBytes !== c.sizeBytes) throw invalid()
      return { artifactId: c.id, outputId: c.outputId, index: c.outputIndex, role: 'primary', primary: c.outputIndex === 0,
        original: { mediaKind: 'image' as const, filePath: file.filePath, sha256: c.sha256, sizeBytes: c.sizeBytes,
          contentId: c.sha256 + (file.mimeType === 'image/jpeg' ? '.jpg' : file.mimeType === 'image/webp' ? '.webp' : '.png'), mimeType: file.mimeType } }
    })
    versions.push({ source: 'image', id: task.id, nodeId: origin.nodeId, runId: origin.runId,
      createdAt: task.createdAt, prompt: image.prompt, outputs })
  }
  for (const video of frozen.videos.filter(v => v.workflowId === workflow.id)) {
    const task = data.tasks.find(t => t.id === video.id), origin = task?.origin
    if (!task?.localFilePath || origin?.kind !== 'workflow' || origin.workflowId !== workflow.id) throw invalid()
    versions.push({ source: 'video', id: task.id, nodeId: origin.nodeId, runId: origin.runId,
      createdAt: task.createdAt, prompt: legacyProse(task.prompt ?? task.request?.prompt ?? ''), outputs: [{
        artifactId: task.id, index: 0, role: 'primary', primary: true,
        original: { mediaKind: 'video', filePath: task.localFilePath, sha256: video.sha256, sizeBytes: video.sizeBytes,
          contentId: video.sha256 + '.mp4', mimeType: 'video/mp4' },
      }] })
  }
  const selections = new Map<string, WorkflowImportedSelection>()
  const references: { nodeId: string; runId: string; artifactId: string; snapshotId: string; outputId: string;
    original: Original; primary: boolean; source: string }[] = []
  for (const version of versions) {
    const { nodeId, runId, createdAt } = version
    const snapshotId = identity('snapshot-' + version.source, version.id)
    const node = workflow.nodes.find(n => n.id === nodeId)
    const active = node?.type === 'video_generation' || node?.type === 'image_generation' ? node.data : undefined
    const requested = active?.selection?.runId === runId ? active.selection.artifactId : undefined
    const selected = version.outputs.filter(o => version.selected === o.artifactId || requested === o.artifactId ||
      (active?.selectedRunId === runId && ('selectedOutputId' in active ? active.selectedOutputId === (o.outputId ?? o.artifactId) : o.primary)))
    if (selected.length > 1) throw invalid()
    lines.push('节点 ' + legacyProse(nodeId) + ' · ' + createdAt, version.prompt)
    let selectedOutputId: string | undefined
    const outputs = version.outputs.map(output => {
      const { original, artifactId, primary, index, role } = output
      const outputId = identity('output-' + version.source, artifactId)
      const assetId = identity('result-material', outputId)
      const reference = { snapshotId, outputId }
      references.push({ nodeId, runId, artifactId, original, primary, source: version.source, ...reference })
      const name = keep(original, '历史' + (original.mediaKind === 'image' ? '图片 ' : '视频 ') + original.sha256.slice(0, 12) + '.' + original.contentId.split('.')[1], createdAt)
      idMap[version.source + '-artifact:' + artifactId] = original.contentId
      if (selected[0] === output) {
        selectedOutputId = outputId
        if (selections.has(nodeId)) throw invalid()
        selections.set(nodeId, { ...reference, mode: version.pinned || active?.selection?.policy === 'pinned' ? 'pinned' : 'fallback' })
      }
      lines.push((selected[0] === output ? '已选择 · ' : '') + '候选 ' + (index + 1) + ' · ' + name + ' · ' + original.sha256)
      const record = { ...content(original), assetId }
      materials.push({ id: assetId, name, mediaKind: original.mediaKind, content: record, fromResult: reference })
      return { id: outputId, index, role, mediaKind: original.mediaKind, name, content: record }
    })
    results.push({ id: snapshotId, workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas', sourceNodeId: nodeId,
      name: '历史生成', mediaKind: outputs[0]!.mediaKind, outputs, createdAt, sourceSummary: { label: '历史画板', createdAt },
      ...(selectedOutputId ? { selectedOutputId } : {}) })
  }
  function ref(kind: string, runId: string | undefined, artifact: string | undefined, nodeId?: string, expected?: string) {
    const found = references.filter(r => (!runId || r.runId === runId) && (!artifact ? r.primary : r.artifactId === artifact) &&
      (!nodeId || r.nodeId === nodeId) && r.original.mediaKind === kind)
    const item = found[0]
    if (!item || found.length !== 1 || (expected && expected !== sha(item.original))) throw invalid()
    return { snapshotId: item.snapshotId, outputId: item.outputId }
  }
  function embedded(assetId: string, mediaKind: string): WorkflowEmbeddedAsset {
    const asset = assets.find(a => a.assetId === assetId)
    if (!asset || asset.original.mediaKind !== mediaKind) throw invalid()
    return { assetId, name: asset.name, assetUrl: portableAssetUrl(assetId), namespace: 'public', status: 'Active',
      width: asset.original.width, height: asset.original.height }
  }
  function frameInputs(node: WorkflowVideoGenerationNode) {
    if (!node.data.frameInputs) return undefined
    const slots = node.data.frameInputs.slots.map(slot => {
      const source = slot.source
      if (source.kind === 'imported') throw invalid()
      if (source.kind === 'asset') {
        const asset = assets.find(a => a.assetId === source.assetId)
        if (!asset || asset.original.mediaKind !== 'image' || (slot.contentIdentity && slot.contentIdentity !== sha(asset.original))) throw invalid()
        return { ...slot, contentIdentity: sha(asset.original) }
      }
      const imported = ref('image', source.runId, source.artifactId, slot.sourceNodeId, slot.contentIdentity)
      const original = references.find(r => r.outputId === imported.outputId)!.original
      return { ...slot, contentIdentity: sha(original), source: { kind: 'imported' as const, ...imported } }
    })
    return { version: 1 as const, slots }
  }
  const nodes = workflow.nodes.map((node): WorkflowNode => {
    if (node.type === 'prompt' || node.type === 'storyboard_source') return node
    if (node.type === 'image_asset' || node.type === 'video_asset') {
      if (node.materialOrigin || node.data.placeholder) throw invalid()
      return { ...node, data: embedded(node.data.assetId, node.type === 'image_asset' ? 'image' : 'video') }
    }
    if (node.type === 'video_result' || node.type === 'image_result') {
      const mediaKind = node.type === 'video_result' ? 'video' : 'image'
      const binding = 'binding' in node.data ? node.data.binding : undefined
      const origin = 'source' in node.data ? node.data.source : undefined
      if (origin && 'workflowId' in origin && origin.workflowId !== workflow.id) throw invalid()
      const reference = binding ? ref(mediaKind, binding.runId, binding.artifactId, binding.sourceNodeId) :
        ref(mediaKind, origin && 'runId' in origin ? origin.runId : undefined, origin && 'artifactId' in origin ? origin.artifactId :
          origin?.kind === 'video_task' ? origin.taskId : undefined)
      return { ...node, type: 'imported_result', data: { mediaKind, name: node.data.name, reference } }
    }
    if (node.type === 'text_generation') {
      const { modelConfigId, remoteConversationReceipt, documentGuard, output, ...data } = node.data
      if (data.attachments?.length) throw invalid()
      if (output) lines.push('节点 ' + node.id + ' · 历史正文', legacyProse(output))
      hints.push({ nodeId: node.id, mediaKind: 'text', requiredCapabilities: ['text-generation'] })
      return { ...node, data: { ...data, model: '', providerId: '' } }
    }
    if (node.type !== 'image_generation' && node.type !== 'video_generation') throw invalid()
    const importedSelection = selections.get(node.id)
    if ((node.data.selectedRunId || node.data.selection?.artifactId) && !importedSelection) throw invalid()
    const selection = importedSelection ? { importedSelection } : {}
    if (node.type === 'image_generation') {
      const { selectedRunId, selectedOutputId, selection: _old, ...data } = node.data
      if (data.invocationInputs?.length || data.imageEditorSource || data.imageReferenceAssets?.length || data.transferRecipe) throw invalid()
      hints.push({ nodeId: node.id, mediaKind: 'image', requiredCapabilities: ['image-generation'] })
      return { ...node, ...selection, data: { ...data, providerProfileId: '', modelConfigId: '',
        ...(data.sourceAsset ? { sourceAsset: embedded(data.sourceAsset.assetId, 'image') } : {}) } }
    }
    const { modelConfigId, model, provider, requiredCapability, selectedRunId, selection: _old, frameInputs: _frames, ...data } = node.data
    if (data.videoOperationDrafts || data.videoOperationSourceDrafts || data.primarySource || data.sourceAsset || data.transferRecipe ||
        data.operationReferenceAssets?.length || data.storyboardInput?.localDraft || data.storyboardInput?.overrides.configuration?.modelConfigId) throw invalid()
    if (data.generationMode === 'reference' || data.generationMode === 'edit') {
      if (_frames) throw invalid()
      hints.push({ nodeId: node.id, mediaKind: 'video', requiredCapabilities: [data.generationMode === 'edit' ? 'video-edit' : 'video-generation'] })
      return { ...node, ...selection, data }
    }
    const frames = frameInputs(node)
    const archived = archiveUnsupportedWorkflowNode({ ...node, ...selection, data: { ...data, prompt: data.prompt ?? '',
      ...(frames ? { frameInputs: frames } : {}) } }, LEGACY_VIDEO_ARCHIVE)
    if (!archived || !isLegacyVideoArchive(archived)) throw invalid()
    return archived
  })
  const edges = workflow.edges.map(edge => {
    if (edge.binding?.mode !== 'pinned') return edge
    const { sourceNodeId, runId, artifactId, contentIdentity, outputRole } = edge.binding
    return { ...edge, binding: { mode: 'imported' as const, sourceNodeId,
      ...ref(edge.sourceHandle, runId, artifactId, sourceNodeId, contentIdentity), ...(outputRole ? { outputRole } : {}) } }
  })
  return { nodes, edges, materials, results, hints, lines, originals: [...originals.values()] }
}

export function addWorkflowHistory(boards: ReturnType<typeof migrateLegacyWorkflow>[], entries: ProjectWriteEntry[],
  originals: CreativeArchivePayload['originals'][number][], media: CreativeArchiveLibrary['entries'][number][],
  identity: (kind: string, old: string) => string, addHistory: (key: string, title: string, text: string) => void) {
  for (const [index, board] of boards.entries()) {
    for (const { content, filePath } of board.originals) {
      const { id: contentId, sha256, mimeType, sizeBytes, originalName: name, createdAt, contentKind } = content
      if (originals.some(o => o.contentId === contentId)) continue
      const path = 'blobs/' + contentId
      originals.push({ contentId, path, mimeType, name, sha256, sizeBytes })
      entries.push({ path, sha256, sizeBytes, source: { kind: 'file', filePath } })
      media.push({ id: identity('workflow-entry', contentId), title: name, contentKind, revision: 1, createdAt,
        source: { kind: 'managed_file', fileId: contentId }, contentId, categories: [] })
    }
    if (board.lines.length) addHistory('workflow:' + index, '历史画板 ' + (index + 1), board.lines.join('\n'))
  }
}
