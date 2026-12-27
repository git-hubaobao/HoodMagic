/** Animation identities are independent from workflow, assistant and provider runs. */
export type AnimationParameter = Readonly<{ key: string; label: string; type: 'number' | 'string' | 'color'; default: number | string; min?: number; max?: number }>
export type AnimationKeyframe = Readonly<{ frame: number; value: number; easing: 'linear' | 'ease-in' | 'ease-out' | 'step' }>
export type AnimationTransform = Readonly<{ x: number; y: number; scale: number; rotation: number; opacity: number }>
export type AnimationLayer = Readonly<{
  id: string; name: string; kind: 'text' | 'shape' | 'image' | 'video' | 'code'; visible: boolean
  startFrame: number; endFrame: number; transform: AnimationTransform
  text: string; color: string; width: number; height: number; fontSize: number; assetId?: string
  keyframes: Readonly<Partial<Record<keyof AnimationTransform, readonly AnimationKeyframe[]>>>
}>
export type AnimationAsset = Readonly<{ id: string; contentId: string; sha256: string; mimeType: string; name: string }>
export type AnimationAudioTrack = Readonly<{ id: string; assetId: string; startFrame: number; trimStartSeconds: number; durationFrames: number; volume: number }>
export type AnimationContent = Readonly<{
  title: string; width: number; height: number; fps: number; frameCount: number; background: string; seed: number
  source: string; parameters: readonly AnimationParameter[]; values: Readonly<Record<string, number | string>>
  layers: readonly AnimationLayer[]; assets: readonly AnimationAsset[]; audio: readonly AnimationAudioTrack[]
}>
export type AnimationDocument = Readonly<{ id: string; revision: number; content: AnimationContent; createdAt: string; updatedAt: string; deletedAt?: string }>
export type AnimationVersion = Readonly<{ animationId: string; revision: number; content: AnimationContent; createdAt: string }>
export type AnimationCreate = Readonly<{ operationId: string; title: string; template: 'blank' | 'title' | 'product' | 'information' | 'remotion-title'; width?: number; height?: number; fps?: number; frameCount?: number }>
export type AnimationSave = Readonly<{ operationId: string; animationId: string; expectedRevision: number; content: AnimationContent; editorId?: string }>
export type AnimationRevisionRequest = Readonly<{ operationId: string; animationId: string; expectedRevision: number }>
export type AnimationCatalogQuery = Readonly<{ search?: string; trash?: boolean; projectId?: string; sort?: 'updated' | 'title'; limit?: number; cursor?: string }>
export type AnimationCatalogItem = Readonly<{ id: string; revision: number; title: string; width: number; height: number; fps: number; frameCount: number; updatedAt: string; deletedAt?: string; previewUrl?: string; projectIds: readonly string[] }>
export type AnimationCatalogPage = Readonly<{ items: readonly AnimationCatalogItem[]; total: number; nextCursor?: string }>
/** Main resolves destinations from the same authoritative rows that block deletion. */
export type AnimationBlockerTarget =
  | Readonly<{ kind: 'animation'; id: string }>
  | Readonly<{ kind: 'storyboard'; id: string; rowId?: string }>
  | Readonly<{ kind: 'director'; id: string }>
  | Readonly<{ kind: 'assistant'; projectId: string; sessionId?: string; documentId?: string }>
export type AnimationLifecycleBlocker = Readonly<{ code: string; kind: string; id: string; detail: string; target?: AnimationBlockerTarget }>
export type AnimationDeletionImpact = Readonly<{ animationId: string; title: string; revision: number; deletedAt?: string; impactFingerprint: string; canTrash: boolean; canPurge: boolean; blockers: readonly AnimationLifecycleBlocker[]; projectLinks: readonly Readonly<{ id: string; projectId: string }>[]; retainedRenders: readonly Readonly<{ id: string; state: AnimationRenderState; contentId?: string; entryId?: string }>[]; retainedContentIds: readonly string[]; versionCount: number }>
export type AnimationPurgeRequest = AnimationRevisionRequest & Readonly<{ impactFingerprint: string; confirmation: 'PERMANENTLY_DELETE_ANIMATION' }>
export type AnimationPurgeReceipt = Readonly<{ operationId: string; animationId: string; revision: number; purgedAt: string; impactFingerprint: string; retainedRenderIds: readonly string[]; retainedContentIds: readonly string[] }>
export type AnimationEditorLease = Readonly<{ animationId: string; editorId: string; action: 'acquire' | 'release' }>
export type AnimationCompileDiagnostic = Readonly<{ line: number; column: number; message: string; code: number }>
export type AnimationCompilation = Readonly<{ ok: boolean; sourceHash: string; compiler: string; javascript: string; diagnostics: readonly AnimationCompileDiagnostic[] }>
export type AnimationRenderRequest = Readonly<{ operationId: string; animationId: string; expectedRevision: number; format: 'mp4' | 'png'; frame?: number; editorId?: string }>
export type AnimationRenderState = 'queued' | 'compiling' | 'rendering' | 'encoding' | 'verifying' | 'publishing' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted'
/** Safe reproducibility facts, frozen at admission. Font bytes and absolute
 * executable/font paths remain in Main and never enter a project archive. */
export type AnimationEnvironmentSnapshot = Readonly<{
  version: 1; fingerprint: string; capturedAt: string
  compiler: Readonly<{ name: 'typescript' | 'esbuild'; version: string }>
  renderer: Readonly<{ engine: 'HoodMagic Canvas2D' | 'Remotion Player'; version: '1' | '4.0.544'; electron: string; chromium: string; platform: string; arch: string }>
  encoder: Readonly<{ packageName: '@ffmpeg-installer/win32-x64'; packageVersion: string; version: string; sha256: string }>
  fonts: readonly Readonly<{ family: 'Arial' | 'Microsoft YaHei'; fileName: string; source: 'Windows system font'; sha256: string }>[]
  libraries: readonly Readonly<{ name: string; version: string }>[]
}>
export type AnimationRender = Readonly<{
  id: string; animationId: string; sourceRevision: number; sourceHash: string; environment: string; format: 'mp4' | 'png'
  /** Optional only for existing/imported historical records. New renders require it. */
  environmentSnapshot?: AnimationEnvironmentSnapshot; frame?: number
  snapshot: AnimationContent; state: AnimationRenderState; completedFrames: number; totalFrames: number
  contentId?: string; entryId?: string; previewUrl?: string; error?: string; createdAt: string; updatedAt: string
}>
export type AnimationPreview = Readonly<{ animationId: string; revision: number; sourceHash: string; frame: number; dataUrl: string }>
export type AnimationAudioRead = Readonly<{ animationId: string; expectedRevision: number; assetId: string }>
/** Audio bytes are resolved by Main from the current document, never a renderer path or URL. */
export type AnimationAudioOriginal = Readonly<{ animationId: string; revision: number; assetId: string; contentId: string; mimeType: string; bytes: Uint8Array }>
export type AnimationEnvironmentComponent = Readonly<{ id: 'compiler' | 'renderer' | 'encoder' | 'font_arial' | 'font_yahei'; status: 'available' | 'missing' | 'unsupported' | 'failed'; version?: string; message: string }>
export type AnimationEnvironment = Readonly<{ compiler: string; renderer: string; encoder: string; fonts: readonly string[]; libraries: readonly string[]; components: readonly AnimationEnvironmentComponent[]; snapshot?: AnimationEnvironmentSnapshot; cache: Readonly<{ compiles: number; previews: number }>; maxDimension: number; maxSeconds: number; available: boolean; error?: string }>
export type AnimationEnvironmentLog = Readonly<{ id: string; runId: string; createdAt: string; action: string; status: 'passed' | 'blocked' | 'failed'; code: string; details: Readonly<Record<string, string | number | boolean>> }>
export type AnimationEnvironmentManagement = Readonly<{ operationId: string; action: 'repair' | 'clear_cache' }>
export type AnimationEnvironmentManagementResult = Readonly<{ operationId: string; action: 'repair' | 'clear_cache'; status: 'passed' | 'blocked' | 'failed'; code: string; environment: AnimationEnvironment; removed: Readonly<{ compiles: number; previews: number }> }>
export type AnimationImport = Readonly<{ title: string; project: import('./remotionProject').SceneProject; options: readonly Readonly<{id:string; width:number; height:number; fps:number; frameCount:number}>[] }>
export interface AnimationApi {
  pickSceneDirectory?(): Promise<AnimationImport | undefined>
  list(): Promise<readonly AnimationDocument[]>
  listCatalog(query: AnimationCatalogQuery): Promise<AnimationCatalogPage>
  get(animationId: string): Promise<AnimationDocument>
  create(input: AnimationCreate): Promise<AnimationDocument>
  save(input: AnimationSave): Promise<AnimationDocument>
  rename(input: AnimationRevisionRequest & Readonly<{ title: string }>): Promise<AnimationDocument>
  duplicate(input: AnimationRevisionRequest & Readonly<{ title?: string }>): Promise<AnimationDocument>
  trash(input: AnimationRevisionRequest): Promise<AnimationDocument>
  restoreTrashed(input: AnimationRevisionRequest): Promise<AnimationDocument>
  deletionImpact(animationId: string): Promise<AnimationDeletionImpact>
  purge(input: AnimationPurgeRequest): Promise<AnimationPurgeReceipt>
  editorLease(input: AnimationEditorLease): Promise<void>
  setProjects(input: AnimationRevisionRequest & Readonly<{ projectIds: readonly string[] }>): Promise<AnimationDocument>
  versions(animationId: string): Promise<readonly AnimationVersion[]>
  restore(input: { operationId: string; animationId: string; expectedRevision: number; sourceRevision: number; editorId?: string }): Promise<AnimationDocument>
  compile(input: { animationId: string; expectedRevision: number }): Promise<AnimationCompilation>
  preview(input: { animationId: string; expectedRevision: number; sourceRevision?: number; frame: number }): Promise<AnimationPreview>
  readAudio(input: AnimationAudioRead): Promise<AnimationAudioOriginal>
  render(input: AnimationRenderRequest): Promise<AnimationRender>
  renders(animationId: string): Promise<readonly AnimationRender[]>
  cancel(renderId: string): Promise<AnimationRender>
  importAsset(input: { animationId: string; expectedRevision: number; operationId: string; editorId?: string; selection?: import('../workbench/libraryContracts').LibraryOriginalSelection }): Promise<AnimationDocument>
  exportFile(renderId: string): Promise<void>
  motionTools(): Promise<MotionToolsStatus>
  installBlender(): Promise<MotionToolsStatus>
  cancelBlenderInstall(): Promise<MotionToolsStatus>
  environment(): Promise<AnimationEnvironment>
  manageEnvironment(input: AnimationEnvironmentManagement): Promise<AnimationEnvironmentManagementResult>
  environmentLogs(): Promise<readonly AnimationEnvironmentLog[]>
}

export const ANIMATION_CHANNEL = 'creative:animation'
export type MotionToolsStatus = Readonly<{
  python: string
  blender: string
  managed: boolean
  phase: 'idle' | 'checking' | 'downloading' | 'extracting' | 'ready' | 'failed' | 'cancelling' | 'cancelled'
  progress?: number
  target?: string
  failure?: 'network' | 'integrity' | 'disk' | 'runtime'
}>
export type AnimationAction = keyof AnimationApi
