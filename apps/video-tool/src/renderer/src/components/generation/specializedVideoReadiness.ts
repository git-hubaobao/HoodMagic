import { parseKlingEditSessionSettings, parseVideoOperationParameters, type VideoGenerationMode, type VideoOperationParameters } from '@hoodmagic/video-core'
import type { VideoOperationParameterPolicy } from '../../../../shared/providerConfigurationV5Contracts'
export type SpecializedVideoParameters = Pick<VideoOperationParameters, 'avatar' | 'lipSync' | 'motionControl' | 'draft' | 'bailian' | 'providerResources' | 'officialRegistrations' | 'kling' | 'minimax'>

/** Read-only admission. Unsupported saved intent stays visible until explicitly corrected. */
export function specializedVideoIssue(mode: VideoGenerationMode, value: SpecializedVideoParameters, policy?: VideoOperationParameterPolicy, supportsDraft = false, supportsProviderResources = false, supportsEditSession = false): string | undefined {
  if (value.providerResources?.length && (!supportsProviderResources || !['reference','edit','extend'].includes(mode) || (mode !== 'reference' && value.providerResources.some(ref => ref.mediaKind === 'video')))) return 'resource_unsupported'
  if (value.minimax && Object.keys(value.minimax).some(key => !policy?.minimaxParameters?.includes(key as NonNullable<VideoOperationParameterPolicy['minimaxParameters']>[number]))) return 'minimax_unsupported'
  if (value.minimax?.promptExpansionMode !== undefined && !['disabled', 'balanced', 'quality'].includes(value.minimax.promptExpansionMode)) return 'minimax_invalid'
  if (policy?.minimaxParameters?.includes('videoAgent') && !value.minimax?.videoAgent?.templateId) return 'minimax_invalid'
  if (value.minimax?.videoAgent && (Object.keys(value.minimax.videoAgent).some(key => key !== 'templateId') || !policy?.videoAgentTemplates?.some(template => template.id === value.minimax?.videoAgent?.templateId))) return 'minimax_invalid'
  const editSessionAllowed = supportsEditSession && mode === 'edit'
  if (editSessionAllowed) { try { parseKlingEditSessionSettings(value.kling?.editSession) } catch { return 'kling_session_required' } }
  if (value.kling && (Object.keys(value.kling).some(key => !(key === 'editSession' && editSessionAllowed) && !policy?.klingParameters?.includes(key as 'multiShot' | 'audio' | 'elements')) || value.kling.audio !== undefined && !policy?.klingAudioModes?.includes(value.kling.audio))) return 'kling_unsupported'
  const supports = (name: VideoOperationParameterPolicy['specializedParameters'][number]) => policy?.specializedParameters.includes(name) === true
  if (value.bailian && Object.keys(value.bailian).some(key => !policy?.bailianParameters?.includes(key as NonNullable<VideoOperationParameterPolicy['bailianParameters']>[number]))) return 'bailian_unsupported'
  if (policy?.bailianParameters?.includes('emojiPreset') && !value.bailian?.emojiPreset) return 'emoji_required'
  if (policy?.bailianParameters?.includes('vace')) {
    const vace=value.bailian?.vace
    if(!vace) return 'vace_required'
    const validFunction=mode==='reference'?vace.function==='image_reference':['extend','first_frame','last_frame','first_last_frame'].includes(mode)?vace.function==='video_extension':mode==='edit'&&['video_repainting','video_edit','video_outpainting'].includes(vace.function)
    if(!validFunction) return 'vace_invalid'
    const fields:Record<typeof vace.function,readonly string[]>={image_reference:['imageRoles'],video_repainting:['controlCondition','strength'],video_edit:['mask','controlCondition','maskType','expandRatio','expandMode'],video_extension:['extensionMedia','extensionFrames','controlCondition'],video_outpainting:['outpaint']}
    if(Object.keys(vace).some(key=>key!=='function'&&!fields[vace.function].includes(key)))return 'vace_invalid'
    if(vace.function==='video_repainting'&&!vace.controlCondition)return 'vace_invalid'
    if(vace.function==='video_edit'&&(!vace.mask||vace.mask.kind==='video'&&(vace.maskType!==undefined||vace.expandRatio!==undefined||vace.expandMode!==undefined)||vace.maskType==='fixed'&&(vace.expandRatio!==undefined||vace.expandMode!==undefined)))return 'vace_invalid'
    if(vace.controlCondition&&vace.function!=='video_repainting'&&!['posebodyface','depth'].includes(vace.controlCondition))return 'vace_invalid'
    if(vace.function==='video_extension'&&mode==='extend'&&!vace.extensionMedia?.length&&!vace.extensionFrames?.length)return 'vace_invalid'
    if(vace.extensionMedia?.some(item=>item.kind==='control_video')&&!vace.controlCondition)return 'vace_invalid'
  }
  if (value.draft === true && !supportsDraft) return 'draft_unsupported'
  if (mode === 'motion_control' && supports('motionOrientation') && !value.motionControl?.orientation) return 'motion_orientation'
  if (mode === 'lip_sync' && supports('lipSync') && (!value.lipSync?.detectionId || !value.lipSync.faceId)) return 'face_required'
  if (mode === 'lip_sync' && supports('lipSync') && !parseVideoOperationParameters({ lipSync: value.lipSync })) return 'lip_sync_invalid'
  if (mode === 'lip_sync' && value.lipSync && Object.keys(value.lipSync).length > 0 && !supports('lipSync')) return 'specialized_unsupported'
  if (mode === 'motion_control' && ((value.motionControl?.orientation !== undefined && !supports('motionOrientation')) || (value.motionControl?.quality !== undefined && !supports('motionQuality')) || (value.motionControl?.keepOriginalSound !== undefined && !supports('keepOriginalSound')))) return 'specialized_unsupported'
  if (mode === 'avatar' && value.avatar?.quality !== undefined && !supports('avatarQuality')) return 'specialized_unsupported'
  return undefined
}
