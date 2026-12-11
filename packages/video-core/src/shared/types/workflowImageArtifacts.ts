export type WorkflowImageNodeRunArtifactSource = Readonly<{
  kind: 'image_node_run'
  workflowId: string
  runId: string
  outputId: string
  artifactId: string
}>

export type WorkflowImageArtifactSource =
  | WorkflowImageNodeRunArtifactSource
  | Readonly<{
      kind: 'image_artifact'
      artifactId: string
    }>

export type WorkflowImageArtifactPublicSnapshot = Readonly<{
  id: string
  taskId: string
  outputId: string
  outputIndex: number
  fileUrl: `hoodmagic-image://artifact/${string}`
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  width?: number
  height?: number
  sizeBytes: number
  source: 'provider_url' | 'provider_base64'
  /** Present only on legacy persisted snapshots; new public projections omit it. */
  contentHash?: string
  /** Present only on legacy persisted snapshots; new public projections omit it. */
  contentIdentity?: string
  revisedPrompt?: string
  promotions: readonly Readonly<{
    targetKind: 'public_url' | 'seedance_asset'
    status: 'pending' | 'uploading' | 'processing' | 'ready' | 'failed'
    updatedAt: string
    userMessage?: string
  }>[]
  createdAt: string
}>

export type WorkflowImageArtifactRendererSnapshot = Omit<
  WorkflowImageArtifactPublicSnapshot,
  'contentHash' | 'contentIdentity'
>

export type WorkflowPinnedImageArtifactBinding = Readonly<{
  mode: 'pinned'
  sourceNodeId: string
  runId: string
  artifactId: string
}>
