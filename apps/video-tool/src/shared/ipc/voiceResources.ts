export type VoiceCloneSource =
  | Readonly<{ kind: 'library_entry'; entryId: string; placementId: string; expectedRevision: number }>
  | Readonly<{ kind: 'asset'; assetId: string; contentHash: string }>
  | Readonly<{ kind: 'generation_artifact'; workflowId: string; nodeId: string; runId: string; artifactId: string }>
export type VoiceCloneRequirements = Readonly<{
  acceptedMimeTypes: readonly string[]
  minDurationSeconds: number
  maxDurationSeconds: number
  maxBytes: number
  consentText: string
  localizedText?: Readonly<{
    en?: Readonly<{ consentText: string; notes: readonly string[] }>
  }>
  requiresPrepaidSpeakerId: boolean
  requiresPreviewText: boolean
  requiresConsentAudio?: boolean
  consentStatement?: string
  notes: readonly string[]
}>

export type VoiceResourceDto = Readonly<{
  providerConnectionId: string
  voiceId: string
  label: string
  kind: 'system' | 'cloned' | 'designed'
  state: 'ready' | 'unavailable' | 'creating' | 'failed' | 'submission_unknown'
  enabled: boolean
  previewAvailable?: boolean
  canDeleteRemote?: boolean
}>

export type VoiceResourceModelRequest = Readonly<{ modelConfigId: string }>
export type SetVoiceResourceEnabledRequest = VoiceResourceModelRequest & Readonly<{ voiceId: string; enabled: boolean }>
export type CloneVoiceResourceRequest = VoiceResourceModelRequest & Readonly<{ voiceId: string; label: string; expectedScope: string; previewText?: string; source?: VoiceCloneSource; consentConfirmed: true }>
export type DesignVoiceResourceRequest = VoiceResourceModelRequest & Readonly<{ voiceId: string; label: string; prompt: string; previewText: string; expectedScope: string }>
export type VoiceResourceTargetRequest = VoiceResourceModelRequest & Readonly<{ voiceId: string; expectedScope: string }>
export type VoiceResourcePreviewDto = Readonly<{ mimeType: 'audio/wav' | 'audio/mpeg'; dataBase64: string }>
export type VoiceResourceApi = Readonly<{
  getVoiceCloneRequirements(request: VoiceResourceModelRequest): Promise<VoiceCloneRequirements>
  previewVoiceResource(request: VoiceResourceTargetRequest): Promise<VoiceResourcePreviewDto>
  deleteRemoteVoiceResource(request: VoiceResourceTargetRequest & Readonly<{ confirmed: true }>): Promise<readonly VoiceResourceDto[]>
  getVoiceResourceScope(request: VoiceResourceModelRequest): Promise<string>
  designVoiceResource(request: DesignVoiceResourceRequest): Promise<readonly VoiceResourceDto[]>
  cloneVoiceResource(request: CloneVoiceResourceRequest): Promise<readonly VoiceResourceDto[]>
  listVoiceResources(request: VoiceResourceModelRequest): Promise<readonly VoiceResourceDto[]>
  syncVoiceResources(request: VoiceResourceModelRequest): Promise<readonly VoiceResourceDto[]>
  setVoiceResourceEnabled(request: SetVoiceResourceEnabledRequest): Promise<readonly VoiceResourceDto[]>
}>
export const VOICE_RESOURCE_IPC_CHANNELS = {
  cloneRequirements: 'video-tool:voice-resources:clone-requirements',
  preview: 'video-tool:voice-resources:preview',
  deleteRemote: 'video-tool:voice-resources:delete-remote',
  getScope: 'video-tool:voice-resources:get-scope',
  design: 'video-tool:voice-resources:design',
  clone: 'video-tool:voice-resources:clone',
  list: 'video-tool:voice-resources:list',
  sync: 'video-tool:voice-resources:sync',
  setEnabled: 'video-tool:voice-resources:set-enabled',
} as const
