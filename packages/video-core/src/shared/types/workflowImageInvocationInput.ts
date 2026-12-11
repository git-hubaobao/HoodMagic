/**
 * Main-owned Canvas image-editor identities. These descriptors deliberately
 * exclude transport locations, local paths, and Chat state.
 */
type WorkflowImageInvocationInputBase = Readonly<{
  role: 'image' | 'mask'
  order: number
  contentIdentity: string
}>

/** Identity-only provenance captured when an image-editor session opens. */
export type WorkflowImageEditorSource = Readonly<{
  sourceNodeId: string
  edgeId?: string
  runId?: string
  artifactId?: string
  assetId?: string
}>

export type WorkflowImageInvocationInput =
  | (WorkflowImageInvocationInputBase &
      Readonly<{
        kind: 'asset'
        assetId: string
      }>)
  | (WorkflowImageInvocationInputBase &
      Readonly<{
        kind: 'generation_artifact'
        artifactId: string
        runId: string
        contentHash: string
      }>)
  | (WorkflowImageInvocationInputBase &
      Readonly<{
        kind: 'legacy_artifact'
        legacyArtifactId: string
        contentHash: string
      }>)
  | (WorkflowImageInvocationInputBase &
      Readonly<{
        kind: 'managed_input'
        inputId: string
        contentHash: string
        mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
        width: number
        height: number
        sizeBytes: number
      }>)
