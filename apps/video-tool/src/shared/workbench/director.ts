import type { CharacterBodyType } from './directorStage/bodyTypes'
import type { PosePresetId } from './directorStage/poses'

export type DirectorActor = Readonly<{
  version: 1; body: CharacterBodyType; pose: PosePresetId; gait: 'still' | 'walk' | 'run'
  joints: Readonly<Record<string, number>>
}>
export type DirectorMesh = Readonly<{ version: 1; source: 'obj' | 'fbx' | 'solid'; triangles: readonly number[] }>
export const DIRECTOR_STAGE = { format: 'hoodmagic.director', version: 2 } as const
export const DEFAULT_ACTOR: DirectorActor = { version: 1, body: 'mannequin', pose: 'stand', gait: 'still', joints: {} }
export type DirectorVector3 = readonly [number, number, number]
/** Normalized quaternion (x, y, z, w); camera forward is local -Z. */
export type DirectorQuaternion = readonly [number, number, number, number]
export const DIRECTOR_OBJECT_KINDS = ['floor', 'wall', 'door', 'window', 'box', 'sphere', 'cylinder', 'person', 'chair', 'table', 'image_plane'] as const
export type DirectorObjectKind = typeof DIRECTOR_OBJECT_KINDS[number]
export type DirectorPositionKeyframe = Readonly<{ frame: number; position: DirectorVector3 }>
export type DirectorObject = Readonly<{
  id: string; name: string; kind: DirectorObjectKind
  position: DirectorVector3; quaternion: DirectorQuaternion; scale: DirectorVector3
  color: string; visible: boolean; locked: boolean; textureAssetId?: string
  /** Absolute world positions; absent means the legacy static position. */
  actor?: DirectorActor; groupId?: string; mesh?: DirectorMesh
  positionKeys?: readonly DirectorPositionKeyframe[]
}>
export type DirectorCameraKeyframe = Readonly<{
  frame: number; position: DirectorVector3; quaternion: DirectorQuaternion; target: DirectorVector3; focalLengthMm: number
  /** Composition width / height inside the fixed export raster; absent uses output aspect. */
  aspectRatio?: number
}>
export type DirectorCamera = Readonly<{
  id: string; name: string; sensorWidthMm: number; orientation: 'target' | 'quaternion'
  interpolation?: 'linear' | 'smooth'
  /** World-space translation binding plus a fixed world-space offset. */
  travelWithTarget?: boolean
  targetObjectId?: string
  targetOffset?: DirectorVector3
  keyframes: readonly DirectorCameraKeyframe[]
}>
export type DirectorShot = Readonly<{ id: string; name: string; cameraId: string; firstFrame: number; lastFrame: number }>
export type DirectorAssetReference = Readonly<{
  id: string; contentId: string; sha256: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  sizeBytes: number; name: string
}>
export type DirectorSceneContent = Readonly<{
  stage?: typeof DIRECTOR_STAGE
  desk?: Readonly<{ format: 'agentic-3d-director/v1'; project: import('./agenticProject').DeskProject }>
  panoramaId?: string
  version: 1; title: string; unit: 'meter'; upAxis: 'Y'
  objects: readonly DirectorObject[]; cameras: readonly DirectorCamera[]; shots: readonly DirectorShot[]
  activeShotId: string; timeline: Readonly<{ fps: 24 | 30; frameCount: number }>
  environment: Readonly<{ background: string; ambientIntensity: number; keyLightIntensity: number; keyLightPosition: DirectorVector3; shadows: boolean }>
  assetReferences: readonly DirectorAssetReference[]
  /** Editor output intent. Older saved scenes retain their exact content hash when absent. */
  exportPreset?: DirectorExportSpec
  /** Recoverable camera edits at an unrecorded time; never silently exported. */
  pendingCameraPose?: Readonly<{ cameraId: string; pose: DirectorCameraKeyframe }>
}>
export type DirectorScene = Readonly<{
  id: string; revision: number; content: DirectorSceneContent; createdAt: string; updatedAt: string; deletedAt?: string
  /** Editing an old export creates a new scene; it never replaces the current original. */
  derivedFrom?: Readonly<{ sceneId: string; sceneRevision: number; exportId: string }>
}>
export type DirectorScenePreview = Readonly<{ frame: number; dataUrl: string }>
export type DirectorSceneSummary = Readonly<{
  id: string; revision: number; title: string; createdAt: string; updatedAt: string; deletedAt?: string
  objectCount: number; cameraCount: number; shotCount: number; durationSeconds: number
  preview?: DirectorScenePreview
}>
export type DirectorSceneQuery = Readonly<{ search?: string; trash?: boolean; cursor?: string; limit?: number }>
export type DirectorScenePage = Readonly<{ items: readonly DirectorSceneSummary[]; total: number; revision: number; nextCursor?: string }>
export type DirectorSceneCreate = Readonly<{ operationId: string; title: string; editor?: 'agentic'; project?: import('./agenticProject').DeskProject; copy?: Readonly<{ sceneId: string; expectedRevision: number }> }>
export type DirectorSceneSave = Readonly<{
  operationId: string; sceneId: string; expectedRevision: number; content: DirectorSceneContent
  recovery?: Readonly<{ id: string; expectedRevision: number }>
  preview?: DirectorScenePreview
}>
export type DirectorRecovery = Readonly<{
  id: string; sceneId: string; clientId: string; revision: number; baseRevision: number
  content: DirectorSceneContent; createdAt: string; updatedAt: string
}>
export type DirectorRecoverySave = Readonly<{
  operationId: string; sceneId: string; clientId: string; expectedRevision: number; baseRevision: number; content: DirectorSceneContent
}>
export type DirectorRecoveryChoice = Readonly<{ operationId: string; sceneId: string; recoveryId: string; expectedRecoveryRevision: number; expectedSceneRevision: number }>
export type DirectorSceneVersion = Readonly<{ sceneId: string; revision: number; content: DirectorSceneContent; savedAt: string }>
export type DirectorExportSpec = Readonly<{ resolution: '720p' | '1080p'; aspect: '16:9' | '9:16' | '1:1'; fps: 24 | 30 }>
export type DirectorTrajectoryView = Readonly<{ kind: 'top' | 'side' }> | Readonly<{ kind: 'editor'; position: DirectorVector3; target: DirectorVector3 }>
export type DirectorExportRequest = Readonly<{
  operationId: string; sceneId: string; expectedRevision: number; shotId: string; spec: DirectorExportSpec
  kind: 'video' | 'image'; imageFrame?: number; trajectory?: DirectorTrajectoryView
}>
export type DirectorRenderSnapshot = Readonly<{
  version: 1; sceneId: string; sceneRevision: number; scene: DirectorSceneContent; sceneHash: string
  shotId: string; cameraId: string; firstFrame: number; lastFrame: number
  spec: DirectorExportSpec; width: number; height: number; frameCount: number; imageFrame?: number; kind: 'video' | 'image'; trajectory?: DirectorTrajectoryView
}>
export type DirectorExportState = 'queued' | 'rendering' | 'encoding' | 'verifying' | 'publishing' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
export type DirectorExport = Readonly<{
  id: string; sceneId: string; sceneRevision: number; sceneHash: string; title: string; shotId: string; cameraId: string
  kind: 'video' | 'image'; state: DirectorExportState; revision: number; createdAt: string; updatedAt: string
  width: number; height: number; fps: 24 | 30; frameCount: number; completedFrames: number
  firstFrame: number; lastFrame: number; durationSeconds: number; errorCode?: string
  entryId?: string; contentId?: string; previewUrl?: string; thumbnailUrl?: string; videoSha256?: string
}>
export type DirectorExportOriginal = Readonly<{ scene: DirectorScene; snapshot: DirectorRenderSnapshot; export: DirectorExport }>
export type DirectorAddTexture = Readonly<{ sceneId: string; entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision?: number }>
export type DirectorReferenceTarget = Readonly<{
  operationId: string; exportId: string; target: Readonly<{ kind: 'chat'; workspaceItemId: string; expectedDraftRevision: number } | { kind: 'canvas'; workspaceItemId: string; expectedGraphRevision: number }>
}>
export type DirectorReferenceReceipt = Readonly<{ operationId: string; entryId: string; workspaceItemId: string; nodeId?: string; draftRevision?: number }>
export type DirectorStageRequest = Readonly<{
  action: 'publish' | 'lookup'; workspaceItemId: string; stageId: string; exportId: string
  port: 'motion_video' | 'camera_frame'; expectedGraphRevision: number
}>
export type DirectorStageReceipt = Readonly<{
  operationId: string; workspaceItemId: string; stageId: string; exportId: string
  nodeId: string; assetId: string; graphRevision: number
}>
export type SolidModelRequest = {
  shape: 'box' | 'cylinder' | 'sphere' | 'cone' | 'extrude' | 'revolve' | 'sweep' | 'program'
  source?: string
  assets?: string[]
  profile?: number[][]
  rail?: number[][]
  dimensions: [number, number, number]
  bevel?: number
  holeRadius?: number
}
export type SolidMesh = { colors?: number[] | undefined; diagnostics?: string | undefined; source: string; version: string; sha256: string; triangles: number[] }

export type DirectorApi = Readonly<{
  pickSolidAsset(): Promise<string | null>
  exportSolid(request: {source:string; format:'glb'|'stl'|'obj'|'step'|'3mf'|'svg'|'png'; assets?:string[]}): Promise<boolean>
  buildSolidModel(request: SolidModelRequest): Promise<SolidMesh>
  listDirectorScenes(query: DirectorSceneQuery): Promise<DirectorScenePage>
  getDirectorScene(sceneId: string): Promise<DirectorScene>
  createDirectorScene(request: DirectorSceneCreate): Promise<DirectorScene>
  saveDirectorScene(request: DirectorSceneSave): Promise<DirectorScene>
  purgeDirectorScene(request: { operationId: string; sceneId: string; expectedRevision: number }): Promise<{sceneId: string; deleted: true}>
  trashDirectorScene(request: { operationId: string; sceneId: string; expectedRevision: number; restore: boolean }): Promise<DirectorScene>
  listDirectorRecoveries(sceneId: string): Promise<readonly DirectorRecovery[]>
  checkpointDirectorScene(request: DirectorRecoverySave): Promise<DirectorRecovery>
  restoreDirectorRecovery(request: DirectorRecoveryChoice): Promise<DirectorScene>
  discardDirectorRecovery(request: DirectorRecoveryChoice): Promise<void>
  listDirectorVersions(sceneId: string): Promise<readonly DirectorSceneVersion[]>
  restoreDirectorVersion(request: { operationId: string; sceneId: string; expectedRevision: number; sourceRevision: number }): Promise<DirectorScene>
  saveDeskMedia(input:{sceneId:string;expectedRevision:number;format:'png'|'webm'|'mp4';bytes:Uint8Array}):Promise<{cancelled:boolean}>
  chooseDeskFiles(request: { sceneId:string; expectedRevision:number; kind:'model'|'panorama'|'project' }): Promise<null | {project:import('./agenticProject').DeskProject; name:string} | {name:string; url:string; textures:Record<string,string>}>
  chooseDirectorProp(request: { sceneId: string; expectedRevision: number; language: 'zh' | 'en' }): Promise<Readonly<{ source: 'obj' | 'fbx'; name: string; bytes: Uint8Array }> | null>
  importDirectorTexture(request: DirectorAddTexture): Promise<DirectorAssetReference>
  readDirectorTexture(asset: DirectorAssetReference): Promise<{ bytes: Uint8Array; mimeType: string }>
  exportDirectorKeyframes(request: DirectorExportRequest): Promise<{ cancelled: boolean; count: number }>
  startDirectorExport(request: DirectorExportRequest): Promise<DirectorExport>
  getDirectorExport(exportId: string): Promise<DirectorExport>
  listDirectorExports(sceneId?: string): Promise<readonly DirectorExport[]>
  cancelDirectorExport(exportId: string): Promise<DirectorExport>
  retryDirectorExport(request: { operationId: string; exportId: string }): Promise<DirectorExport>
  exportDirectorOriginal(exportId: string): Promise<{ cancelled: boolean }>
  openDirectorExportScene(exportId: string): Promise<DirectorScene>
  copyDirectorExportScene(request: { operationId: string; exportId: string }): Promise<DirectorScene>
  attachDirectorExport(request: DirectorReferenceTarget): Promise<DirectorReferenceReceipt>
  directorStageOutput(request: DirectorStageRequest): Promise<DirectorStageReceipt | null>
  lookupDirectorRender(operationId: string): Promise<DirectorExport>
  prepareDirectorCanvasAsset(exportId: string): Promise<{ assetId: string }>
  onDirectorChanged(callback: (sceneId: string) => void): () => void
}>
