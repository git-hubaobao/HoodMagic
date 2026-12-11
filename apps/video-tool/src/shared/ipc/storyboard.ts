import type { StoryboardApi } from '../workbench/storyboardContracts'
export const STORYBOARD_IPC = Object.freeze({
  prepareStoryboardCover: 'hoodmagic:storyboard:prepareStoryboardCover',
  importStoryboardPackage: 'hoodmagic:storyboard:importStoryboardPackage',
  exportStoryboardPackage: 'hoodmagic:storyboard:exportStoryboardPackage',
  exportStoryboardExcel: 'hoodmagic:storyboard:exportStoryboardExcel',
  importStoryboardDraftReference: 'hoodmagic:storyboard:importStoryboardDraftReference',
  attachStoryboardDraftLibrarySelection: 'hoodmagic:storyboard:attachStoryboardDraftLibrarySelection',
  getStoryboardDraftReferencePreviews: 'hoodmagic:storyboard:getStoryboardDraftReferencePreviews',
  getStoryboardDocumentReferenceText: 'hoodmagic:storyboard:getStoryboardDocumentReferenceText',
  listCanvasStoryboardSnapshots: 'hoodmagic:storyboard:listCanvasStoryboardSnapshots',
  previewCanvasStoryboardInput: 'hoodmagic:storyboard:previewCanvasStoryboardInput',
  getStoryboardCellPreviews: 'hoodmagic:storyboard:getStoryboardCellPreviews',
  createStoryboardOnCanvas: 'hoodmagic:storyboard:createStoryboardOnCanvas',
  addStoryboardToCanvas: 'hoodmagic:storyboard:addStoryboardToCanvas',
  detachStoryboardInput: 'hoodmagic:storyboard:detachStoryboardInput',
  listStoryboardBooks: 'hoodmagic:storyboard:listStoryboardBooks',
  getStoryboardBook: 'hoodmagic:storyboard:getStoryboardBook',
  createStoryboardBook: 'hoodmagic:storyboard:createStoryboardBook',
  duplicateStoryboardBook: 'hoodmagic:storyboard:duplicateStoryboardBook',
  trashStoryboardBook: 'hoodmagic:storyboard:trashStoryboardBook',
  purgeStoryboardBook: 'hoodmagic:storyboard:purgeStoryboardBook',
  applyStoryboardCommand: 'hoodmagic:storyboard:applyStoryboardCommand',
  getStoryboardSheetWindow: 'hoodmagic:storyboard:getStoryboardSheetWindow',
  listStoryboardCellVersions: 'hoodmagic:storyboard:listStoryboardCellVersions',
  undoStoryboardCommand: 'hoodmagic:storyboard:undoStoryboardCommand',
  redoStoryboardCommand: 'hoodmagic:storyboard:redoStoryboardCommand',
  listStoryboardCheckpoints: 'hoodmagic:storyboard:listStoryboardCheckpoints',
  restoreStoryboardCheckpoint: 'hoodmagic:storyboard:restoreStoryboardCheckpoint',
  getStoryboardViewPreferences: 'hoodmagic:storyboard:getStoryboardViewPreferences',
  saveStoryboardViewPreferences: 'hoodmagic:storyboard:saveStoryboardViewPreferences',
  previewStoryboardShot: 'hoodmagic:storyboard:previewStoryboardShot',
  previewStoryboardCellGeneration: 'hoodmagic:storyboard:previewStoryboardCellGeneration',
  previewStoryboardVersionRetry: 'hoodmagic:storyboard:previewStoryboardVersionRetry',
  retryStoryboardCellVersion: 'hoodmagic:storyboard:retryStoryboardCellVersion',
  startStoryboardCellGeneration: 'hoodmagic:storyboard:startStoryboardCellGeneration',
  listStoryboardBookGenerations: 'hoodmagic:storyboard:listStoryboardBookGenerations',
  listStoryboardCellGenerations: 'hoodmagic:storyboard:listStoryboardCellGenerations',
  getStoryboardGeneration: 'hoodmagic:storyboard:getStoryboardGeneration',
  cancelStoryboardGeneration: 'hoodmagic:storyboard:cancelStoryboardGeneration',
  recoverStoryboardMaterialization: 'hoodmagic:storyboard:recoverStoryboardMaterialization',
  importStoryboardCellMedia: 'hoodmagic:storyboard:importStoryboardCellMedia',
  attachStoryboardLibrarySelection: 'hoodmagic:storyboard:attachStoryboardLibrarySelection',
  attachStoryboardDirectorExport: 'hoodmagic:storyboard:attachStoryboardDirectorExport',
} satisfies Record<Exclude<keyof StoryboardApi, 'onStoryboardChanged' | 'onStoryboardGenerationChanged'>, string>)
export const STORYBOARD_CHANGED = 'hoodmagic:storyboard:changed'
export const STORYBOARD_GENERATION_CHANGED = 'hoodmagic:storyboard:generation-changed'
export type StoryboardIpcMethod = keyof typeof STORYBOARD_IPC
export type StoryboardReply<T> = Readonly<{ ok: true; value: T } | { ok: false; error: import('../workbench/storyboardErrors').StoryboardErrorDto }>
export class StoryboardClientError extends Error {
  constructor(readonly code: string, readonly retryable: boolean) { super(code); this.name = 'StoryboardClientError' }
}
