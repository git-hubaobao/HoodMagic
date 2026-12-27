import { nativeDomainPreflight } from '../persistence/NativeDomainPreflight'
import { SqliteStoryboardPortable } from './storyboard/SqliteStoryboardPortable'
import { SqliteCreativeStore } from '../creative/CreativeStore'
import { SqliteCreativeSessionDeletion } from '../creative/SqliteCreativeSessionDeletion'
import { SqliteCreativeProjectDeletion } from '../creative/SqliteCreativeProjectDeletion'
import { dispatchAnimationStore } from '../animation/SqliteAnimationStore'
import { SqliteChatTextCatalog } from './chatText/SqliteChatTextCatalog'
import { SqliteChatTextGenerationCatalog } from './chatText/SqliteChatTextGenerationCatalog'
import { SqliteStoryboardHistory } from './storyboard/SqliteStoryboardHistory'
import { SqliteStoryboardGeneration } from './storyboard/SqliteStoryboardGeneration'
import { SqliteCanvasTemplateContexts } from './templates/SqliteCanvasTemplateContexts'
import type { DatabaseSync } from 'node:sqlite'
import { SqliteChatAudioCatalog } from './chatAudio/SqliteChatAudioCatalog'
import { SqliteDirectorScenes } from './director/SqliteDirectorScenes'
import { SqliteDirectorOutputs } from './director/SqliteDirectorOutputs'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import type { AnyWorkbenchStoreRequest } from './WorkbenchStoreContracts'
import { SqliteWorkbenchLibrary } from './SqliteWorkbenchLibrary'
import { mutateSqliteLibrary } from './SqliteWorkbenchLibraryMutations'
import { SqliteWorkbenchOperations } from './SqliteWorkbenchOperations'
import { SqliteImportedResultSnapshots } from './projects/SqliteImportedResultSnapshots'
import { SqliteTemplateCatalog } from './templates/SqliteTemplateCatalog'
import { SqliteCanvasTemplateVersions } from './templates/SqliteCanvasTemplateVersions'
import { SqliteTemplateLegacyMigration } from './templates/SqliteTemplateLegacyMigration'
import { SqlitePromptTemplateImport } from './templates/SqlitePromptTemplateImport'
import { storyboardFingerprint } from './storyboard/SqliteStoryboardRecords'

/** Main-only typed calls execute inside the already-owned generation SQLite worker. */
export function dispatchWorkbench(database: DatabaseSync, now: () => string, request: AnyWorkbenchStoreRequest): unknown {
  if (!libraryRecord(request) || typeof request.type !== 'string' || !libraryRecord(request.input)) throw new WorkbenchInputError('invalid_workbench_request', 'Invalid workbench request.')
  const library = new SqliteWorkbenchLibrary(database, now)
  const operations = new SqliteWorkbenchOperations(database, now)
  const imported = new SqliteImportedResultSnapshots(database, now)
  const templates = new SqliteTemplateCatalog(database, now)
  const versions = new SqliteCanvasTemplateVersions(database, now)
  const legacyTemplates = new SqliteTemplateLegacyMigration(database, now)
  const chatAudio = new SqliteChatAudioCatalog(database, now)
  const director = new SqliteDirectorScenes(database, now)
  const storyboard = new SqliteStoryboardHistory(database,now)
  const storyboardGeneration = new SqliteStoryboardGeneration(database,now)
  switch (request.type) {
    case 'creativeSessionDeletionImpact': return new SqliteCreativeSessionDeletion(database,now).impact(request.input.projectId,request.input.sessionId)
    case 'creativeDeleteSession': return new SqliteCreativeSessionDeletion(database,now).delete(request.input.request)
    case 'creativePendingSessionCleanup': return new SqliteCreativeSessionDeletion(database,now).pending()
    case 'creativeFinishSessionCleanup': return new SqliteCreativeSessionDeletion(database,now).finishCleanup(request.input)
    case 'creativeProjectDeletionImpact': return new SqliteCreativeProjectDeletion(database,now).impact(request.input.projectId)
    case 'creativeDeleteProject': return new SqliteCreativeProjectDeletion(database,now).delete(request.input.request)
    case 'chatTextGenerationState': return new SqliteChatTextGenerationCatalog(database,now).state(request.input)
    case 'chatTextGenerationRecords': return new SqliteChatTextGenerationCatalog(database,now).records(request.input)
    case 'chatTextGenerationOutput': return new SqliteChatTextGenerationCatalog(database,now).adopt(request.input)
    case 'animationCall': return dispatchAnimationStore(database,now,request.input)
    case 'chatTextDraft': return new SqliteChatTextCatalog(database,now).draft(request.input.workspaceItemId)
    case 'chatTextSaveDraft': return new SqliteChatTextCatalog(database,now).saveDraft(request.input)
    case 'chatTextMessages': return new SqliteChatTextCatalog(database,now).messages(request.input)
    case 'chatTextGet': return new SqliteChatTextCatalog(database,now).get(request.input)
    case 'chatTextGetVersion': return new SqliteChatTextCatalog(database,now).getVersion(request.input)
    case 'chatTextWrite': return new SqliteChatTextCatalog(database,now).write(request.input)
    case 'chatTextVersions': return new SqliteChatTextCatalog(database,now).versions(request.input)
    case 'chatTextRestore': return new SqliteChatTextCatalog(database,now).restore(request.input)
    case 'chatTextDeleteScope': return new SqliteChatTextCatalog(database,now).deleteScope(request.input)
    case 'creativeGet': return new SqliteCreativeStore(database,now).get(request.input)
    case 'creativeList': return new SqliteCreativeStore(database,now).list(request.input)
    case 'creativeCommit': return new SqliteCreativeStore(database,now).commit(request.input)
    case 'creativeReorderProjects': return new SqliteCreativeStore(database,now).reorderProjects(request.input.request)
    case 'creativeBoardTitles': return new SqliteCreativeStore(database,now).boardTitles(request.input)
    case 'creativeReceipt': return new SqliteCreativeStore(database,now).receipt(request.input)
    case 'creativeEvents': return new SqliteCreativeStore(database,now).events(request.input)
    case 'captureStoryboardPortable': return new SqliteStoryboardPortable(database,now).capture(request.input)
    case 'getStoryboardBookCaptureState': return new SqliteStoryboardPortable(database,now).captureState(request.input.bookId)
    case 'importStoryboardPortable': return new SqliteStoryboardPortable(database,now).importPackage(request.input)
    case 'getStoryboardPortableImport': return new SqliteStoryboardPortable(database,now).receiptFor(request.input.operationId)
    case 'listStoryboardBooks': return storyboard.list(request.input)
    case 'getStoryboardBook': return storyboard.get(request.input.bookId, request.input.includeDeleted)
    case 'createStoryboardBook': return storyboard.create(request.input)
    case 'duplicateStoryboardBook': return storyboard.duplicate(request.input)
    case 'trashStoryboardBook': return storyboard.trash(request.input)
    case 'purgeStoryboardBook': return storyboard.purge(request.input)
    case 'applyStoryboardCommand': return storyboard.apply(request.input)
    case 'getStoryboardSheetWindow': return storyboard.window(request.input)
    case 'listStoryboardCellVersions': return storyboard.versions(request.input)
    case 'undoStoryboardCommand': return storyboard.undo(request.input)
    case 'redoStoryboardCommand': return storyboard.undo(request.input,true)
    case 'listStoryboardCheckpoints': return storyboard.checkpoints(request.input.bookId)
    case 'createStoryboardCheckpoint': return storyboard.createCheckpoint(request.input)
    case 'restoreStoryboardCheckpoint': return storyboard.restoreCheckpoint(request.input)
    case 'getStoryboardViewPreferences': return storyboard.preferences(request.input)
    case 'saveStoryboardViewPreferences': return storyboard.savePreferences(request.input)
    case 'getStoryboardCell': return storyboard.address(request.input)
    case 'getStoryboardVersion': return storyboard.version(request.input.versionId,request.input.cellId)
    case 'getStoryboardCommandReceipt': {
      const row=database.prepare('SELECT receipt_json,request_json FROM storyboard_commands WHERE command_id=? AND book_id=?').get(libraryIdentity(request.input.commandId),libraryIdentity(request.input.bookId))
      if(row && request.input.requestFingerprint && JSON.parse(String(row.request_json)).requestFingerprint !== request.input.requestFingerprint) throw new WorkbenchInputError('storyboard_command_conflict','This command identity has different input.')
      return row ? JSON.parse(String(row.receipt_json)) : undefined
    }
    case 'getStoryboardCommandProof': {
      const row=database.prepare('SELECT fingerprint,receipt_json,request_json FROM storyboard_commands WHERE command_id=? AND book_id=?').get(libraryIdentity(request.input.commandId),libraryIdentity(request.input.bookId))
      if(!row)return undefined
      const original=libraryRecord(JSON.parse(String(row.request_json)))?JSON.parse(String(row.request_json)) as Record<string,unknown>:undefined
      if(!original)throw new WorkbenchInputError('storyboard_command_conflict','The original native command proof is inconsistent.')
      const {acceptedRequest,acceptedRequestFingerprint,...replayRequest}=original
      if(storyboardFingerprint(replayRequest)!==row.fingerprint || acceptedRequest!==undefined && storyboardFingerprint(acceptedRequest)!==acceptedRequestFingerprint)throw new WorkbenchInputError('storyboard_command_conflict','The original native command proof is inconsistent.')
      return {request:original,fingerprint:String(row.fingerprint),receipt:JSON.parse(String(row.receipt_json))}
    }
    case 'prepareStoryboardGeneration': return storyboardGeneration.prepare(request.input)
    case 'getStoryboardGenerationRecord': return storyboardGeneration.getRecord(request.input)
    case 'listStoryboardGenerationRecords': return storyboardGeneration.listRecords(request.input)
    case 'updateStoryboardGeneration': return storyboardGeneration.update(request.input)
    case 'recordStoryboardCandidates': return storyboardGeneration.candidates(request.input)
    case 'attachStoryboardMedia': return storyboardGeneration.attachMedia(request.input)
    case 'attachStoryboardMediaBatch': return storyboardGeneration.attachMediaBatch(request.input)
    case 'attachStoryboardDraftReference': return storyboardGeneration.attachDraftReference(request.input)
    case 'putStoryboardShotSnapshot': return storyboardGeneration.putSnapshot(request.input)
    case 'getStoryboardShotSnapshot': return storyboardGeneration.getSnapshot(request.input.snapshotId)

    case 'recoverDirectorTextureImports': return director.recoverTextureImports(request.input)
    case 'getDirectorOutput': return new SqliteDirectorOutputs(database, now).get(request.input.exportId)
    case 'publishDirectorOutput': return new SqliteDirectorOutputs(database, now).publish(request.input)
    case 'listDirectorScenes': return director.list(request.input)
    case 'getDirectorScene': return director.get(request.input.sceneId)
    case 'createDirectorScene': return director.create(request.input)
    case 'saveDirectorScene': return director.save(request.input)
    case 'pushInDirectorShot': return director.pushInShot(request.input)
    case 'purgeDirectorScene': return director.purge(request.input)
    case 'trashDirectorScene': return director.trash(request.input)
    case 'listDirectorRecoveries': return director.recoveries(request.input.sceneId)
    case 'checkpointDirectorScene': return director.checkpoint(request.input)
    case 'restoreDirectorRecovery': return director.restoreRecovery(request.input)
    case 'discardDirectorRecovery': return director.discardRecovery(request.input)
    case 'listDirectorVersions': return director.versions(request.input.sceneId)
    case 'restoreDirectorVersion': return director.restoreVersion(request.input)
    case 'chatAudioEnsure': return chatAudio.ensure(request.input)
    case 'chatAudioState': return chatAudio.state(request.input.workspaceItemId)
    case 'chatAudioSaveDraft': return chatAudio.save(request.input)
    case 'chatAudioAcceptance': return chatAudio.acceptance(request.input)
    case 'chatAudioMessages': return chatAudio.messages(request.input)
    case 'chatAudioMessage': return chatAudio.message(request.input.workspaceItemId, request.input.messageId)
    case 'chatAudioAttempts': return chatAudio.attempts(request.input)
    case 'chatAudioTrashMessage': return chatAudio.trash(request.input)
    case 'chatAudioDeleteScope': return chatAudio.deleteScope(request.input)
    case 'chatAudioScopes': return chatAudio.scopes(request.input)
    case 'templateEditContext': return new SqliteCanvasTemplateContexts(database, now).get(request.input.workspaceItemId)
    case 'templateEditorContexts': return new SqliteCanvasTemplateContexts(database, now).list(request.input.templateId)
    case 'templatePutEditContext': return new SqliteCanvasTemplateContexts(database, now).put(request.input)
    case 'templateReceipt': return templates.lookupReceipt(request.input.operationId)
    case 'templateReleaseTerminalRoots': return templates.releaseTerminalRoots()
    case 'templateCapturePrompts': return templates.capturePrompts(request.input)
    case 'templateList': return templates.list(request.input)
    case 'templateGet': return templates.get(request.input.id)
    case 'templateFolderImpact': return templates.impact(request.input.id)
    case 'templateMutate': return templates.mutate(request.input)
    case 'templateVersion': return versions.get(request.input)
    case 'templateVersions': return versions.list(request.input)
    case 'templateSaveCanvas': return versions.save(request.input)
    case 'templateMigrateLegacy': return legacyTemplates.migrate(request.input)
    case 'templateLegacyIds': return legacyTemplates.known(request.input)
    case 'templateImportPrompts': return new SqlitePromptTemplateImport(database, now).import(request.input)
    case 'putImportedSnapshots': return imported.put(request.input)
    case 'getImportedSnapshot': return imported.get(request.input)
    case 'listImportedSnapshots': return imported.list(request.input)
    case 'commitImportedPublication': return imported.commit(request.input)
    case 'discardPreparedImportedSnapshots': return imported.discard(request.input.operationId)
    case 'list': return library.list(request.input)
    case 'mutate': return mutateSqliteLibrary(database, now, request.input)
    case 'folderImpact': return nativeDomainPreflight('library', () => library.impact(libraryIdentity(request.input.folderId)), '$.folderId')
    case 'libraryUsage': return library.usage(request.input)
    case 'changeLibraryOriginal': return library.changeOriginal(request.input.request, request.input.contentId)
    case 'getEntry': return library.get(request.input.entryId)
    case 'findSource': return library.find(request.input.source)
    case 'syncSources': return library.sync(request.input.sources)
    case 'getManagedContent': return operations.getContent(request.input.id)
    case 'putManagedContent': return operations.putContent(request.input.content)
    case 'beginOperation': return operations.begin(request.input)
    case 'getOperation': return operations.get(request.input.id)
    case 'listOperations': return operations.list(request.input)
    case 'updateOperation': return operations.update(request.input)
    case 'getManagedRoot': return operations.getRoot(request.input)
    case 'retainContentRoot': return operations.retainRoot(request.input)
    case 'replaceRoots': return operations.replaceRoots(request.input)
    case 'listManagedRoots': return operations.listRoots()
    case 'publicUploadConsent': return operations.consent(request.input)
    default: throw new WorkbenchInputError('unknown_workbench_request', 'Unknown workbench operation.')
  }
}
