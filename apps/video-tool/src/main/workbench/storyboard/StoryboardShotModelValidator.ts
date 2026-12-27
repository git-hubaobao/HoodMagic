import { assertWorkflowVideoGenerationModeInputs, resolveVideoDurationPolicyForInput, type VideoGenerationMode } from '@hoodmagic/video-core'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { officialVideoParameterPolicy } from '../../media/registry/officialVideoManifests'
import type { VideoOperationParameterPolicy } from '../../../shared/providerConfigurationV5Contracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { StoryboardShotCompilerDependencies } from './StoryboardShotCompiler'

export function createStoryboardShotModelValidator(catalog: () => Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>): StoryboardShotCompilerDependencies['validateModel'] {
  return async ({ configuration: c, prompt, references }) => {
    const models = await catalog(), model = models.mediaModelConfigs.find(item => item.id === c.modelConfigId && item.mediaKind === 'video')
    const connection = model && models.providerConnections.find(item => item.id === model.providerConnectionId)
    const capability = model && connection && resolveGenerationCatalogCapabilityForIdentity({ mediaKind: 'video', modelConfigId: model.id, modelId: model.upstreamModel, providerId: connection.providerProfileId }, models)
    const diagnostics: { code: string; message: string; severity: 'error' }[] = []
    const add = (code: string, message: string) => diagnostics.push({ code, message, severity: 'error' })
    if (!model || !capability) { add('storyboard_model_unavailable', 'Choose an executable video model.'); return { capabilityVersion: 'unavailable', diagnostics } }
    const requested = String(c.mode ?? 'reference')
    const mode = requested === 'reference' && !references.length && capability.videoInputRules?.promptOnly === true ? 'text_only' : requested
    const values = model.capabilityValues
    if (capability.videoProductPolicy) {
      if (requested !== 'reference' || capability.videoOperations?.reference !== 'ready')
        add('storyboard_mode_unsupported', '分镜输入只支持全能参考；视频编辑请在画板指定源视频。')
      if (references.some(ref => ref.role !== `reference_${ref.original.mediaKind}` &&
        !(ref.original.mediaKind === 'image' && (ref.role === 'subject' || ref.role === 'scene'))))
        add('storyboard_reference_unsupported', '旧首尾帧约束不能自动转换为一般参考。')
      const visual = references.filter(ref => ref.original.mediaKind !== 'audio')
      if (capability.videoProductPolicy.visualMax && visual.length > capability.videoProductPolicy.visualMax)
        add('storyboard_reference_unsupported', '参考图片和视频合计不能超过 5 个。')
      if (capability.videoProductPolicy.providerDefinitionId === 'bailian') {
        if (visual.some(ref => ref.original.mediaKind === 'video') && Number(c.durationSeconds) > 10)
          add('storyboard_parameter_invalid', '含视频参考时输出不能超过 10 秒。')
        if (visual.length !== references.length) add('storyboard_reference_unsupported', '请在画板中将参考音频绑定到视觉素材。')
      }
    }
    const providerDefinitionId = models.providerProfiles?.find(profile => profile.id === connection?.providerProfileId)?.providerDefinitionId
    // Match the runtime catalog's exact route; same-named third-party models do
    // not inherit official parameter restrictions or capabilities.
    const parameterPolicy: VideoOperationParameterPolicy | undefined = !providerDefinitionId || providerDefinitionId === 'third-party-compatible'
        ? undefined : officialVideoParameterPolicy(model.upstreamModel, mode)
    if (capability.videoOperations?.[mode as VideoGenerationMode] !== 'ready') add('storyboard_mode_unsupported', mode === 'reference'
      ? '当前视频模型不支持全能参考，请重新选择支持全能参考的模型。 / This model does not support omni reference. Choose another video model.'
      : 'This exact model does not support the selected operation.')
    if (!prompt.trim() && capability.videoPromptRequirement !== 'none' && capability.videoInputRules?.promptRequired !== false) add('storyboard_prompt_required', 'Write an adopted shot description.')
    if (prompt.trim() && capability.videoPromptRequirement === 'none') add('storyboard_prompt_unsupported', 'This operation does not accept a text prompt.')
    const list = (key: string): readonly unknown[] => Array.isArray(values[key]) ? values[key] as unknown[] : []
    if (c.aspectRatio !== undefined && !list('supportedRatios').includes(c.aspectRatio)) add('storyboard_parameter_invalid', 'The selected ratio is unavailable.')
    if (c.resolution !== undefined && (!list('supportedResolutions').includes(c.resolution) || parameterPolicy?.resolutionOptions && !parameterPolicy.resolutionOptions.some(value => value === c.resolution))) add('storyboard_parameter_invalid', 'The selected resolution is unavailable.')
    if (c.durationSeconds !== undefined) {
      const n = c.durationSeconds
      const operationPolicy = mode === 'edit' || mode === 'extend' ? capability.videoInputRules?.operationDurationPolicy[mode] : undefined
      const policy = operationPolicy && resolveVideoDurationPolicyForInput(operationPolicy, references.filter(item => item.original.mediaKind === 'video').reduce((sum, item) => sum + (item.original.durationMs ?? 0) / 1000, 0))
      const invalid = typeof n !== 'number' || !Number.isInteger(n) || (policy?.fixedValue !== undefined ? n !== policy.fixedValue : n === -1 ? !(policy?.supportsAuto ?? values.allowSmartDuration === true) : n < Number(policy?.min ?? values.durationMin ?? 1) || n > Number(policy?.max ?? values.durationMax ?? 30))
      if (invalid || parameterPolicy?.durationOptions && !parameterPolicy.durationOptions.some(value => value === n)) add('storyboard_parameter_invalid', 'The duration is outside this operation contract.')
    }
    if (c.generateAudio !== undefined && (typeof c.generateAudio !== 'boolean' || c.generateAudio && values.supportsAudio !== true)) add('storyboard_parameter_invalid', 'This model does not expose an audio toggle.')
    if (c.seed !== undefined && (values.supportsSeed !== true || typeof c.seed !== 'number' || !Number.isSafeInteger(c.seed) || c.seed < -1)) add('storyboard_parameter_invalid', 'This model does not expose a seed.')
    const images = references.filter(item => item.original.mediaKind === 'image'), videos = references.filter(item => item.original.mediaKind === 'video'), audios = references.filter(item => item.original.mediaKind === 'audio')
    const first = references.filter(item => item.role === 'first_frame'), last = references.filter(item => item.role === 'last_frame')
    if (mode === 'text_only' && references.length) add('storyboard_reference_unsupported', 'Text-only mode cannot include media slots.')
    if (mode === 'first_frame' && (first.length !== 1 || references.length !== 1) || mode === 'first_last_frame' && (first.length !== 1 || last.length !== 1 || references.length !== 2) || mode === 'last_frame' && (last.length !== 1 || references.length !== 1)) add('storyboard_reference_missing', 'Provide exactly the frame slots required by this mode.')
    if ((mode === 'reference' || mode === 'edit' || mode === 'extend') && !references.length) add('storyboard_reference_missing', 'This mode requires original references.')
    const rules = capability.videoInputRules
    const exceeded = rules && (images.length > rules.imageMax || videos.length > rules.videoMax || audios.length > rules.audioMax)
    if (!exceeded) {
      try { assertWorkflowVideoGenerationModeInputs(mode as VideoGenerationMode, images.length, videos.length, audios.length, model.upstreamModel, false, rules) }
      catch { add('storyboard_reference_missing', '参考素材组合不适用于当前模型，请调整素材或重新选择模型。 / Adjust the reference media combination or choose another model.') }
    }
    if (rules) {
      const frameMode = mode === 'first_frame' || mode === 'last_frame' || mode === 'first_last_frame'
      if ((mode === 'edit' || mode === 'extend') && rules.operationRatioFollowsSource[mode] && c.aspectRatio !== undefined && c.aspectRatio !== 'adaptive') add('storyboard_parameter_invalid', 'This operation follows the source ratio; choose adaptive or inherit.')
      if (c.aspectRatio === 'adaptive' && (frameMode && !rules.frameRatioAdaptive || mode === 'text_only' && !rules.textRatioAdaptive)) add('storyboard_parameter_invalid', 'Adaptive ratio is unavailable for this operation.')
      for (const [label, count, max] of [['图片 / images',images.length,rules.imageMax],['视频 / videos',videos.length,rules.videoMax],['音频 / audios',audios.length,rules.audioMax]] as const)
        if (count > max) add('storyboard_reference_unsupported', `参考素材数量超出当前模型限制：${label} ${count}/${max}。请调整素材或重新选择模型。 / Reference count exceeds this model limit.`)
      if (rules.audioRequiresVisualReference && audios.length && !images.length && !videos.length) add('storyboard_reference_missing', 'Audio references require a visual original.')
      const videoSeconds = videos.reduce((sum, item) => sum + (item.original.durationMs ?? 0) / 1000, 0)
      const audioSeconds = audios.reduce((sum, item) => sum + (item.original.durationMs ?? 0) / 1000, 0)
      if (videoSeconds > rules.referenceDurationMax || audioSeconds > rules.referenceDurationMax) add('storyboard_reference_unsupported', 'Reference duration exceeds this model contract.')
    }
    const unsupportedKinds = [...new Set(references.map(item => item.original.mediaKind).filter(kind => !capability.acceptedInputMediaKinds.includes(kind)))]
    if (unsupportedKinds.length) add('storyboard_reference_unsupported', `当前模型不支持这些参考素材类型：${unsupportedKinds.join(', ')}。请重新选择模型。 / Choose a model supporting these reference media types.`)
    return { capabilityVersion: workbenchFingerprint({ model: model.id, adapter: model.adapterId, version: model.contractVersion, values, mentionDialect: capability.promptMaterialMentionDialect ?? 'unsupported' }), mentionDialect: capability.promptMaterialMentionDialect ?? 'unsupported', diagnostics }
  }
}
