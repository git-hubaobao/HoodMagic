import { annotationTargetPublicError } from './VideoAnnotationTargetSupport'
import type { IpcMainInvokeEvent } from 'electron'
import { CHAT_MEDIA_WINDOW_CHANNELS as C, parseChatMediaLocalAssetImport, type ChatMediaLocalAssetImportRequest } from '../../../shared/ipc/chatMediaWindow'
import { ChatMediaWindowInputError, type ChatMediaWindowService } from './ChatMediaWindowService'

type Registrar = { handle(channel: string, handler: (event: IpcMainInvokeEvent, ...values: unknown[]) => unknown): void; removeHandler(channel: string): void }
export function registerChatMediaWindowIpc(registrar: Registrar, dependencies: {
  readOperationDraft?(input: unknown): Promise<unknown>
  writeOperationDraft?(input: unknown): Promise<unknown>
  saveOperationAnnotation?(input: unknown): Promise<unknown>
  service: ChatMediaWindowService
  isMain(event: IpcMainInvokeEvent): boolean
  playback(event: IpcMainInvokeEvent, value: unknown): void
  listAssets(owner: number, sessionId: string): Promise<readonly import('@hoodmagic/video-core').AssetItem[]>
  importDocument(owner: number, sessionId: string): Promise<{ cancelled: boolean; document?: { assetId: string; name: string } }>
  importLocalAssets(owner: number, sessionId: string, request: Required<ChatMediaLocalAssetImportRequest>): Promise<import('@hoodmagic/video-core').LocalAssetImportResult>
}): { dispose(): void } {
  const channels: string[] = []
  function handle(channel: string, argumentCount: number, role: 'main' | 'media' | 'both', handler: (event: IpcMainInvokeEvent, value: unknown, sessionId: string) => unknown) {
    channels.push(channel)
    registrar.handle(channel, (event, ...values) => {
      const scoped = role === 'media' || role === 'both' && values.length === 2
      if (values.length !== argumentCount + (scoped ? 1 : 0)) throw new TypeError('Invalid media window argument count.')
      if (!dependencies.isMain(event)) throw new Error('Media window role denied.')
      const safeError = (error: unknown): never => {
        const diagnostic = annotationTargetPublicError(error)
        if (diagnostic) throw new Error(diagnostic)
        if (error instanceof ChatMediaWindowInputError) throw error
        if (error instanceof TypeError && /^(Invalid|Unsupported) (Chat media|media window|window mode|dirty state|editing|edit mask|video option|seed|generation command)/u.test(error.message)) throw error
        // File-system paths, provider responses and connection details never leave this boundary.
        throw new Error('媒体操作未完成。请检查原件、模型与参数；编辑内容仍保留。\nThe media operation could not complete. Check the original, model and parameters; edits are preserved.')
      }
      try {
        const sessionId = scoped ? values[0] as string : ''
        if (scoped) dependencies.service.assertOwnedSession(event.sender.id, sessionId)
        return Promise.resolve(handler(event, values[scoped ? 1 : 0], sessionId)).catch(safeError)
      }
      catch (error) { return safeError(error) }
    })
  }
  handle(C.readOperationDraft, 1, 'main', (_event, value) => { if (!dependencies.readOperationDraft) throw Error('Draft storage unavailable'); return dependencies.readOperationDraft(value) })
  handle(C.writeOperationDraft, 1, 'main', (_event, value) => { if (!dependencies.writeOperationDraft) throw Error('Draft storage unavailable'); return dependencies.writeOperationDraft(value) })
  handle(C.saveOperationAnnotation, 1, 'main', (_event, value) => { if (!dependencies.saveOperationAnnotation) throw Error('Draft storage unavailable'); return dependencies.saveOperationAnnotation(value) })
  handle(C.open, 1, 'main', (event, value) => dependencies.service.open(event.sender.id, value))
  handle(C.read, 0, 'media', (event, _value, sessionId) => dependencies.service.read(event.sender.id, sessionId))
  handle(C.mode, 1, 'media', (event, value, sessionId) => dependencies.service.setMode(event.sender.id, sessionId, value))
  handle(C.save, 1, 'media', (event, value, sessionId) => dependencies.service.save(event.sender.id, sessionId, value))
  handle(C.submit, 1, 'media', (event, value, sessionId) => dependencies.service.submit(event.sender.id, sessionId, value))
  handle(C.download, 0, 'media', (event, _value, sessionId) => dependencies.service.download(event.sender.id, sessionId))
  handle(C.close, 0, 'media', (event, _value, sessionId) => {
    // The Host has already resolved its leave barrier. This releases only the media session.
    return dependencies.service.requestClose(event.sender.id, sessionId)
  })
  handle(C.draftChanged, 1, 'media', (event, value, sessionId) => dependencies.service.markDirty(event.sender.id, sessionId, value))
  handle(C.playback, 1, 'both', (event, value) => dependencies.playback(event, value))
  handle(C.capture, 1, 'media', (event, value, sessionId) => dependencies.service.capture(event.sender.id, sessionId, value))
  handle(C.loadAnnotation, 1, 'media', (event, value, sessionId) => dependencies.service.loadAnnotation(event.sender.id, sessionId, value))
  handle(C.projectAnnotation, 1, 'media', (event, value, sessionId) => dependencies.service.projectAnnotation(event.sender.id, sessionId, value))
  handle(C.saveAnnotationTarget, 1, 'media', (event, value, sessionId) => dependencies.service.saveAnnotationTarget(event.sender.id, sessionId, value))
  handle(C.saveAnnotation, 1, 'media', (event, value, sessionId) => dependencies.service.saveAnnotation(event.sender.id, sessionId, value))
  handle(C.listAssets, 0, 'media', (event, _value, sessionId) => dependencies.listAssets(event.sender.id, sessionId))
  handle(C.importDocument, 0, 'media', (event, _value, sessionId) => dependencies.importDocument(event.sender.id, sessionId))
  handle(C.importAssets, 1, 'media', (event, value, sessionId) => dependencies.importLocalAssets(event.sender.id, sessionId, parseChatMediaLocalAssetImport(value)))
  return { dispose: () => channels.forEach(channel => { registrar.removeHandler(channel) }) }
}
