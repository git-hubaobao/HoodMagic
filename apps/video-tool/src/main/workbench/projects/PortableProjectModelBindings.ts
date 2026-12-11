import type { VideoToolData } from '@hoodmagic/storage'
import { validateWorkflowArchiveDocument } from '@hoodmagic/video-core'
import { getVideoOperationAvailability, type WorkflowDocument, type WorkflowImageGenerationNode, type WorkflowNode } from '@hoodmagic/video-core'
import type { PortableRuntimeBindingHint } from '../../../shared/workbench/portableProject'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import { mainImageAdapterContract } from '../../media/imageSizingCapabilities'
import { audioIntentForAdapter, isAudioAdapterId } from '../../features/generation/audio/AudioProviderAdapter'

// Exact reviewed identities only. Do not strip arbitrary model suffixes: a suffix
// can identify a different product, and fast/mini remain distinct.
const names: Readonly<Record<string, string>> = {
  'doubao-seedance-2-0-260128': 'Doubao-Seedance-2.0',
  'doubao-seedance-2-0-fast-260128': 'Doubao-Seedance-2.0-fast',
  'doubao-seedance-2-0-mini-260615': 'Doubao-Seedance-2.0-mini',
  'doubao-seedance-2-5-260628': 'Doubao-Seedance-2.5',
  'doubao-seedream-5-0-pro-260628': 'Doubao-Seedream-5.0-pro',
}
export const portableStandardModelName = (upstream: string): string => names[upstream] ?? upstream

const standardLabel = (value: string | undefined): string | undefined => {
  const raw = value?.trim()
  return raw && !/^(?:model_|[a-f0-9]{32,})/iu.test(raw) ? portableStandardModelName(raw) : undefined
}

export function portableModelHint(node: WorkflowNode, data: VideoToolData, fallback?: PortableRuntimeBindingHint): PortableRuntimeBindingHint | undefined {
  if (!['text_generation', 'image_generation', 'video_generation', 'audio_generation'].includes(node.type)) return undefined
  const mediaKind = node.type.replace('_generation', '') as PortableRuntimeBindingHint['mediaKind']
  const info = node.data as Record<string, unknown>
  const id = typeof info.modelConfigId === 'string' ? info.modelConfigId : ''
  const configured = data.providerConfigurationV5?.mediaModelConfigs.find(model => model.id === id && model.mediaKind === mediaKind)
  const legacy = data.mediaProviderProfiles.flatMap(profile => profile.modelConfigs).find(model => model.id === id && model.mediaKind === mediaKind)
  const retired = data.providerConfigurationV5?.retiredModelBindings.find(model => model.modelConfigId === id)
  const retiredIdentity = Boolean(retired || fallback?.requiredCapabilities.includes('model-retired') ||
    info.provider === 'moyu' || info.provider === 'hoodmagic' ||
    typeof info.adapterId === 'string' && (info.adapterId.startsWith('moyu.') || info.adapterId === 'hoodmagic.seedance'))
  // A verified imported name survives an unbound destination. A current local
  // binding takes precedence, while an old display alias cannot replace it.
  const standard = standardLabel(configured?.upstreamModel ?? legacy?.upstreamModel ?? retired?.sourceModel?.upstreamModel) ??
    (fallback?.nodeId === node.id && fallback.mediaKind === mediaKind ? standardLabel(fallback.modelLabel) : undefined) ??
    standardLabel(typeof info.model === 'string' ? info.model : undefined)
  const operation = node.type === 'video_generation'
    ? node.data.functionMode === 'video_editor' || node.data.generationMode === 'edit' ? 'video-edit'
      : node.data.functionMode === 'video_extender' || node.data.generationMode === 'extend' ? 'video-extend' : 'video-generation'
    : node.type === 'image_generation' && node.data.functionMode === 'image_editor' ? 'image-edit'
      : node.type === 'audio_generation' ? `audio-${node.data.audioIntent ?? 'speech'}` : `${mediaKind}-generation`
  return { nodeId: node.id, mediaKind, requiredCapabilities: [operation, ...(retiredIdentity ? ['model-retired'] : [])], ...(standard ? { modelLabel: standard } : {}) }
}

/** Mirror explicit edges once; distinct fixed edge inputs retain their slots. */
function imageInputRequirements(workflow: WorkflowDocument, node: WorkflowImageGenerationNode): { count: number; reference: boolean; mask: boolean } {
  const edges = workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.sourceHandle === 'image' && edge.targetHandle === 'referenceImages')
  const edgeIdentities = new Set(edges.flatMap(edge => {
    if (edge.binding?.mode === 'asset') return [`asset:${edge.binding.assetId}`]
    if (edge.binding?.mode === 'pinned') return [`artifact:${edge.binding.runId}:${edge.binding.artifactId}`]
    if (edge.binding?.mode === 'imported') return []
    const source = workflow.nodes.find(item => item.id === edge.sourceNodeId)
    return source?.type === 'image_asset' ? [`asset:${source.data.assetId}`] : []
  }))
  const direct = new Set<string>()
  const add = (key: string) => { if (!edgeIdentities.has(key)) direct.add(key) }
  if (node.data.sourceAsset) add(`asset:${node.data.sourceAsset.assetId}`)
  for (const asset of node.data.imageReferenceAssets ?? []) if (asset.mediaType === 'Image') add(`asset:${asset.assetId}`)
  for (const input of node.data.invocationInputs ?? []) {
    if (input.role !== 'image') continue
    if (input.kind === 'asset') add(`asset:${input.assetId}`)
    else if (input.kind === 'generation_artifact') add(`artifact:${input.runId}:${input.artifactId}`)
    else if (input.kind === 'legacy_artifact') add(`legacy:${input.legacyArtifactId}`)
    else add(`input:${input.inputId}`)
  }
  const count = edges.length + direct.size
  const mask = Boolean(node.data.invocationInputs?.some(input => input.role === 'mask'))
  return { count, mask, reference: count > 0 || mask || node.data.functionMode === 'image_editor' }
}

/** Viewing/importing is unconditional; only a unique compatible local model binds. */
export function restorePortableModelBindings(workflow: WorkflowDocument, hints: readonly PortableRuntimeBindingHint[], catalog?: ProviderConfigurationV5RuntimeCatalogPublicDto): WorkflowDocument {
  if (!catalog) return workflow
  return { ...workflow, nodes: workflow.nodes.map(node => {
    const accept = (candidate: WorkflowNode): WorkflowNode =>
      validateWorkflowArchiveDocument({ ...workflow, nodes: [candidate], edges: [], archivedEdges: [], groups: [] }).ok ? candidate : node
    try {
    const hint = hints.find(item => item.nodeId === node.id)
    if (hint?.requiredCapabilities.includes('model-retired') ||
      (node.data as Record<string, unknown>).provider === 'moyu' || (node.data as Record<string, unknown>).provider === 'hoodmagic') return node
    if (!hint?.modelLabel || !['text_generation', 'image_generation', 'video_generation', 'audio_generation'].includes(node.type) ||
      hint.mediaKind !== node.type.replace('_generation', '')) return node
    const imageInputs = node.type === 'image_generation' ? imageInputRequirements(workflow, node) : undefined
    const candidates = catalog.mediaModelConfigs.filter(model => {
      if (!model.enabled || model.buildStatus.state !== 'supported' || model.mediaKind !== hint.mediaKind ||
        portableStandardModelName(model.upstreamModel).toLowerCase() !== hint.modelLabel!.toLowerCase()) return false
      const connection = catalog.providerConnections.find(item => item.id === model.providerConnectionId && item.enabled)
      if (!connection || !catalog.providerProfiles.some(item => item.id === connection.providerProfileId && item.enabled)) return false
      if (node.type === 'video_generation') return getVideoOperationAvailability(model.upstreamModel, node.data.generationMode ?? (node.data.functionMode === 'video_editor' ? 'edit' : node.data.functionMode === 'video_extender' ? 'extend' : 'reference')) === 'ready'
      if (node.type === 'image_generation' && imageInputs) {
        const contract = mainImageAdapterContract(model.adapterId, model.upstreamModel)
        if (!contract) return false
        if (imageInputs.reference && (!contract.supportsReferenceImage || model.capabilityValues.referenceImage !== true ||
          imageInputs.count > contract.maxReferenceImages)) return false
        if (imageInputs.mask && (!contract.supportsMaskedEdit || model.capabilityValues.maskedEdit !== true)) return false
        return imageInputs.reference || model.capabilityValues.textToImage === true
      }
      if (node.type === 'audio_generation') return isAudioAdapterId(model.adapterId) && audioIntentForAdapter(model.adapterId) === (node.data.audioIntent ?? 'speech')
      return true
    })
    if (candidates.length !== 1) return node
    const model = candidates[0]!, connection = catalog.providerConnections.find(item => item.id === model.providerConnectionId)!
    if (node.type === 'image_generation') return accept({ ...node, data: { ...node.data, modelConfigId: model.id, providerProfileId: connection.providerProfileId } })
    if (node.type === 'video_generation') {
      // Bind the provider/model pair atomically from the reviewed adapter identity.
      // Display labels and connection profile IDs are not provider identities.
      const provider = model.adapterId === 'volcengine.seedance' ? 'volcengine'
        : model.adapterId === 'minimax.h3' ? 'minimax'
          : model.adapterId === 'bailian.wan' ? 'bailian' : undefined
      return provider ? accept({ ...node, data: { ...node.data, modelConfigId: model.id, provider, model: model.upstreamModel } }) : node
    }
    if (node.type === 'text_generation') return accept({ ...node, data: { ...node.data, modelConfigId: model.id, providerId: connection.providerProfileId, model: model.upstreamModel } })
    if (node.type === 'audio_generation') return accept({ ...node, data: { ...node.data, modelConfigId: model.id, providerId: connection.providerProfileId, model: model.upstreamModel } })
    return node
    } catch { return node } // Pure local rebinding never blocks archival publication.
  }) }
}
