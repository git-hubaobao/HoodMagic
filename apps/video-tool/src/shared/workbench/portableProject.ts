import type { WorkflowDocument, WorkflowEdge, WorkflowGroup, WorkflowNode, WorkflowViewport, WorkflowTextVideoProcessing, WorkflowTextAudioAttachment } from '@hoodmagic/video-core'
import type { ImportedResultContent, ImportedResultMedia, ImportedResultSnapshot } from './importedResults'

export const PORTABLE_PROJECT_FORMAT = 'hoodmagic-project' as const
export const PORTABLE_PROJECT_VERSION = 1 as const
export const PORTABLE_STORYBOARD_PROJECT_VERSION = 2 as const
export const PORTABLE_STORYBOARD_CANVAS_SCHEMA = 'hoodmagic-canvas-intent/2' as const
export const PORTABLE_STORYBOARD_DOCUMENT = 'canvas/storyboards.json' as const
export const PORTABLE_CANVAS_SCHEMA = 'hoodmagic-canvas-intent/1' as const
export const PORTABLE_PROJECT_DOCUMENTS = Object.freeze({ canvas: 'canvas/document.json', results: 'canvas/results.json', materials: 'canvas/materials.json', inputs: 'canvas/inputs.json' })
export type PortableProjectFile = Readonly<{ path: string; role: 'original' | 'text' | 'scene' | 'preview' | 'metadata'; mimeType: string; sha256: string; sizeBytes: number }>
export type PortableExternalDependency = Readonly<{
  id: string; kind: 'missing_original' | 'remote_asset' | 'provider_asset' | 'private_link' | 'voice_resource'
  label: string; reason: string; references: readonly { nodeId: string; slot: string }[]
}>
export type PortableRuntimeBindingHint = Readonly<{
  nodeId: string; mediaKind: ImportedResultMedia; providerLabel?: string; modelLabel?: string
  requiredCapabilities: readonly string[]; requiresVoiceBinding?: boolean
}>
export type PortableBlueprintInfo = Readonly<{
  format: 'hoodmagic-canvas-template/1'; version: number; description: string; tags: readonly string[]; favorite: boolean
  includesExamples: boolean; requiredSlots: readonly import('./templates').TemplateRequiredSlot[]
}>
export type PortableProjectManifest = Readonly<{
  format: typeof PORTABLE_PROJECT_FORMAT; formatVersion: typeof PORTABLE_PROJECT_VERSION | typeof PORTABLE_STORYBOARD_PROJECT_VERSION
  packageId: string; title: string; createdAt: string; producerVersion: string
  sequenceAv?: import('./templates').SequenceAvTemplate
  canvasSchema: typeof PORTABLE_CANVAS_SCHEMA | typeof PORTABLE_STORYBOARD_CANVAS_SCHEMA
  documents: typeof PORTABLE_PROJECT_DOCUMENTS & { readonly storyboards?: typeof PORTABLE_STORYBOARD_DOCUMENT }
  files: readonly PortableProjectFile[]
  externalDependencies: readonly PortableExternalDependency[]
  runtimeBindingHints: readonly PortableRuntimeBindingHint[]
  blueprint?: PortableBlueprintInfo
}>
/** This schema is versioned separately from both the internal graph and SQLite. */
export type PortableCanvasIntent = Readonly<{
  schema: typeof PORTABLE_CANVAS_SCHEMA | typeof PORTABLE_STORYBOARD_CANVAS_SCHEMA; name: string; viewport: WorkflowViewport
  nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[]; groups: readonly WorkflowGroup[]
  archivedEdges?: readonly WorkflowEdge[]
}>
export type PortableProjectMaterial = Readonly<{
  id: string; name: string; mediaKind: ImportedResultMedia; content: ImportedResultContent
  fromResult?: { snapshotId: string; outputId: string }
  /** Typed edge into this package's frozen director scene input. */
  directorExportId?: string
  /** Display provenance only. Import never recreates a source profile's cloud connection. */
  libraryOrigin?: 'local' | 'cloud'
}>
export type PortableProjectInput = Readonly<{
  /** Content-addressed input IDs are immutable byte identities, not mutable instance IDs. */
  inputId: string; kind: 'image' | 'markdown' | 'document' | 'video' | 'audio' | 'video_document' | 'video_annotation' | 'scene' | 'transfer_original'
  name: string; content: ImportedResultContent
  descriptor: Readonly<Record<string, string | number | boolean | WorkflowTextVideoProcessing | WorkflowTextAudioAttachment['processing']>>
}>
/** Histories of native and Chat-transferred generation nodes, including hidden material origins.
 * Foreign history is restored as non-executing result transfers, never supplier attempts.
 * These Main-only frozen snapshots are not part of imported-result Renderer summaries.
 */
export type PortableTransferredHistory = Readonly<{
  nodeId: string
  archivedAttempts?: readonly Readonly<{
    attemptId: string
    submissionSequence: number
    originalStatus: Exclude<import('@hoodmagic/generation-core').GenerationRunStatus, 'succeeded'>
    acceptedAt: string
    updatedAt: string
    inputSnapshot: import('@hoodmagic/generation-core').JsonObject
    configurationSnapshot: import('@hoodmagic/generation-core').JsonObject
  }>[]
  selection?: Readonly<{ snapshotId: string; outputId: string; policy: 'auto_latest_success' | 'pinned' }>
  versions: readonly Readonly<{
    snapshotId: string
    submissionSequence: number
    originalPurpose: 'generation' | 'result_transfer'
    inputSnapshot: import('@hoodmagic/generation-core').JsonObject
    configurationSnapshot: import('@hoodmagic/generation-core').JsonObject
    outputMetadata: Readonly<Record<string, import('@hoodmagic/generation-core').JsonObject>>
    /** Separate video snapshots, never mixed into an audio run's primary outputs. */
    associatedOutputs?: readonly Readonly<{ parentOutputId: string; snapshotId: string; outputId: string; role: 'soundtrack_video' }>[]
  }>[]
}>
export type PortableProjectBundle = Readonly<{
  manifest: PortableProjectManifest; canvas: PortableCanvasIntent
  results: readonly ImportedResultSnapshot[]; materials: readonly PortableProjectMaterial[]; inputs: readonly PortableProjectInput[]
  transferredHistories?: readonly PortableTransferredHistory[]
  storyboards?: import('./portableStoryboard').PortableStoryboardDocument
}>
export type ProjectImportDestination = Readonly<{ kind: 'new_canvas' } | { kind: 'current_canvas'; workspaceItemId: string; workflowId: string; expectedRevision: number }>
export type PortableProjectInspection = Readonly<{
  destination?: ProjectImportDestination
  operationId: string; packageId: string; title: string; format: 'folder' | 'zip'
  unsupportedNodeCount?: number
  nodeCount: number; edgeCount: number; materialCount: number; outputCount: number; originalBytes: number
  externalDependencies: readonly PortableExternalDependency[]; runtimeBindingHints: readonly PortableRuntimeBindingHint[]
  state: 'inspected' | 'allocating' | 'prepared' | 'publishing' | 'published' | 'cancelled' | 'failed'
  published?: { workspaceItemId: string; workflowId: string }
}>
export type ProjectTransferProgress = Readonly<{ operationId: string; phase: string; completed: number; total: number; bytes: number }>
export type CanvasProjectExportRequest = Readonly<{ operationId: string; workspaceItemId: string; expectedRevision: number; format: 'folder' | 'zip' }>
export type ProjectExportOriginal = Readonly<{
  contentId: string; label: string; sha256: string; sizeBytes: number
  adoptedPorts: readonly import('@hoodmagic/video-core').EditSequenceOutputPort[]
}>
export type CanvasProjectExportInspection = Readonly<{
  operationId: string; workspaceItemId: string; graphRevision: number; title: string; format: 'folder' | 'zip'; snapshotCreatedAt: string
  state: 'captured' | 'writing' | 'completed' | 'cancelled'; nodeCount: number; outputCount: number; fileCount: number; originalBytes: number; totalBytes: number
  originals?: readonly ProjectExportOriginal[]
  offlineComplete: boolean; externalDependencies: readonly PortableExternalDependency[]; runtimeBindingHints: readonly PortableRuntimeBindingHint[]
}>
export type PendingCanvasProjectExport = Readonly<{ request: CanvasProjectExportRequest; title: string; acceptedAt: string }>
export type PortableProjectApi = Readonly<{
  prepareCanvasProjectExport(request: CanvasProjectExportRequest): Promise<CanvasProjectExportInspection>
  getCanvasProjectExport(operationId: string): Promise<CanvasProjectExportInspection | undefined>
  listCanvasProjectExports(): Promise<readonly CanvasProjectExportInspection[]>
  listPendingCanvasProjectExports(): Promise<readonly PendingCanvasProjectExport[]>
  exportCanvasProject(request: CanvasProjectExportRequest & { allowExternalDependencies?: boolean }): Promise<{ cancelled: boolean; files?: number; bytes?: number }>
  inspectCanvasProject(request: { operationId: string; format: 'folder' | 'zip'; destination?: ProjectImportDestination }): Promise<PortableProjectInspection | undefined>
  getCanvasProjectImport(operationId: string): Promise<PortableProjectInspection | undefined>
  publishCanvasProject(request: { operationId: string; title?: string; confirmedExternalDependencyIds?: readonly string[] }): Promise<{ workspaceItemId: string; workflow: WorkflowDocument; beforeWorkflow?: WorkflowDocument }>
  cancelCanvasProjectImport(operationId: string): Promise<void>
  cancelProjectTransfer(operationId: string): Promise<void>
  listCanvasProjectImports(): Promise<readonly PortableProjectInspection[]>
  onProjectTransferProgress(listener: (progress: ProjectTransferProgress) => void): () => void
}>
