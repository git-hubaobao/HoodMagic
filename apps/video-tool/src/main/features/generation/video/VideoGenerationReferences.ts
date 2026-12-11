export type VideoReferenceMediaKind = 'image' | 'video' | 'audio'
export type VideoInputRole = 'first_frame' | 'last_frame' | 'reference_image' | 'reference_video' | 'reference_audio'
export type VideoGenerationMode = 'text_only' | 'first_frame' | 'last_frame' | 'first_last_frame' | 'reference' | 'edit' | 'extend' | 'avatar' | 'lip_sync' | 'motion_control'
export type VideoMaterialOrigin = 'storyboard' | 'uploaded_asset' | 'provider_generation' | 'transferred_generation' | 'legacy_static_asset'

export type CanonicalVideoGenerationReference =
  | Readonly<{ kind: 'storyboard_cell_content'; origin: 'storyboard'; bookId: string; rowId: string; columnId: string; cellId: string; contentId: string; contentIdentity: string; contentHash: string; mediaKind: VideoReferenceMediaKind; sizeBytes: number; role: VideoInputRole; order: number }>
  | Readonly<{ kind: 'workbench_content'; origin: 'storyboard'; snapshotId: string; contentId: string; bookId: string; rowId: string; ownerNodeId: string; contentIdentity: string; contentHash: string; mediaKind: VideoReferenceMediaKind; role: VideoInputRole; order: number }>
  | Readonly<{
      kind: 'asset'
      origin: 'uploaded_asset' | 'legacy_static_asset'
      assetId: string
      contentIdentity: string
      contentHash: string
      mediaKind: VideoReferenceMediaKind
      role: VideoInputRole
      order: number
    }>
  | Readonly<{
      kind: 'generation_artifact'
      origin: 'provider_generation' | 'transferred_generation'
      artifactId: string
      runId: string
      /** Main-authored graph provenance; legacy/Chat references may omit it. */
      ownerNodeId?: string
      contentIdentity: string
      contentHash: string
      mediaKind: VideoReferenceMediaKind
      role: VideoInputRole
      order: number
    }>

export type ResolvedVideoGenerationReference =
  | Readonly<{ kind: 'storyboard_cell_content'; origin: 'storyboard'; bookId: string; rowId: string; columnId: string; cellId: string; contentId: string; runId: string; commandId: string; workflowId: string; contentIdentity: string; contentHash: string; mediaKind: VideoReferenceMediaKind; sizeBytes: number; generatedBy?: Readonly<{provider:string;model:string;accountScope:string;generatedAt:string}>; mediaFacts?: import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts; availability: 'available' | 'missing' | 'quarantined'; url: string }>
  | Readonly<{ kind: 'workbench_content'; origin: 'storyboard'; snapshotId: string; contentId: string; bookId: string; rowId: string; workflowId: string; nodeId: string; contentIdentity: string; contentHash: string; mediaKind: VideoReferenceMediaKind; generatedBy?: Readonly<{provider:string;model:string;accountScope:string;generatedAt:string}>; mediaFacts?: import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts; availability: 'available' | 'missing' | 'quarantined'; url: string }>
  | Readonly<{
      kind: 'asset'
      origin: 'uploaded_asset' | 'legacy_static_asset'
      assetId: string
      contentIdentity: string
      contentHash: string
      mediaKind: VideoReferenceMediaKind
      generatedBy?: Readonly<{provider:string;model:string;accountScope:string;generatedAt:string}>
      mediaFacts?: import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts
      availability: 'available' | 'missing' | 'quarantined'
      url: string
    }>
  | Readonly<{
      kind: 'generation_artifact'
      origin: 'provider_generation' | 'transferred_generation'
      artifactId: string
      runId: string
      workflowId: string
      nodeId: string
      contentIdentity: string
      contentHash: string
      mediaKind: VideoReferenceMediaKind
      generatedBy?: Readonly<{provider:string;model:string;accountScope:string;generatedAt:string}>
      mediaFacts?: import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts
      availability: 'available' | 'missing' | 'quarantined'
      url: string
    }>

export type VideoGenerationReferenceResolver = Readonly<{
  resolve(
    input: Readonly<{
      workflowId: string
      providerId: string
      modelConfigId: string
      /** Main-only execution identity; used to authorize a frozen cell reference. */
      runId?: string
      reference: CanonicalVideoGenerationReference
      signal?: AbortSignal
    }>,
  ): Promise<ResolvedVideoGenerationReference | undefined>
}>
