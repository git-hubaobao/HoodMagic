import type { DirectorRenderSnapshot, DirectorRecovery, DirectorRecoveryChoice, DirectorRecoverySave, DirectorScene, DirectorSceneContent, DirectorScenePage, DirectorSceneQuery, DirectorSceneSave, DirectorSceneVersion } from '../../../shared/workbench/director'

import type { LibraryEntry } from '../../../shared/workbench/libraryContracts'

export type DirectorOutputRecord = Readonly<{ exportId: string; contentId: string; snapshot: DirectorRenderSnapshot; createdAt: string }>

/** Main/worker-only calls. No renderer can create scene identities or bypass native publication. */
export type DirectorStoreCalls = {
  /** Startup-only cleanup of uncommitted texture leases, before renderer editing begins. */
  recoverDirectorTextureImports: { input: Record<string, never>; result: number }
  getDirectorOutput: { input: { exportId: string }; result: DirectorOutputRecord | undefined }
  publishDirectorOutput: { input: { exportId: string; contentId: string; snapshot: DirectorRenderSnapshot }; result: LibraryEntry }
  listDirectorScenes: { input: DirectorSceneQuery; result: DirectorScenePage }
  getDirectorScene: { input: { sceneId: string }; result: DirectorScene | undefined }
  createDirectorScene: { input: { operationId: string; sceneId: string; content: DirectorSceneContent; derivedFrom?: NonNullable<DirectorScene['derivedFrom']> }; result: DirectorScene }
  saveDirectorScene: { input: DirectorSceneSave; result: DirectorScene }
  pushInDirectorShot: { input: { operationId: string; sceneId: string; expectedRevision: number; shotId: string }; result: DirectorScene }
  purgeDirectorScene: {input: {operationId:string; sceneId:string; expectedRevision:number}; result: {sceneId:string; deleted:true}}
  trashDirectorScene: { input: { operationId: string; sceneId: string; expectedRevision: number; restore: boolean }; result: DirectorScene }
  listDirectorRecoveries: { input: { sceneId: string }; result: readonly DirectorRecovery[] }
  checkpointDirectorScene: { input: DirectorRecoverySave; result: DirectorRecovery }
  restoreDirectorRecovery: { input: DirectorRecoveryChoice; result: DirectorScene }
  discardDirectorRecovery: { input: DirectorRecoveryChoice; result: void }
  listDirectorVersions: { input: { sceneId: string }; result: readonly DirectorSceneVersion[] }
  restoreDirectorVersion: { input: { operationId: string; sceneId: string; expectedRevision: number; sourceRevision: number }; result: DirectorScene }
}
