import type { StoryboardApi, StoryboardCell, StoryboardCellAddress, StoryboardCellVersion, StoryboardCommandReceipt, StoryboardGenerationRequest, StoryboardGenerationView, StoryboardReferenceRole, StoryboardWriteGuard } from '../../../shared/workbench/storyboardContracts'
type ApiCall<K extends keyof StoryboardApi> = StoryboardApi[K] extends (input: infer I) => Promise<infer R> ? { input: I; result: R } : never
export type StoryboardCanvasBinding = Readonly<{ workspaceItemId: string; workflowId: string; nodeId: string; workflowRevision: number; fingerprint: string }>
export type StoryboardGenerationRecord = Readonly<{ view: StoryboardGenerationView; executionScopeId: string; frozenInput: unknown; dependencyGuard: StoryboardWriteGuard }>
export type StoryboardShotSnapshotRecord = Readonly<{ snapshotId: string; bookId: string; rowId: string; acceptedRevisions: Readonly<Record<string, number>>; compilerVersion: string; semanticHash: string; snapshot: unknown; contentIds: readonly string[] }>
export type StoryboardStoreCalls = {
 captureStoryboardPortable: { input: { bookIds: readonly string[]; includeHistory: boolean; snapshotIds?: readonly string[] }; result: import('../../../shared/workbench/portableStoryboard').PortableStoryboardDocument }
 getStoryboardBookCaptureState: { input: { bookId: string }; result: { revision: number; retainedOnly: boolean } }
 importStoryboardPortable: { input: { operationId: string; document: import('../../../shared/workbench/portableStoryboard').PortableStoryboardDocument }; result: { bookIds: readonly string[] } }
 getStoryboardPortableImport: { input: { operationId: string }; result: { bookIds: readonly string[] } | undefined }
 listStoryboardBooks: ApiCall<'listStoryboardBooks'>
 getStoryboardBook: { input: { bookId: string; includeDeleted?: boolean }; result: Awaited<ReturnType<StoryboardApi['getStoryboardBook']>> }
 createStoryboardBook: ApiCall<'createStoryboardBook'>
 duplicateStoryboardBook: ApiCall<'duplicateStoryboardBook'>
 trashStoryboardBook: ApiCall<'trashStoryboardBook'>
 purgeStoryboardBook: ApiCall<'purgeStoryboardBook'>
 applyStoryboardCommand: ApiCall<'applyStoryboardCommand'>
 getStoryboardSheetWindow: ApiCall<'getStoryboardSheetWindow'>
 listStoryboardCellVersions: ApiCall<'listStoryboardCellVersions'>
 undoStoryboardCommand: ApiCall<'undoStoryboardCommand'>
 redoStoryboardCommand: ApiCall<'redoStoryboardCommand'>
 listStoryboardCheckpoints: { input: { bookId: string }; result: Awaited<ReturnType<StoryboardApi['listStoryboardCheckpoints']>> }
 createStoryboardCheckpoint: { input: { commandId: string; bookId: string; title: string }; result: Awaited<ReturnType<StoryboardApi['listStoryboardCheckpoints']>>[number] }
 restoreStoryboardCheckpoint: ApiCall<'restoreStoryboardCheckpoint'>
 getStoryboardViewPreferences: ApiCall<'getStoryboardViewPreferences'>
 saveStoryboardViewPreferences: ApiCall<'saveStoryboardViewPreferences'>
 getStoryboardCell: { input: { target: StoryboardCellAddress; includeDeleted?: boolean }; result: StoryboardCell }
 getStoryboardVersion: { input: { versionId: string; cellId?: string }; result: StoryboardCellVersion | undefined }
 prepareStoryboardGeneration: { input: { request: StoryboardGenerationRequest; dependencyGuard: StoryboardWriteGuard; frozenInput: unknown; contentIds: readonly string[] }; result: StoryboardGenerationRecord }
 listStoryboardGenerationRecords: { input: { bookId?: string; latestPerCell?: boolean; states?: readonly StoryboardGenerationView['state'][]; limit?: number; offset?: number; target?: StoryboardCellAddress }; result: readonly StoryboardGenerationRecord[] }
 getStoryboardCommandReceipt: { input: { commandId: string; bookId: string; requestFingerprint?: string }; result: StoryboardCommandReceipt | undefined }
 /** Main-only immutable request/receipt proof from the original native row. */
 getStoryboardCommandProof: { input: { commandId: string; bookId: string }; result: Readonly<{ request: unknown; fingerprint: string; receipt: StoryboardCommandReceipt }> | undefined }
 getStoryboardGenerationRecord: { input: { commandId: string; target: StoryboardCellAddress } | { commandId: string; canvasRunId: string }; result: StoryboardGenerationRecord | undefined }
 updateStoryboardGeneration: { input: { commandId: string; target: StoryboardCellAddress; state: StoryboardGenerationView['state']; runId?: string; errorCode?: string; canvasBinding?: StoryboardCanvasBinding; recoverCanvasReceipt?: boolean }; result: StoryboardGenerationView }
 recordStoryboardCandidates: { input: { commandId: string; target: StoryboardCellAddress; runId: string; versions: readonly StoryboardCellVersion[]; allowAutoAdopt: boolean; materializationPending?: boolean }; result: { view: StoryboardGenerationView; receipt?: StoryboardCommandReceipt } }
 attachStoryboardMedia: { input: { commandId: string; target: StoryboardCellAddress; expectedValueRevision: number; version: StoryboardCellVersion; role: StoryboardReferenceRole; slotId?: string; requestFingerprint?: string }; result: StoryboardCommandReceipt }
 attachStoryboardMediaBatch: { input: { commandId: string; target: StoryboardCellAddress; expectedValueRevision: number; versions: readonly StoryboardCellVersion[]; role: StoryboardReferenceRole; requestFingerprint: string }; result: StoryboardCommandReceipt }
 attachStoryboardDraftReference: { input: { commandId: string; target: StoryboardCellAddress; expectedDraftRevision: number; reference: import('../../../shared/workbench/storyboardContracts').StoryboardDraftReference; requestFingerprint: string }; result: StoryboardCommandReceipt }
 putStoryboardShotSnapshot: { input: StoryboardShotSnapshotRecord & { sourceSnapshotId?: string }; result: StoryboardShotSnapshotRecord }
 getStoryboardShotSnapshot: { input: { snapshotId: string }; result: StoryboardShotSnapshotRecord | undefined }
}
