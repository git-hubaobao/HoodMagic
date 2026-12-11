import type { WorkflowDocument, WorkflowNode, WorkflowTargetHandle } from './shared/types/workflow'
import type {
  GenerationPromptMaterialMentionSnapshot,
  PromptMaterialMentionDialect,
  WorkflowMaterialMentionBindingMode,
} from './workflowMention'
import type { WorkflowOutputCandidate, WorkflowOutputSelection } from './workflowSelection'

export type CanvasMediaKind = 'text' | 'image' | 'audio' | 'video'

export type CanvasGenerationNode = Extract<
  WorkflowNode,
  { type: 'text_generation' | 'image_generation' | 'audio_generation' | 'video_generation' }
>

export type CanvasCatalogModelCapability = Readonly<{
  /** Main-owned text contract, also used when recompiling a frozen command. */
  textInputPolicy?: import('./textInputPolicy').WorkflowTextInputPolicy
  /** Main catalog-owned image service prompt contract, never copied from a draft. */
  imagePromptRequirement?: 'optional' | 'none'
  imageLayerDecomposition?: boolean
  /** Main-owned exact official contract; never derived from a renderer provider label. */
  videoFirstFrameRatio?: 'adaptive'
  videoPromptRequirement?: 'none'
  videoInputRules?: import('./videoModelRules').VideoModelInputRules
  videoOperations?: Readonly<Partial<Record<import('./shared/types/videoGeneration').VideoGenerationMode, 'ready' | 'unsupported' | 'unintegrated'>>>
  annotationEditing?: boolean
  providerId: string
  modelId: string
  modelConfigId?: string
  outputMediaKind: CanvasMediaKind
  acceptedInputMediaKinds: readonly Exclude<CanvasMediaKind, 'text'>[]
  /**
   * Catalog-owned prompt syntax. Main compiles serialized markers only when
   * this capability says how the target provider consumes material mentions.
   */
  promptMaterialMentionDialect?: PromptMaterialMentionDialect
  /** Catalog-owned image defaults used only by Main to resolve persisted sizing intent. */
  imageSizing?: Readonly<{
    supportedSizes: readonly string[]
    sizesByTier?: Readonly<Partial<Record<'512px' | '1k' | '2k' | '4k', readonly string[]>>>
    defaultSize2k?: string
    defaultSize4k?: string
  }>
  executionConfiguration?: Readonly<Record<string, unknown>>
}>

export type CanvasCatalogCapabilityAdapter = (node: CanvasGenerationNode) => CanvasCatalogModelCapability | undefined

/**
 * Durable provenance of a Canvas material. Transport locators deliberately do
 * not belong here: Main resolves bytes or a provider URL only at prepare time.
 */
export type CanvasMaterialOrigin =
  | 'storyboard'
  | 'uploaded_asset'
  | 'provider_generation'
  | 'transferred_generation'
  | 'legacy_static_asset'

export type CanvasMaterialSource =
  | Readonly<{ kind: 'workbench_content'; contentId: string; snapshotId: string; bookId: string; rowId: string; ownerNodeId: string }>
  | Readonly<{
      kind: 'asset'
      assetId: string
    }>
  | Readonly<{
      kind: 'generation_artifact'
      runId: string
      artifactId: string
    }>

export type CanvasMaterialReference = Readonly<{
  sourceNodeId: string
  sourcePortId: Exclude<CanvasMediaKind, 'text'>
  targetPortId: WorkflowTargetHandle
  source: CanvasMaterialSource
  origin: CanvasMaterialOrigin
  mediaKind: Exclude<CanvasMediaKind, 'text'>
  contentIdentity: string
  contentHash: string
  role: string
  order: number
  /** Current-target binding for a material-ref marker; omitted for legacy snapshots. */
  bindingId?: string
  bindingMode?: WorkflowMaterialMentionBindingMode
  edgeId?: string
}>

export type CanvasArtifactLocatorKind = 'inline_text' | 'controlled_local' | 'remote_reference' | 'provider_asset'

export type CanvasGenerationArtifact = Readonly<{
  artifactId: string
  runId: string
  sourceNodeId: string
  mediaKind: CanvasMediaKind
  origin: CanvasMaterialOrigin
  role: string
  availability: 'available' | 'missing' | 'remote_expired'
  contentIdentity: string
  contentHash: string
  locatorKind: CanvasArtifactLocatorKind
  assetId?: string
  mimeType?: string
  sizeBytes?: number
  resolvedUrl?: string
  text?: string
}>

export type CanvasGraphDiagnosticCode =
  | 'cycle'
  | 'missing_input'
  | 'incompatible_media'
  | 'audio_requires_visual_reference'
  | 'missing_artifact'
  | 'upstream_selection_missing'
  | 'stale_artifact'
  | 'material_identity_invalid'
  | 'material_hash_missing'
  | 'material_origin_unsupported'
  | 'material_media_incompatible'
  | 'material_mention_invalid'
  | 'material_mention_unbound'
  | 'material_mention_cross_target'
  | 'material_mention_media_mismatch'
  | 'material_mention_model_unsupported'
  | 'material_mention_reference_limit'
  | 'material_mention_mode_conflict'
  | 'material_mention_selection_missing'
  | 'image_editor_source_missing'
  | 'image_editor_source_ambiguous'
  | 'image_editor_source_stale'
  | 'image_editor_source_cross_node'
  | 'image_editor_mask_missing'
  | 'image_editor_input_order_invalid'
  | 'model_unconfigured'
  | 'invalid_graph'

export type CanvasGraphDiagnostic = Readonly<{
  code: CanvasGraphDiagnosticCode
  message: string
  nodeId: string
  portId: string
  path: string
  edgeId?: string
}>

export type GenerationPromptSnapshot = Readonly<{
  sourceNodeId: string
  contentIdentity: string
  text: string
  artifactId?: string
  runId?: string
  /** Original text provenance and target instructions before final prompt composition. */
  textContext?: Readonly<{
    sourceContentIdentity: string
    sourceText: string
    instructions: string
  }>
  /** Immutable resolved mention identities, never URLs or displayed labels. */
  mentions?: readonly GenerationPromptMaterialMentionSnapshot[]
  /** Capability dialect used for this immutable compiled prompt. */
  dialect?: PromptMaterialMentionDialect
}>

export type GenerationInputReferenceSnapshot = CanvasMaterialReference &
  Readonly<{
    /**
     * Legacy compatibility only. New compiler snapshots deliberately omit this
     * transport locator; Main resolves a provider URL during prepare.
     */
    resolvedUrl?: string
    /** Compatibility aliases. `source` is the canonical durable identity. */
    assetId?: string
    artifactId?: string
    runId?: string
  }>

type GenerationInvocationInputBase = Readonly<{
  role: 'image' | 'mask'
  order: number
  contentIdentity: string
}>

export type GenerationInvocationInputSnapshot =
  | (GenerationInvocationInputBase &
      Readonly<{
        kind: 'asset'
        origin: 'uploaded_asset' | 'legacy_static_asset'
        assetId: string
        contentHash: string
      }>)
  | (GenerationInvocationInputBase &
      Readonly<{
        kind: 'generation_artifact'
        origin: 'provider_generation' | 'transferred_generation'
        artifactId: string
        runId: string
        contentHash: string
      }>)
  | (GenerationInvocationInputBase &
      Readonly<{
        kind: 'legacy_artifact'
        legacyArtifactId: string
        contentHash: string
      }>)
  | (GenerationInvocationInputBase &
      Readonly<{
        kind: 'managed_input'
        inputId: string
        contentHash: string
        mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
        width: number
        height: number
        sizeBytes: number
      }>)

export type GenerationInputSnapshot = Readonly<{
  storyboard?: Readonly<{ snapshotId: string; bookId: string; rowId: string; semanticHash: string }>
  workflowId: string
  workflowRevision: number
  targetNodeId: string
  outputMediaKind: CanvasMediaKind
  model: Readonly<{
    providerId: string
    modelId: string
    modelConfigId?: string
  }>
  prompt: GenerationPromptSnapshot
  references: readonly GenerationInputReferenceSnapshot[]
  invocationInputs: readonly GenerationInvocationInputSnapshot[]
  configuration: Readonly<Record<string, unknown>>
}>

export type CompileCanvasGraphInput = Readonly<{
  workflow: WorkflowDocument
  targetNodeId: string
  selections: Readonly<Record<string, WorkflowOutputSelection | undefined>>
  candidates: Readonly<Record<string, readonly WorkflowOutputCandidate[] | undefined>>
  artifacts: Readonly<Record<string, CanvasGenerationArtifact | undefined>>
  catalog: CanvasCatalogCapabilityAdapter
  /**
   * Main-authored content identities for static assets. Renderers deliberately
   * do not receive local content hashes, so a Main acceptance boundary may
   * supply them without mutating the persisted canvas document.
   */
  staticAssetContentIdentities?: Readonly<Record<string, string | undefined>>
  /**
   * Main-authored media facts for embedded source assets. This is required for
   * a video node's own sourceAsset because WorkflowEmbeddedAsset intentionally
   * does not persist a renderer-claimable media type.
   */
  assetMediaKinds?: Readonly<Record<string, Exclude<CanvasMediaKind, 'text'> | undefined>>
  invocationInputs?: readonly GenerationInvocationInputSnapshot[]
  invocationConfiguration?: Readonly<{
    count: number
    editSizeOverride?: string
  }>
}>

export type CompileCanvasGraphResult =
  | Readonly<{ ok: true; snapshot: GenerationInputSnapshot }>
  | Readonly<{ ok: false; diagnostics: readonly CanvasGraphDiagnostic[] }>
