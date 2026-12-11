import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type {
  AssetItem,
  WorkflowDocument,
  WorkflowEdgeBinding,
  WorkflowEmbeddedAsset,
  WorkflowNode,
  WorkflowOutputSelection,
} from '@hoodmagic/video-core'
import {
  compareWorkflowReferenceEdges,
  resolveArtifactPreview,
  resolveCanvasInputBinding,
  resolveWorkflowEdgeBinding,
} from '@hoodmagic/video-core'
import type { WorkflowNodeActions } from '../../../components/workflow/workflowNodeActionTypes'
import { textInputProcessingLabel, textInputPolicyForNode, textInputUnsupportedMessage } from '../../../components/workflow/textInputPresentation'
import { canvasNodeDisplayLabel } from '../../../workflow/canvasNodeDisplayLabel'
import { resolveGenerationImageArtifactPreview } from '../../../workflow/imageGenerationState'
import { resolveGenerationVideoArtifactPreview } from '../../../workflow/videoGenerationState'
import { isWorkflowFrameMode } from '@hoodmagic/video-core'
import { selectedCanvasFrameInputs } from './canvasFrameSources'
import {
  type ComposerImportedReferences,
  composerImportedReference,
  composerImportedReferenceKey,
} from './canvasComposerImportedReferences'

export type ComposerInput = Readonly<{
  id: string
  kind: 'Image' | 'Video' | 'Audio' | 'Text' | 'Document'
  label: string
  mode: 'follow_active' | 'pinned' | 'imported' | undefined
  previewUrl?: string
  role?: string
  unavailable?: string
  identity?: string
  metadata?: unknown
}>
export type ComposerInputContext = Partial<
  Pick<WorkflowNodeActions, 'imageGenerationViews' | 'videoGenerationViews' | 'textGenerationViews' | 'runsByNodeId'>
> & { textModelOptions?: WorkflowNodeActions['textModelOptions']; assets?: readonly AssetItem[]; audioGenerationViews?: ReadonlyMap<string, import('../../../../../shared/video').AudioGenerationNodeViewDto>; importedReferences?: ComposerImportedReferences }
export const primaryVideoComposerInput = (inputs: readonly ComposerInput[], node: Extract<WorkflowNode, {type:'video_generation'}>): ComposerInput | undefined => {
  const source = node.data.primarySource
  const identity = source?.kind === 'asset' ? `asset:${source.assetId}` : source?.kind === 'generation_artifact' ? `artifact:${source.runId}:${source.artifactId}` : source?.kind === 'video_task' ? `task:${source.taskId}` : undefined
  return inputs.find(input => identity ? input.identity === identity : input.id === `primary:${node.id}` || input.id === `source:${node.id}`)
    ?? (!source && !['edit', 'extend'].includes(node.data.generationMode ?? '') ? inputs.find(input => input.kind === 'Video') : undefined)
}
const kindFor = (node: WorkflowNode): ComposerInput['kind'] =>
  node.type === 'imported_result'
    ? ({ image: 'Image', video: 'Video', audio: 'Audio', text: 'Text' } as const)[node.data.mediaKind]
    : node.type.startsWith('image_')
    ? 'Image'
    : node.type.startsWith('video_')
      ? 'Video'
      : node.type.startsWith('audio_')
        ? 'Audio'
        : 'Text'
const safePreview = (url: string | undefined): string | undefined => {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    if (parsed.username || parsed.password || parsed.protocol === 'file:') return undefined
  } catch {
    return undefined
  }
  const locator = resolveArtifactPreview({ localUrl: url, remoteUrl: url })
  return locator.kind === 'url' ? locator.url : undefined
}

export type CanvasAudioVideoPreviewSelection = Readonly<{
  workflowId: string
  workspaceItemId: string
  nodeId: string
  inputId: string
  bindingKey: string
  label: string
  identity?: string
  failedUrl?: string
}>
const audioVideoPreviewBindingKey = (workflow: WorkflowDocument, nodeId: string, inputId: string): string | undefined => {
  const node = workflow.nodes.find((item) => item.id === nodeId)
  if (node?.type !== 'audio_generation' || node.data.audioIntent !== 'video_to_sound') return undefined
  const edge = workflow.edges.find((item) => item.id === inputId && item.targetNodeId === nodeId && item.sourceHandle === 'video' && item.targetHandle === 'referenceVideos')
  return edge ? JSON.stringify([edge.sourceNodeId, edge.sourceHandle, edge.targetNodeId, edge.targetHandle, edge.binding]) : undefined
}
export const captureCanvasAudioVideoPreview = (workflow: WorkflowDocument, nodeId: string, input: ComposerInput): CanvasAudioVideoPreviewSelection | undefined => {
  const bindingKey = audioVideoPreviewBindingKey(workflow, nodeId, input.id)
  if (input.kind !== 'Video' || !bindingKey) return undefined
  const edge = workflow.edges.find((item) => item.id === input.id)!
  const identity = input.identity ?? (edge.binding?.mode === 'asset' ? `asset:${edge.binding.assetId}` :
    edge.binding?.mode === 'pinned' ? `artifact:${edge.binding.runId}:${edge.binding.artifactId}` : undefined)
  return { workflowId: workflow.id, workspaceItemId: workflow.projectId, nodeId, inputId: input.id, bindingKey, label: input.label,
    ...(identity ? { identity } : {}) }
}
export const resolveCanvasAudioVideoPreview = (
  selected: CanvasAudioVideoPreviewSelection, workflow: WorkflowDocument, nodeId: string,
  inputs: readonly ComposerInput[], loading: boolean,
): Readonly<{ state: 'ready'; previewUrl: string }> | Readonly<{ state: 'loading' | 'changed' }> | Readonly<{ state: 'unavailable'; message?: string }> => {
  if (selected.workflowId !== workflow.id || selected.workspaceItemId !== workflow.projectId || selected.nodeId !== nodeId ||
    selected.bindingKey !== audioVideoPreviewBindingKey(workflow, nodeId, selected.inputId)) return { state: 'changed' }
  const input = inputs.find((item) => item.id === selected.inputId)
  if (input && selected.identity && input.identity && selected.identity !== input.identity) return { state: 'changed' }
  // An unavailable follow-active output has no clicked version to recover.
  if (!selected.identity) return { state: 'unavailable' }
  const previewUrl = input?.kind === 'Video' && input.identity === selected.identity && !input.unavailable ? safePreview(input.previewUrl) : undefined
  if (previewUrl && previewUrl !== selected.failedUrl) return { state: 'ready', previewUrl }
  if (loading && !selected.failedUrl) return { state: 'loading' }
  return { state: 'unavailable', ...(input?.unavailable ? { message: input.unavailable } : {}) }
}

export const composerInputsForNode = (
  workflow: WorkflowDocument,
  nodeId: string,
  language?: InterfaceLanguage,
  context?: ComposerInputContext,
): readonly ComposerInput[] => {
  const zh = language === 'zh'
  const missing = zh ? '来源尚无可用内容' : 'Source has no available content'
  const target = workflow.nodes.find((node) => node.id === nodeId)
  if (!target) return []
  if (target.type === 'video_generation' && isWorkflowFrameMode(target.data.generationMode) && target.data.frameInputs)
    return selectedCanvasFrameInputs(workflow, target, zh, context)
  const mode = target.type === 'video_generation' ? target.data.generationMode : undefined
  const result: ComposerInput[] = []
  if (target.type === 'text_generation') {
    const policy = textInputPolicyForNode(target, context?.textModelOptions)
    for (const attachment of target.data.attachments ?? []) {
      const document = attachment.kind === 'markdown' || attachment.kind === 'document'
      const kind = document ? 'Document' : attachment.kind === 'image' ? 'Image' : attachment.kind === 'video' ? 'Video' : 'Audio'
      const blocked = attachment.kind === 'markdown' || attachment.kind === 'document' ? false : attachment.kind === 'audio'
        ? attachment.processing.mode === 'native' ? policy.audio.mode !== 'native' : !context?.textModelOptions?.some(model => model.id === attachment.processing.transcriptionModelConfigId && model.inputPolicy?.audio.mode === 'native')
        : policy[attachment.kind].mode === 'blocked'
      result.push({
        id: `text-attachment:${attachment.kind}:${attachment.inputId}`,
        kind, label: attachment.name ?? (zh ? '图片' : 'Image'), mode: 'pinned',
        identity: `managed:${attachment.kind}:${attachment.contentIdentity}`,
        role: `${zh ? '本地上传' : 'Local upload'} · ${textInputProcessingLabel(attachment.kind, language ?? 'en', attachment.kind === 'audio' || attachment.kind === 'video' ? attachment.processing.mode : undefined)}`,
        ...(blocked && attachment.kind !== 'markdown' && attachment.kind !== 'document' ? { unavailable: textInputUnsupportedMessage(attachment.kind, language ?? 'en') } : {}),
        ...(attachment.kind === 'image' ? { previewUrl: `hoodmagic-image://generation-content/${attachment.inputId}`, metadata: { width: attachment.width, height: attachment.height } } : attachment.kind === 'video' || attachment.kind === 'audio' ? { metadata: { durationSeconds: attachment.durationSeconds } } : {}),
      })
    }
  }
  const viewFor = (id: string) =>
    context?.imageGenerationViews?.get(id) ??
    context?.videoGenerationViews?.get(id) ??
    context?.textGenerationViews?.get(id) ??
    context?.audioGenerationViews?.get(id)
  const allArtifacts = [
    ...(context?.imageGenerationViews?.values() ?? []),
    ...(context?.videoGenerationViews?.values() ?? []),
    ...(context?.textGenerationViews?.values() ?? []),
    ...(context?.audioGenerationViews?.values() ?? []),
  ].flatMap((view) => view.artifacts)
  const artifactItem = (artifact: GenerationArtifact | undefined) => {
    const locator =
      artifact?.mediaKind === 'image'
        ? resolveGenerationImageArtifactPreview(artifact)
        : artifact?.mediaKind === 'video'
          ? resolveGenerationVideoArtifactPreview(artifact)
          : undefined
    return {
      ...(locator?.kind === 'url' && safePreview(locator.url) ? { previewUrl: safePreview(locator.url)! } : {}),
      ...(!artifact ||
      artifact.availability !== 'available' ||
      (['image', 'video'].includes(artifact.mediaKind) && locator?.kind !== 'url')
        ? { unavailable: missing }
        : {}),
      ...(artifact ? { identity: `artifact:${artifact.runId}:${artifact.id}` } : {}),
      ...(artifact ? { metadata: { ...((typeof artifact.metadata?.videoInputMediaFacts === 'object' && artifact.metadata.videoInputMediaFacts !== null) ? artifact.metadata.videoInputMediaFacts : {}), ...artifact.metadata } } : {}),
    }
  }
  const assetItem = (asset: WorkflowEmbeddedAsset, kind: ComposerInput['kind']) => {
    const live = context?.assets?.find((item) => item.id === asset.assetId)
    const previewUrl = safePreview(asset.previewUrl ?? live?.url ?? asset.publicUrl ?? asset.assetUrl)
    return {
      kind:
        live && ['Image', 'Video', 'Audio'].includes(live.assetType) ? (live.assetType as ComposerInput['kind']) : kind,
      label: asset.name,
      identity: `asset:${asset.assetId}`,
      ...(live ? { metadata: { durationSeconds: live.videoInputMediaFacts?.durationSeconds, width: live.width ?? live.videoInputMediaFacts?.width, height: live.height ?? live.videoInputMediaFacts?.height } } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      ...(asset.status !== 'Active' || (live && live.status !== 'Active') ? { unavailable: missing } : {}),
    }
  }
  if ('sourceAsset' in target.data && target.data.sourceAsset) {
    const primary = target.type === 'video_generation' ? target.data.primarySource : undefined
    if (!primary || (primary.kind === 'asset' && primary.assetId === target.data.sourceAsset.assetId))
      result.push({
        id: `source:${target.id}`,
        mode: undefined,
        ...assetItem(
          target.data.sourceAsset,
          target.type === 'image_generation' || ['first_frame', 'last_frame', 'first_last_frame'].includes(mode ?? '')
            ? 'Image'
            : target.type === 'audio_generation'
              ? 'Audio'
              : 'Video',
        ),
        role:
          mode === 'first_frame' || mode === 'first_last_frame'
            ? zh
              ? '首帧'
              : 'First frame'
            : mode === 'last_frame'
              ? zh
                ? '尾帧'
                : 'Last frame'
              : zh
                ? target.type === 'image_generation'
                  ? '主图'
                  : '主视频'
                : 'Primary source',
      })
  }
  if (target.type === 'video_generation' && target.data.primarySource) {
    const source = target.data.primarySource
    const identity =
      source.kind === 'asset'
        ? `asset:${source.assetId}`
        : source.kind === 'generation_artifact'
          ? `artifact:${source.runId}:${source.artifactId}`
          : `task:${source.taskId}`
    if (!result.some((item) => item.identity === identity)) {
      const artifact =
        source.kind === 'generation_artifact'
          ? allArtifacts.find((item) => item.id === source.artifactId && item.runId === source.runId)
          : undefined
      const asset = source.kind === 'asset' ? context?.assets?.find((item) => item.id === source.assetId) : undefined
      // Node rendering has no library list. Imported originals already have Main-owned
      // locators in the graph; match the fixed identity, never merely the source node.
      const embedded = source.kind === 'asset' ? workflow.nodes.flatMap(node =>
        node.type === 'video_asset' ? [node.data] : 'sourceAsset' in node.data && node.data.sourceAsset ? [node.data.sourceAsset] : [],
      ).find(item => item.assetId === source.assetId && item.status === 'Active') : undefined
      const previewUrl = safePreview(asset?.url ?? embedded?.previewUrl ?? embedded?.assetUrl)
      result.push({
        id: `primary:${nodeId}`,
        kind: 'Video',
        label: asset?.name ?? (zh ? '主视频' : 'Primary video'),
        mode: 'pinned',
        role: zh ? '主视频' : 'Primary video',
        identity,
        ...(asset ? { metadata: { durationSeconds: asset.videoInputMediaFacts?.durationSeconds, width: asset.width ?? asset.videoInputMediaFacts?.width, height: asset.height ?? asset.videoInputMediaFacts?.height } } : {}),
        ...(artifact ? artifactItem(artifact) : previewUrl ? { previewUrl } : { unavailable: missing }),
      })
    }
  }
  if (target.type === 'video_generation') {
    for (const [index, asset] of [...(target.data.operationReferenceAssets ?? [])].sort((left, right) => (left.order ?? 0) - (right.order ?? 0)).entries()) {
      if (result.some((item) => item.identity === `asset:${asset.assetId}`) && !asset.role) continue
      const role = asset.role === 'first_frame' ? (zh ? '首帧' : 'First frame') :
        asset.role === 'last_frame' ? (zh ? '尾帧' : 'Last frame') : undefined
      result.push({ id: `reference:${asset.assetId}:${index}`, mode: undefined, ...assetItem(asset, asset.mediaType), ...(role ? { role } : {}) })
    }
    for (const [index, attachment] of (target.data.attachments ?? []).entries())
      result.push({
        id: `attachment:${index}`,
        kind: 'Document',
        mode: undefined,
        label:
          attachment.kind === 'web_link'
            ? zh
              ? '网页附件'
              : 'Web attachment'
            : (context?.assets?.find((asset) => asset.id === attachment.assetId)?.name ??
              (zh ? '文档附件' : 'Document attachment')),
        identity: attachment.kind === 'web_link' ? `web:${attachment.url}` : `document:${attachment.assetId}`,
      })
  }
  if (target.type === 'audio_generation' || target.type === 'image_generation') {
    const references = target.type === 'audio_generation' ? target.data.audioReferenceAssets ?? [] : target.data.imageReferenceAssets ?? []
    for (const [index, asset] of [...references].sort((left, right) => (left.order ?? 0) - (right.order ?? 0)).entries())
      result.push({ id: `reference:${asset.assetId}:${index}`, mode: 'pinned', ...assetItem(asset, asset.mediaType) })
  }
  const recipe = 'transferRecipe' in target.data ? target.data.transferRecipe : undefined
  for (const input of recipe?.inputs.filter(item => item.state !== 'retained') ?? []) {
    const kind = ({ image: 'Image', audio: 'Audio', video: 'Video', document: 'Document' } as const)[input.mediaKind]
    result.push({ id: `unresolved:${input.key}`, kind, mode: 'pinned',
      label: input.role === 'mask' ? (zh ? '蒙版' : 'Mask') : input.role === 'primary' ? (zh ? '原主视频' : 'Original primary video') :
        (zh ? '原参考素材' : 'Original reference'),
      unavailable: zh ? '输入未保留，请恢复或明确替换' : 'Input not retained; restore or explicitly replace it' })
  }
  if (target.type === 'image_generation') {
    for (const [index, input] of (target.data.invocationInputs ?? []).entries()) {
      const role = input.role === 'mask' ? (zh ? '蒙版' : 'Mask') : zh ? '编辑主图' : 'Edit source'
      const artifact =
        input.kind === 'generation_artifact'
          ? allArtifacts.find((item) => item.id === input.artifactId && item.runId === input.runId)
          : undefined
      const asset = input.kind === 'asset' ? context?.assets?.find((item) => item.id === input.assetId) : undefined
      const previewUrl =
        input.kind === 'legacy_artifact'
          ? safePreview(`hoodmagic-image://artifact/${input.legacyArtifactId}`)
          : input.kind === 'managed_input' &&
              /^[a-f0-9]{64}$/.test(input.inputId) &&
              input.contentHash === input.inputId &&
              input.contentIdentity === `sha256:${input.inputId}`
            ? // Existing Main protocol resolves and validates the managed input store.
              safePreview(`hoodmagic-image://generation-content/${input.inputId}`)
            : safePreview(asset?.url)
      const identity =
        input.kind === 'generation_artifact'
          ? `artifact:${input.runId}:${input.artifactId}`
          : input.kind === 'asset'
            ? `asset:${input.assetId}`
            : input.kind === 'legacy_artifact'
              ? `legacy:${input.legacyArtifactId}`
              : `managed:${input.inputId}`
      if (input.role !== 'mask' && result.some((item) => item.identity === identity)) continue
      result.push({
        id: `invocation:${index}`,
        kind: 'Image',
        mode: 'pinned',
        label: asset?.name ?? role,
        role,
        identity,
        ...(artifact
          ? artifactItem(artifact)
          : previewUrl
            ? { previewUrl }
            : { unavailable: zh ? '已绑定，预览不可用' : 'Bound input; preview unavailable' }),
      })
    }
  }
  let imageIndex = result.filter((item) => item.kind === 'Image').length
  for (const edge of workflow.edges
    .filter((edge) => edge.targetNodeId === nodeId)
    .sort(compareWorkflowReferenceEdges)) {
    if (edge.binding?.mode === 'storyboard_row' || edge.targetHandle === 'shotInput') continue
    const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
    const kind = source
      ? kindFor(source)
      : edge.targetHandle === 'referenceImages'
        ? 'Image'
        : edge.targetHandle === 'referenceVideos'
          ? 'Video'
          : edge.targetHandle === 'referenceAudios'
            ? 'Audio'
            : 'Text'
    let entry: ComposerInput = {
      id: edge.id,
      kind,
      label: source
        ? language
          ? canvasNodeDisplayLabel(source, language)
          : 'label' in source.data
            ? String(source.data.label)
            : kind
        : zh
          ? '缺失来源'
          : 'Missing source',
      mode: edge.binding?.mode === 'asset' ? 'pinned' : edge.binding?.mode,
    }
    if (!source) entry = { ...entry, unavailable: missing }
    else if (edge.binding?.mode === 'imported' || source.type === 'imported_result') {
      const history = context?.importedReferences
      const owned = history?.workflowId === workflow.id && history.workspaceItemId === workflow.projectId
      const resolved = composerImportedReference(workflow, edge, owned ? history.summaries : [])
      const key = resolved && composerImportedReferenceKey(resolved.reference)
      const projected = key && owned ? history.previews.get(key) : undefined
      const validPreview = resolved && projected &&
        projected.reference.snapshotId === resolved.reference.snapshotId &&
        projected.reference.outputId === resolved.reference.outputId &&
        projected.mediaKind === resolved.mediaKind
      const previewUrl = validPreview && projected.availability === 'available' ? safePreview(projected.mediaUrl) : undefined
      const available = validPreview && projected.availability === 'available' &&
        (resolved.mediaKind === 'text' ? Boolean(projected.text?.trim()) : Boolean(previewUrl))
      entry = {
        ...entry, mode: 'imported',
        ...(resolved ? { label: resolved.name, identity: `imported:${key}` } : {}),
        ...(available && previewUrl ? { previewUrl } : {}),
        ...(available && projected ? { metadata: { width: projected.width, height: projected.height, durationSeconds: projected.durationMs === undefined ? undefined : projected.durationMs / 1000 } } : {}),
        ...(!available ? { unavailable:
          !owned || history.loading ? (zh ? '导入预览读取中' : 'Loading imported preview') :
          history.error || (key && history.failed.has(key)) ? (zh ? '导入预览读取失败' : 'Imported preview failed') :
          !resolved || (projected && !validPreview) ? (zh ? '来源绑定无效或存在冲突' : 'Source binding is invalid or conflicting') :
          !projected ? (zh ? '导入预览读取中' : 'Loading imported preview') : missing,
        } : {}),
      }
    }
    else if (edge.binding?.mode === 'asset') {
      const asset = context?.assets?.find(item => item.id === (edge.binding?.mode === 'asset' ? edge.binding.assetId : ''))
      const previewUrl = safePreview(asset?.url)
      const audioEmbedded = target.type === 'audio_generation' && target.data.audioIntent === 'video_to_sound' &&
        context?.assets === undefined && source.type === 'video_asset' && source.data.status === 'Active' && !source.data.placeholder &&
        edge.sourceHandle === 'video' && edge.targetHandle === 'referenceVideos' && edge.binding.sourceNodeId === source.id &&
        source.data.assetId === edge.binding.assetId ? assetItem(source.data, kind) : undefined
      const embedded = target.type === 'text_generation' && (source.type === 'image_asset' || source.type === 'video_asset' || source.type === 'audio_asset') &&
        source.data.assetId === edge.binding.assetId ? assetItem(source.data, kind) : audioEmbedded?.previewUrl ? audioEmbedded : undefined
      entry = { ...entry, ...(embedded ?? {}), mode:'pinned', identity:`asset:${edge.binding.assetId}`, ...(asset ? { label:asset.name, metadata:asset.videoInputMediaFacts, ...(asset.status !== 'Active' ? { unavailable: missing } : {}) } : embedded ? {} : {unavailable:missing}), ...(previewUrl?{previewUrl}:{}) }
    }
    else if (source.type === 'image_asset' || source.type === 'video_asset' || source.type === 'audio_asset')
      entry = {
        ...entry,
        ...assetItem(source.data, kind),
        ...(source.data.placeholder ? { unavailable: missing } : {}),
      }
    else if (source.type === 'image_result' && 'snapshot' in source.data) {
      const previewUrl = safePreview(source.data.snapshot.fileUrl)
      entry = {
        ...entry,
        mode: 'pinned',
        identity: `legacy:${source.data.snapshot.id}`,
        ...(previewUrl ? { previewUrl } : { unavailable: missing }),
      }
    } else if (source.type === 'prompt') entry = { ...entry, label: source.data.text?.trim() || entry.label }
    else {
      const inputBinding = resolveCanvasInputBinding(workflow, edge)
      const binding: WorkflowEdgeBinding = inputBinding.ok
        ? inputBinding.binding
        : { mode: 'follow_active', sourceNodeId: source.id }
      const owner = binding.sourceNodeId
      const view = viewFor(owner)
      const selection = view?.selection
      const candidates = (view?.artifacts ?? []).map((artifact) => ({
        runId: artifact.runId,
        artifactId: artifact.id,
        outputIndex: artifact.outputIndex,
        status:
          view?.runs.find((run) => run.id === artifact.runId)?.status === 'succeeded'
            ? ('succeeded' as const)
            : ('failed' as const),
        acceptedAt: '',
        resolvable: artifact.availability === 'available',
        role: artifact.role,
      }))
      const active: WorkflowOutputSelection | undefined = selection
        ? {
            policy: selection.policy,
            availability: selection.availability === 'available' ? 'available' : 'missing',
            hasNewerVersion: false,
            ...(selection.runId ? { runId: selection.runId } : {}),
            ...(selection.artifactId ? { artifactId: selection.artifactId } : {}),
          }
        : undefined
      const chosen = inputBinding.ok ? resolveWorkflowEdgeBinding(binding, active, candidates) : undefined
      const artifact = chosen
        ? view?.artifacts.find((item) => item.id === chosen.artifactId && item.runId === chosen.runId)
        : undefined
      entry = { ...entry, ...artifactItem(artifact), mode: binding.mode === 'asset' ? 'pinned' : binding.mode }
      if (!inputBinding.ok)
        entry = { ...entry, unavailable: zh ? '来源绑定无效或存在冲突' : 'Source binding is invalid or conflicting' }
      if (artifact?.locator.kind === 'inline_text' && artifact.locator.text.trim())
        entry = { ...entry, label: artifact.locator.text.trim().slice(0, 100) }
      if (source.type === 'video_result') {
        const previewUrl =
          source.data.snapshot.availability === 'available'
            ? safePreview(source.data.snapshot.localFileUrl ?? source.data.snapshot.videoUrl)
            : undefined
        entry = {
          ...entry,
          mode: 'pinned',
          identity:
            source.data.source.kind === 'video_task'
              ? `task:${source.data.source.taskId}`
              : `run:${source.data.source.runId}`,
          ...(previewUrl ? { previewUrl } : {}),
          unavailable: zh ? '该来源暂不支持绑定' : 'This source cannot currently be bound',
        }
      }
    }
    // Mirror the compiler: keep each edge and remove only its compatible direct mirror.
    const directIndex = result.findIndex(
      (item) =>
        item.identity &&
        item.identity === entry.identity &&
        (((item.id.startsWith('source:') || item.id.startsWith('primary:')) && edge.inputRole !== 'last_frame') ||
          (item.id.startsWith('reference:') && !edge.inputRole)),
    )
    if (directIndex >= 0) {
      const direct = result[directIndex]!
      result.splice(directIndex, 1)
      if (direct.kind === 'Image') imageIndex--
      if (
        (direct.id.startsWith('source:') || direct.id.startsWith('primary:')) &&
        (mode === 'edit' || mode === 'extend')
      ) {
        entry = { ...entry, ...(direct.role ? { role: direct.role } : {}) }
        // Nodes lack the library projection used by composers. Keep the exact
        // embedded primary preview when its asset edge replaces that mirror.
        if (!context?.assets && edge.binding?.mode === 'asset' && direct.previewUrl &&
          !direct.unavailable && !entry.previewUrl) {
          const { unavailable: _unavailable, ...availableEntry } = entry
          entry = { ...availableEntry, previewUrl: direct.previewUrl, ...(direct.metadata ? { metadata: direct.metadata } : {}) }
        }
      }
    }
    const index = kind === 'Image' ? imageIndex++ : -1
    const frameMode = ['first_frame', 'first_last_frame', 'last_frame'].includes(mode ?? '')
    const role =
      edge.targetHandle === 'prompt'
        ? undefined
        : mode === 'text_only'
          ? zh
            ? '当前模式不使用'
            : 'Unused in this mode'
          : frameMode
            ? kind !== 'Image'
              ? zh
                ? '请处理多余素材'
                : 'Resolve extra material'
              : edge.inputRole
                ? edge.inputRole === 'first_frame'
                  ? zh
                    ? '首帧'
                    : 'First frame'
                  : zh
                    ? '尾帧'
                    : 'Last frame'
                : index > (mode === 'first_last_frame' ? 1 : 0)
                  ? zh
                    ? '请处理多余素材'
                    : 'Resolve extra material'
                  : mode === 'last_frame' || index === 1
                    ? zh
                      ? '尾帧'
                      : 'Last frame'
                    : zh
                      ? '首帧'
                      : 'First frame'
            : undefined
    if (target.type === 'text_generation') {
      const media = kind.toLowerCase() as 'image' | 'video' | 'audio' | 'text'
      const policy = textInputPolicyForNode(target, context?.textModelOptions)
      const sourceLabel = edge.binding?.mode === 'asset' ? zh ? '画板素材' : 'Canvas asset' : zh ? '画板' : 'Canvas'
      const processing = media === 'audio' ? target.data.audioContextProcessing : media === 'video' ? target.data.videoContextProcessing : undefined
      const blocked = media === 'audio' ? processing?.mode === 'native' ? policy.audio.mode !== 'native' : !context?.textModelOptions?.some(model => model.id === target.data.audioContextProcessing?.transcriptionModelConfigId && model.inputPolicy?.audio.mode === 'native') : media !== 'text' && policy[media].mode === 'blocked'
      result.push({ ...entry, role: `${sourceLabel} · ${textInputProcessingLabel(media, language ?? 'en', processing?.mode)}`, ...(blocked ? { unavailable: textInputUnsupportedMessage(media as 'image' | 'video' | 'audio', language ?? 'en') } : {}) })
    } else result.push(role ? { ...entry, role } : entry)
  }
  return result
}
