import { immutableJsonSnapshot, type JsonObject } from '@hoodmagic/generation-core'
import { assertWorkflowVideoGenerationModeInputs, parseVideoOperationParameters, validateVideoGenerationRequest, type CanvasCatalogModelCapability, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { STORYBOARD_CELL_VIDEO_MODES, type StoryboardCellAddress, type StoryboardCellDraft, type StoryboardDefaults, type StoryboardReferenceRole } from '../../../shared/workbench/storyboardContracts'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { inspectVideoInputFile, type VideoInputMediaFacts } from '../../assets/VideoInputMediaFacts'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Service'
import { officialVideoParameterPolicy } from '../../media/registry/officialVideoManifests'
import { parseVideoGenerationInputSnapshot } from '../../features/generation/video/VideoGenerationInputReferences'
import type { CanonicalVideoGenerationReference, VideoInputRole } from '../../features/generation/video/VideoGenerationReferences'
import { assertVideoModelMediaFacts, assertVideoReferenceDurations } from '../../features/generation/video/VideoModelMediaFacts'
import { resolveVideoV5GatewayBinding } from '../../features/generation/video/VideoV5RuntimeBinding'
import { managedContentUrl, type ManagedContentStore } from '../library/ManagedContentStore'
import { storyboardVideoBindingIdentity } from './StoryboardVideoBindingIdentity'
import type { StoryboardVideoBindingIdentity } from './StoryboardCellGenerationService'

type Original = Awaited<ReturnType<ManagedContentStore['resolve']>>
const CONTROL_KEYS = new Set(['aspectRatio', 'resolution', 'durationSeconds', 'generateAudio', 'seed', 'enableWebSearch', 'watermark', 'returnLastFrame', 'officialRegistrations'])
const RESOLUTIONS = new Set(['360p', '480p', '512p', '540p', '720p', '768p', '1080p', '2k', '4k'])
const RATIOS = new Set(['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])
function invalid(code: string, message: string): never { throw new StoryboardInputError(code, message) }

/** Local preparation only: accepted cell recipes authorize references, never a fabricated Canvas graph. */
export async function prepareStoryboardVideoCellInvocation(input: Readonly<{
  target: StoryboardCellAddress
  draft: StoryboardCellDraft
  defaults: StoryboardDefaults
  prompt: string
  binding: MainOnlyResolvedProviderRuntimeBinding
  capability: CanvasCatalogModelCapability
  originals: readonly Readonly<{ original: Original; role: StoryboardReferenceRole }>[]
}>): Promise<Readonly<{ inputSnapshot: JsonObject; configurationSnapshot: JsonObject; videoBindingIdentity: StoryboardVideoBindingIdentity }>> {
  const { target, draft, defaults, prompt, binding, capability } = input
  const gateway = resolveVideoV5GatewayBinding(binding), configuredModel = gateway.config.models[0]
  if (!configuredModel || capability.outputMediaKind !== 'video' || capability.providerId !== binding.providerProfileId ||
    capability.modelId !== binding.upstreamModel || capability.modelConfigId !== binding.modelConfigId)
    invalid('storyboard_model_unavailable', 'The exact video model is no longer executable.')
  const requestedMode = draft.mode ?? defaults.configuration.mode ?? 'text_only'
  const mode = STORYBOARD_CELL_VIDEO_MODES.find(value => value === requestedMode)
  if (!mode || capability.videoOperations?.[mode] !== 'ready')
    invalid('storyboard_mode_unsupported', 'Choose a supported cell mode. Advanced video operations require their dedicated video-node inputs.')
  const p = draft.parameters
  if (Object.keys(p).some(key => !CONTROL_KEYS.has(key)))
    invalid('storyboard_parameter_invalid', 'The saved video draft contains unsupported controls. Remove them before generation.')
  const parsedOperations = parseVideoOperationParameters({ officialRegistrations: p.officialRegistrations })
  if (!parsedOperations) invalid('storyboard_reference_unsupported','The official registration references are invalid.')
  const officialRegistrations = parsedOperations.officialRegistrations ?? []
  if (officialRegistrations.length && (mode !== 'reference' || (binding.adapterId !== 'volcengine.seedance' || binding.providerDefinitionId !== 'volcengine'))) invalid('storyboard_reference_unsupported','Official registrations require the official reference operation.')
  const value = (key: string, fallback: unknown): unknown => p[key] ?? defaults.configuration[key as keyof typeof defaults.configuration] ?? fallback
  const frameMode = mode === 'first_frame' || mode === 'last_frame' || mode === 'first_last_frame'
  const resolution = value('resolution', gateway.config.defaultResolution)
  const ratio = value('aspectRatio', frameMode && capability.videoFirstFrameRatio === 'adaptive' ? 'adaptive' : gateway.config.defaultRatio)
  const duration = value('durationSeconds', gateway.config.defaultDuration)
  const generateAudio = value('generateAudio', gateway.config.generateAudio)
  const enableWebSearch = value('enableWebSearch', gateway.config.enableWebSearch)
  const watermark = value('watermark', false), returnLastFrame = value('returnLastFrame', false)
  const seed = value('seed', undefined)
  if (typeof resolution !== 'string' || !RESOLUTIONS.has(resolution) || typeof ratio !== 'string' || !RATIOS.has(ratio) ||
    typeof duration !== 'number' || !Number.isSafeInteger(duration) || duration < -1 || typeof generateAudio !== 'boolean' ||
    typeof enableWebSearch !== 'boolean' || typeof watermark !== 'boolean' || typeof returnLastFrame !== 'boolean' ||
    seed !== undefined && (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < -1 || seed > 2147483647))
    invalid('storyboard_parameter_invalid', 'The video controls do not match the canonical parameter contract.')
  const parameterPolicy = binding.providerDefinitionId && binding.providerDefinitionId !== 'third-party-compatible' ? officialVideoParameterPolicy(binding.upstreamModel, mode) : undefined
  const resolutionOptions = parameterPolicy && 'resolutionOptions' in parameterPolicy ? parameterPolicy.resolutionOptions : undefined
  if (resolutionOptions && !resolutionOptions.some(value => value === resolution) ||
    parameterPolicy?.durationOptions && !parameterPolicy.durationOptions.some(value => value === duration))
    invalid('storyboard_parameter_invalid', 'The selected resolution or duration is unavailable for this exact operation.')
  if (capability.videoPromptRequirement === 'none' ? Boolean(prompt.trim()) : capability.videoInputRules?.promptRequired !== false && !prompt.trim())
    invalid('storyboard_prompt_invalid', 'The prompt does not match this video operation.')

  const roleFor = (kind: 'image' | 'video' | 'audio', role: StoryboardReferenceRole): VideoInputRole =>
    kind === 'video' ? 'reference_video' : kind === 'audio' ? 'reference_audio' :
      role === 'first_frame' || role === 'last_frame' ? role : 'reference_image'
  const originals = input.originals.map(({ original, role }) => {
    const kind = original.content.contentKind
    if (kind !== 'image' && kind !== 'audio' && kind !== 'video') return invalid('storyboard_reference_unsupported', 'Only adopted original media can be used as video input.')
    if (!capability.acceptedInputMediaKinds.includes(kind) || !/^[a-f0-9]{64}$/u.test(original.content.sha256) ||
      !Number.isSafeInteger(original.content.sizeBytes) || original.content.sizeBytes <= 0)
      invalid('storyboard_reference_unsupported', 'The original media kind or verified identity is unavailable.')
    return { original, kind, role: roleFor(kind, role) }
  })
  if (frameMode) originals.sort((left, right) => Number(left.role === 'last_frame') - Number(right.role === 'last_frame'))
  const count = (kind: string) => originals.filter(item => item.kind === kind).length + officialRegistrations.filter(item => item.mediaKind === kind).length
  const first = originals.filter(item => item.role === 'first_frame').length, last = originals.filter(item => item.role === 'last_frame').length
  if (mode === 'text_only' && originals.length || mode === 'first_frame' && (originals.length !== 1 || first !== 1) ||
    mode === 'last_frame' && (originals.length !== 1 || last !== 1) || mode === 'first_last_frame' && (originals.length !== 2 || first !== 1 || last !== 1) ||
    mode === 'reference' && (!(originals.length + officialRegistrations.length) || first || last))
    invalid('storyboard_reference_missing', 'Select the exact adopted frame or reference slots required by this mode.')
  if (new Set(originals.map(item => item.original.content.id + ':' + item.role)).size !== originals.length)
    invalid('storyboard_reference_unsupported', 'The same original cannot occupy the same video input role twice.')
  try { assertWorkflowVideoGenerationModeInputs(mode, count('image'), count('video'), count('audio'), binding.upstreamModel, false, capability.videoInputRules) }
  catch { invalid('storyboard_reference_unsupported', 'The selected original counts exceed this exact model contract.') }

  const facts: Readonly<{ kind: 'image' | 'video' | 'audio'; facts: VideoInputMediaFacts }>[] = await Promise.all(originals.map(async item => {
    const facts = await inspectVideoInputFile(item.original.filePath, item.kind === 'image' ? 'Image' : item.kind === 'audio' ? 'Audio' : 'Video')
    if (facts.sizeBytes !== item.original.content.sizeBytes || facts.mimeType !== item.original.content.mimeType)
      invalid('storyboard_reference_unsupported', 'The inspected original differs from its managed content metadata.')
    assertVideoModelMediaFacts(facts, item.kind, binding.upstreamModel)
    return { kind: item.kind, facts }
  }))
  assertVideoReferenceDurations(facts, binding.upstreamModel, duration)
  const references: CanonicalVideoGenerationReference[] = originals.map((item, order) => ({
    kind: 'storyboard_cell_content', origin: 'storyboard', ...target,
    contentId: item.original.content.id, contentIdentity: 'sha256:' + item.original.content.sha256,
    contentHash: item.original.content.sha256, sizeBytes: item.original.content.sizeBytes, mediaKind: item.kind, role: item.role, order,
  }))
  const content: VideoGenerationRequest['content'] = [{ type: 'text', text: prompt }, ...originals.map(item => {
    const url = managedContentUrl(item.original.content.id)
    return item.kind === 'image' ? { type: 'image_url' as const, image_url: { url }, role: item.role as 'first_frame' | 'last_frame' | 'reference_image' } :
      item.kind === 'video' ? { type: 'video_url' as const, video_url: { url }, role: 'reference_video' as const } :
      { type: 'audio_url' as const, audio_url: { url }, role: 'reference_audio' as const }
  })]
  const request: VideoGenerationRequest = { provider: gateway.provider, modelConfigId: binding.modelConfigId, model: binding.upstreamModel,
    ...(officialRegistrations.length ? { officialRegistrations } : {}),
    mode, prompt, content, resolution: resolution as VideoGenerationRequest['resolution'], ratio: ratio as VideoGenerationRequest['ratio'], duration,
    generateAudio, watermark, returnLastFrame, ...(seed === undefined ? {} : { seed }), ...(enableWebSearch ? { tools: [{ type: 'web_search' }] } : {}) }
  {
    const validation = validateVideoGenerationRequest(request, configuredModel)
    if (!validation.ok) invalid('storyboard_parameter_invalid', validation.issues.map(issue => issue.message).join(' '))
  }
  const inputSnapshot = immutableJsonSnapshot({ prompt, references })
  if (!parseVideoGenerationInputSnapshot(inputSnapshot)) invalid('storyboard_input_invalid', 'The video cell recipe is not canonical.')
  return {
    inputSnapshot,
    configurationSnapshot: immutableJsonSnapshot({ providerId: binding.providerProfileId, modelId: binding.upstreamModel, modelConfigId: binding.modelConfigId,
      resolution, ratio, duration, generateAudio, enableWebSearch, watermark, returnLastFrame, generationMode: mode, ...(officialRegistrations.length ? { officialRegistrations } : {}), ...(seed === undefined ? {} : { seed }) }),
    videoBindingIdentity: storyboardVideoBindingIdentity(binding),
  }
}
