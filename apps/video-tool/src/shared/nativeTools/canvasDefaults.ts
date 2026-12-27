import { isWorkflowFrameMode } from '@hoodmagic/video-core'
import type { ImageCreationPreferences } from '../imageCreationPreferences'
import type {
  WorkflowAudioGenerationNode,
  WorkflowImageGenerationNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { ProviderRuntimeCatalogPublicDto, RendererGenerationRuntimeModelDto } from '../providerConfigurationV5Contracts'

export type CanvasVideoPreferences = Readonly<Pick<WorkflowVideoGenerationNode['data'], 'resolution' | 'ratio' | 'duration' | 'generateAudio' | 'enableWebSearch'>>
export const nativeCanvasVideoPreferences: CanvasVideoPreferences = Object.freeze({ resolution: '720p', ratio: 'adaptive', duration: 5, generateAudio: false, enableWebSearch: false })
export type CanvasImageDefaults = Readonly<Pick<WorkflowImageGenerationNode['data'], 'providerProfileId' | 'modelConfigId' | 'size' | 'quality' | 'outputFormat' | 'count' | 'aspectRatio' | 'resolutionTier' | 'functionMode'>>
export type CanvasAudioDefaults = Readonly<{
  modelConfigId: string
  providerId: string
  model: string
  parameterState?: WorkflowAudioGenerationNode['data']['parameterState']
  voice?: string
  responseFormat?: NonNullable<WorkflowAudioGenerationNode['data']['responseFormat']>
  speed?: number
}>
export type CanvasTextDefaults = Readonly<{ modelConfigId: string; providerId: string; model: string }>
export type CanvasVideoDefaults = Readonly<{
  modelConfigId: string
  model?: string
  resolution: WorkflowVideoGenerationNode['data']['resolution']
  ratio: WorkflowVideoGenerationNode['data']['ratio']
  duration: number
  generateAudio: boolean
  enableWebSearch: boolean
  watermark?: boolean
  returnLastFrame?: boolean
  functionMode?: 'generate' | 'video_editor' | 'video_extender'
  generationMode?: WorkflowVideoGenerationNode['data']['generationMode']
  primarySource?: WorkflowVideoGenerationNode['data']['primarySource']
  primarySourceNodeId?: WorkflowVideoGenerationNode['data']['primarySourceNodeId']
  sourceAsset?: WorkflowVideoGenerationNode['data']['sourceAsset']
  outputFormat?: WorkflowVideoGenerationNode['data']['outputFormat']
}>

/** This is a projection of Main-reviewed readiness, never model-name inference. */
export function readyCanvasModel(catalog: ProviderRuntimeCatalogPublicDto, kind: RendererGenerationRuntimeModelDto['mediaKind'], requestedId?: string, surface: 'chat' | 'canvas' = 'canvas'): RendererGenerationRuntimeModelDto | undefined {
  const selected = requestedId ?? catalog.defaults[kind]
  return catalog.models.find(model => model.modelConfigId === selected && model.mediaKind === kind && model.readiness === 'ready' && model.surfaces[surface] === 'ready')
}

/** An unconfigured value is an editable draft shape, never an executable model choice. */
export function canvasImageDefaults(catalog: ProviderRuntimeCatalogPublicDto, requestedId?: string, surface: 'chat' | 'canvas' = 'canvas', preferences?: ImageCreationPreferences): CanvasImageDefaults {
  const selected = readyCanvasModel(catalog, 'image', requestedId, surface)
  if (selected?.mediaKind !== 'image') return { providerProfileId: '', modelConfigId: '', size: '1024x1024', aspectRatio: 'smart', resolutionTier: '2k', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'generate' }
  const capabilities = selected.capabilities
  const preferred = preferences && capabilities.sizeSelections?.find(selection =>
    selection.available && selection.aspectRatio === preferences.imageAspect && selection.resolutionTier === preferences.imageResolution &&
    selection.size && capabilities.supportedSizes.includes(selection.size))
  const size = preferred?.size ?? [capabilities.defaultSize2k, capabilities.defaultSize4k, ...capabilities.supportedSizes].find(value => value !== undefined && capabilities.supportedSizes.includes(value))
  if (!size || capabilities.supportedQualities.length === 0 || capabilities.supportedFormats.length === 0 || capabilities.maxOutputCount < 1) return { providerProfileId: '', modelConfigId: '', size: '1024x1024', aspectRatio: 'smart', resolutionTier: '2k', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'generate' }
  const smartSelection = capabilities.sizeSelections?.find(selection => selection.available && selection.aspectRatio === 'smart' && selection.size === size)
  const longestSide = Math.max(...size.split(/[x×]/i).map(Number))
  return {
    providerProfileId: '', modelConfigId: selected.modelConfigId, size,
    aspectRatio: preferred?.aspectRatio ?? smartSelection?.aspectRatio ?? 'smart',
    resolutionTier: preferred?.resolutionTier ?? smartSelection?.resolutionTier ?? (longestSide > 2048 ? '4k' : '2k'),
    quality: capabilities.supportedQualities.includes('auto') ? 'auto' : capabilities.supportedQualities[0]!,
    outputFormat: capabilities.supportedFormats.includes('png') ? 'png' : capabilities.supportedFormats[0]!,
    count: 1, functionMode: 'generate',
  }
}

export function canvasVideoDefaults(catalog: ProviderRuntimeCatalogPublicDto, preferences: CanvasVideoPreferences = nativeCanvasVideoPreferences, requestedId?: string, surface: 'chat' | 'canvas' = 'canvas'): CanvasVideoDefaults {
  const selected = readyCanvasModel(catalog, 'video', requestedId, surface)
  const caps = selected?.mediaKind === 'video' ? selected.capabilities : undefined
  return {
    modelConfigId: selected?.modelConfigId ?? '',
    resolution: caps?.supportedResolutions.includes(preferences.resolution) ? preferences.resolution : caps?.supportedResolutions[0] ?? preferences.resolution,
    ratio: caps?.supportedRatios.includes(preferences.ratio) ? preferences.ratio : caps?.supportedRatios[0] ?? preferences.ratio,
    duration: Math.max(caps?.durationMin ?? preferences.duration, Math.min(caps?.durationMax ?? preferences.duration, preferences.duration)),
    generateAudio: caps ? caps.supportsAudio && preferences.generateAudio : preferences.generateAudio,
    enableWebSearch: caps ? caps.supportsWebSearch && preferences.enableWebSearch : preferences.enableWebSearch,
    watermark: false, returnLastFrame: false,
  }
}

export function canvasAudioDefaults(catalog: ProviderRuntimeCatalogPublicDto, requestedId?: string): CanvasAudioDefaults | undefined {
  const options = catalog.models.filter((model): model is Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'audio' }> => model.mediaKind === 'audio' && model.readiness === 'ready' && model.surfaces.canvas === 'ready' && model.capabilities.audioIntent === 'speech' && model.capabilities.maxInputChars > 0)
  const selected = requestedId === undefined
    ? options.find(model => model.modelConfigId === catalog.defaults.speech) ?? [...options].sort((a, b) => a.modelConfigId.localeCompare(b.modelConfigId))[0]
    : options.find(model => model.modelConfigId === requestedId)
  if (!selected) return undefined
  return {
    modelConfigId: selected.modelConfigId, providerId: '', model: selected.display.modelLabel,
    parameterState: { schemaId: selected.capabilities.parameterSchema?.schemaId ?? selected.modelConfigId, values: Object.fromEntries((selected.capabilities.parameterSchema?.controls ?? []).map(control => [control.key, control.defaultValue])) },
  }
}

export function canvasTextDefaults(catalog: ProviderRuntimeCatalogPublicDto, requestedId?: string): CanvasTextDefaults {
  const selected = readyCanvasModel(catalog, 'text', requestedId)
  return { modelConfigId: selected?.modelConfigId ?? '', providerId: '', model: selected?.display.modelLabel ?? '' }
}

/** Shared native data construction keeps human and Agent defaults identical. */
export function canvasImageData(defaults: CanvasImageDefaults, prompt = ''): WorkflowImageGenerationNode['data'] {
  return { label: 'Image', labelMode: 'default', prompt, ...structuredClone(defaults), providerProfileId: defaults.providerProfileId.trim(), modelConfigId: defaults.modelConfigId.trim() }
}
export function canvasVideoData(defaults: CanvasVideoDefaults, prompt = ''): WorkflowVideoGenerationNode['data'] {
  const generationMode = defaults.generationMode ?? 'reference'
  return {
    label: 'Video', labelMode: 'default', prompt, generationMode,
    // Main treats even an empty frame binding as a legacy frame constraint.
    ...(isWorkflowFrameMode(generationMode) ? { frameInputs: { version: 1 as const, slots: [] } } : {}),
    modelConfigId: defaults.modelConfigId.trim(), ...(defaults.model?.trim() ? { model: defaults.model.trim() } : {}),
    resolution: defaults.resolution, ratio: defaults.ratio, duration: defaults.duration,
    generateAudio: defaults.generateAudio, enableWebSearch: defaults.enableWebSearch,
    watermark: defaults.watermark ?? false, returnLastFrame: defaults.returnLastFrame ?? false,
    ...(defaults.functionMode ? { functionMode: defaults.functionMode } : {}),
    ...(defaults.primarySource ? { primarySource: structuredClone(defaults.primarySource) } : {}),
    ...(defaults.primarySourceNodeId ? { primarySourceNodeId: defaults.primarySourceNodeId } : {}),
    ...(defaults.sourceAsset ? { sourceAsset: structuredClone(defaults.sourceAsset) } : {}),
    ...(defaults.outputFormat ? { outputFormat: defaults.outputFormat } : {}),
  }
}
export function canvasAudioData(defaults: CanvasAudioDefaults, prompt = ''): WorkflowAudioGenerationNode['data'] {
  return {
    label: 'Audio', labelMode: 'default', prompt, audioIntent: 'speech', modelConfigId: defaults.modelConfigId.trim(),
    providerId: defaults.providerId, model: defaults.model,
    ...(defaults.parameterState === undefined ? {} : { parameterState: structuredClone(defaults.parameterState) }),
    ...(defaults.voice === undefined ? {} : { voice: defaults.voice }),
    ...(defaults.responseFormat === undefined ? {} : { responseFormat: defaults.responseFormat }),
    ...(defaults.speed === undefined ? {} : { speed: defaults.speed }),
  }
}
export function canvasTextData(defaults: CanvasTextDefaults, prompt = ''): WorkflowTextGenerationNode['data'] {
  return { label: 'Text', labelMode: 'default', prompt, documentText: '', generationPrompt: prompt, ...structuredClone(defaults), modelConfigId: defaults.modelConfigId?.trim() ?? '', model: defaults.model.trim(), temperature: 0.7, maxTokens: 4096 }
}
