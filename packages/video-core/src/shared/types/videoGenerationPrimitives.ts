import type { AssetType } from './assets'

export type VideoProviderType = 'hoodmagic' | 'volcengine' | 'minimax' | 'bailian' | 'kling' | 'google' | 'moyu'

export type VideoGenerationMode =
  | 'text_only'
  | 'first_frame'
  | 'last_frame'
  | 'first_last_frame'
  | 'reference'
  | 'edit'
  | 'extend'
  | 'avatar'
  | 'lip_sync'
  | 'motion_control'

export type VideoResolution = '360p' | '540p' | '480p' | '512p' | '720p' | '768p' | '1080p' | '2k' | '4k'

export type VideoRatio = 'adaptive' | '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '21:9'

export type VideoContentRole = 'first_frame' | 'last_frame' | 'reference_image' | 'reference_video' | 'reference_audio'

export type VideoTool = {
  type: 'web_search'
}

export type VideoTextContentItem = {
  type: 'text'
  text: string
}

export type VideoImageContentItem = {
  type: 'image_url'
  image_url: {
    url: string
  }
  role?: Extract<VideoContentRole, 'first_frame' | 'last_frame' | 'reference_image'>
  assetType?: Extract<AssetType, 'Image'>
  name?: string
}

export type VideoReferenceContentItem = {
  type: 'video_url'
  video_url: {
    url: string
  }
  role: 'reference_video'
  assetType?: Extract<AssetType, 'Video'>
  name?: string
}

export type AudioReferenceContentItem = {
  type: 'audio_url'
  audio_url: {
    url: string
  }
  role: 'reference_audio'
  assetType?: Extract<AssetType, 'Audio'>
  name?: string
}

export type VideoContentItem =
  | VideoTextContentItem
  | VideoImageContentItem
  | VideoReferenceContentItem
  | AudioReferenceContentItem

export type VideoPrimarySourceIdentity =
  | Readonly<{ kind: 'asset'; assetId: string }>
  | Readonly<{ kind: 'video_task'; taskId: string }>
  | Readonly<{ kind: 'generation_artifact'; artifactId: string; runId: string }>

export type VideoOperationAttachment =
  | Readonly<{ kind: 'web_link'; url: string }>
  | Readonly<{ kind: 'document_asset'; assetId: string }>

/** Main-issued account-service receipt, not a local file/content identity or provider URL. */
export type ProviderResourceReference = Readonly<{
  kind: 'provider_resource'
  receiptId: string
  scope: string
  version: string
  mediaKind: 'image' | 'video' | 'audio'
}>

/** Portable selection only. Main must rebind and verify before every submission. */
export type OfficialRegistrationReference = Readonly<{
  kind: 'official_registration'
  registrationId: string
  mediaKind: 'image' | 'video' | 'audio'
  role: 'reference_image' | 'reference_video' | 'reference_audio'
}>

/** Main-owned verified registration snapshot; never accepted from Renderer. */
export type OfficialAssetReference = OfficialRegistrationReference & Readonly<{
  assetId: string
  contentIdentity: string
  scope: Readonly<{ connectionId: string; managementScope: string; projectName: string; region: string }>
  verifiedAt: string
  mediaFacts: Readonly<{ mimeType: string; sizeBytes: number; width?: number; height?: number; durationSeconds?: number; framesPerSecond?: number; codec?: string }>
}>

export type VideoOperationParameters = {
  officialRegistrations?: readonly OfficialRegistrationReference[]
  minimax?: Readonly<{ promptExpansionMode?: 'disabled' | 'balanced' | 'quality'; videoAgent?: Readonly<{templateId:string}> }>
  /** Scoped library receipts only. Remote element identifiers are Main-private. */
  kling?: Readonly<{ editSession?: import('../../klingEditSession').KlingEditSessionSettings; multiShot?: boolean; audio?: 'native' | 'original' | 'off'; elements?: readonly Readonly<{ receiptId: string; alias: string }>[] }>
  providerResources?: readonly ProviderResourceReference[]
  bailian?: Readonly<{
    animateAnyone?: Readonly<{ templateReceiptId: string; useReferenceImageBackground?: boolean; videoRatio?: '9:16' | '3:4' }>
    emojiPreset?: string
    emo?: Readonly<{ styleLevel?: 'normal' | 'calm' | 'active' }>
    livePortrait?: Readonly<{ template?: 'normal' | 'calm' | 'active'; eyeMoveFrequency?: number; framesPerSecond?: number; mouthMoveStrength?: number; pasteBack?: boolean; headMoveStrength?: number }>
    promptExtend?: boolean
    negativePrompt?: string
    shotType?: 'single' | 'multi'
    audioSetting?: 'auto' | 'origin'
    style?: Readonly<{ id: number; framesPerSecond?: number; animateEmotion?: boolean; superResolution?: boolean }>
    reference?: Readonly<{ firstFrameImageIndex?: number; voices?: readonly Readonly<{ mediaKind: 'image' | 'video'; referenceIndex: number; audioIndex: number }>[] }>
    vace?: Readonly<{
      function: 'image_reference' | 'video_repainting' | 'video_edit' | 'video_extension' | 'video_outpainting'
      imageRoles?: readonly ('obj' | 'bg')[]
      controlCondition?: 'posebodyface' | 'posebody' | 'depth' | 'scribble'
      strength?: number
      mask?: Readonly<{ kind: 'image' | 'video'; referenceIndex: number; frameId?: number }>
      maskType?: 'tracking' | 'fixed'
      expandRatio?: number
      expandMode?: 'hull' | 'bbox' | 'original'
      outpaint?: Readonly<{ top?: number; bottom?: number; left?: number; right?: number }>
      extensionFrames?: readonly Readonly<{ kind: 'first_frame' | 'last_frame'; referenceIndex: number }>[]
      extensionMedia?: readonly Readonly<{ kind: 'first_clip' | 'last_clip' | 'control_video'; referenceIndex: number }>[]
    }>
    retalk?: Readonly<{ extendVideo?: boolean; faceMatchThreshold?: number }>
  }>
  /** Explicit opt-in to a provider draft, never automatic paid finalization. */
  draft?: boolean
  avatar?: Readonly<{ quality?: 'std' | 'pro' }>
  lipSync?: Readonly<{ detectionId?: string; faceId?: string; audioStartMs?: number; audioEndMs?: number; insertAtMs?: number; soundVolume?: number; originalAudioVolume?: number }>
  motionControl?: Readonly<{ orientation?: 'image' | 'video'; keepOriginalSound?: boolean; quality?: 'std' | 'pro' }>

  annotationPrompt?: import('../../videoAnnotationPrompt').VideoAnnotationPrompt
  annotationDocument?: import('../../videoAnnotation').VideoAnnotationDocumentRef
  attachments?: readonly VideoOperationAttachment[]
  outputFormat?: 'mp4' | 'mov'
  primarySource?: VideoPrimarySourceIdentity
  extendDirection?: 'forward' | 'backward'
  editRange?: Readonly<{ startSeconds: number; endSeconds: number }>
}
