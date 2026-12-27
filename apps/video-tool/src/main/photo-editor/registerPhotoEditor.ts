import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { PHOTO_CHANNEL, type PhotoApi, type PhotoDocument } from '../../shared/photo-editor'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { managedContentUrl } from '../workbench/library/ManagedContentStore'
import { invalidPhoto } from './PhotoFiles'

export function photoPublisher(library: WorkbenchLibraryService, store: WorkbenchStorePort) {
  return async (path: string, doc: PhotoDocument, operationId: string, expectedId?: string) => {
    if (library.managed.store !== store) throw invalidPhoto()
    const { content } = await library.managed.importFile(path,{ownerOperationId:operationId,originalName:doc.title + '.png',expectedKind:'image',...(expectedId ? {expectedId} : {})})
    const entries = await store.workbench({type:'syncSources',input:{sources:[{
      creativeOutput:true,source:{kind:'managed_file',fileId:content.id},contentKind:content.contentKind,
      title:doc.title + ' · r' + doc.revision, createdAt:content.createdAt,
      metadata:{availability:'available',mimeType:content.mimeType,sizeBytes:content.sizeBytes,width:doc.width,height:doc.height,previewUrl:managedContentUrl(content.id)},
      placements:[{scope:{kind:'local'},folderId:null}],
    }]}})
    const source = entries[0], placement = source?.placements.find(p => p.scope.kind === 'local' && !p.deletedAt)
    if (!source || !placement || source.entry.source.kind !== 'managed_file' || source.entry.source.fileId !== content.id)
      throw new Error('无法确认素材库收录。 / Library receipt unavailable.')
    library.notifyContentPublished()
    return { id: doc.id, revision: doc.revision, width: doc.width, height: doc.height,
      entryId: source.entry.id, entryRevision: source.entry.revision, placementId: placement.id, placementRevision: placement.revision,
      contentId: content.id, sha256: content.sha256, previewUrl: managedContentUrl(content.id) }
  }
}
const target = ['id','expectedRevision'], write = [...target,'operationId']
const keys: Record<keyof PhotoApi,string[]|null> = {
  fonts:[],catalog:['trashed'],trash:[...write,'restore'],
  get:null,versions:null,checkout:null,create:['operationId','title','width','height'],release:target,preview:target,
  rename:[...write,'title'],importLibrary:[...write,'mode','entryId','placementId','expectedEntryRevision','expectedPlacementRevision'],
  edit:[...write,'edit'],restore:[...write,'revision'],collect:write,library:write,importFile:[...write,'mode'],exportFile:[...target,'format'],
}
export function registerPhotoEditor(ipc: Pick<IpcMain,'handle'|'removeHandler'>, api: PhotoApi, trust: (e:IpcMainInvokeEvent) => void) {
  ipc.handle(PHOTO_CHANNEL,async (event,action:keyof PhotoApi,input:unknown) => {
    trust(event)
    if (typeof action !== 'string' || !Object.hasOwn(keys,action)) throw invalidPhoto()
    const fields = keys[action]
    if (fields === null ? typeof input !== 'string' : !input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !fields.includes(k)) || fields.some(k => !['width','height','mode'].includes(k) && !Object.hasOwn(input,k))) throw invalidPhoto()
    try { return await api[action](input as never) }
    catch (error) {
      if (error instanceof Error && !/[A-Za-z]:[\/]|\\/u.test(error.message)) throw new Error(error.message.slice(0,400))
      throw new Error('无法读写 图片编辑器文件。 / Could not access image documents.')
    }
  })
  return () => ipc.removeHandler(PHOTO_CHANNEL)
}
