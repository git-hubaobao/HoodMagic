import { annotationTargetPublicError } from './VideoAnnotationTargetSupport'
import type { IpcMainInvokeEvent } from 'electron'
import { CANVAS_MEDIA_WINDOW_CHANNELS as C, parseCanvasMediaLocalAssetImport, type CanvasMediaLocalAssetImportRequest } from '../../../shared/ipc/canvasMediaWindow'
import { CanvasMediaWindowInputError, type CanvasMediaWindowService } from './CanvasMediaWindowService'
type Registrar = { handle(channel: string, handler: (event: IpcMainInvokeEvent, ...values: unknown[]) => unknown): void; removeHandler(channel: string): void }
export function registerCanvasMediaWindowIpc(registrar: Registrar, dependencies: {
  preparePick?(value: unknown): Promise<unknown>
  listAnnotationSaves?(input: unknown): Promise<unknown>
  saveNodeAnnotation?(input: unknown): Promise<unknown>
  service: CanvasMediaWindowService
  isMain(event: IpcMainInvokeEvent): boolean
  playback(event: IpcMainInvokeEvent, value: unknown): void
  listAssets(owner: number, sessionId: string): Promise<readonly import('@hoodmagic/video-core').AssetItem[]>
  importDocument(owner: number, sessionId: string): Promise<{ cancelled: boolean; document?: { assetId: string; name: string } }>
  importLocalAssets(owner: number, sessionId: string, request: Required<CanvasMediaLocalAssetImportRequest>): Promise<import('@hoodmagic/video-core').LocalAssetImportResult>
}): { dispose(): void } {
  const channels: string[] = []
  function handle(channel: string, argumentCount: number, role: 'main' | 'media' | 'both', handler: (event: IpcMainInvokeEvent, value: unknown, sessionId: string) => unknown) {
    channels.push(channel)
    registrar.handle(channel, (event, ...values) => {
      const scoped = role === 'media' || role === 'both' && values.length === 2
      if (values.length !== argumentCount + (scoped ? 1 : 0)) throw new TypeError('Invalid Canvas media argument count.')
      if (!dependencies.isMain(event)) throw new Error('Canvas media window role denied.')
      const safeError = (error: unknown): never => {
        const diagnostic = annotationTargetPublicError(error)
        if (diagnostic) throw new Error(diagnostic)
        if (error instanceof CanvasMediaWindowInputError || error instanceof TypeError && /^(Invalid|Unsupported) Canvas media/u.test(error.message)) throw error
        throw new Error('画板媒体操作未完成。请检查原件、模型与参数；编辑内容仍保留。\nThe Canvas media operation could not complete. Check the original, model and parameters; edits are preserved.')
      }
      try {
        const sessionId = scoped ? values[0] as string : ''
        if (scoped) dependencies.service.assertOwnedSession(event.sender.id, sessionId)
        return Promise.resolve(handler(event, values[scoped ? 1 : 0], sessionId)).catch(safeError)
      } catch (error) { return safeError(error) }
    })
  }
  handle(C.preparePick, 1, 'main', (_event, value) => { if (!dependencies.preparePick) throw Error('Canvas pick unavailable'); return dependencies.preparePick(value) })
  handle(C.listAnnotationSaves, 1, 'main', (_event, value) => { if (!dependencies.listAnnotationSaves) throw Error('Canvas annotation history unavailable'); return dependencies.listAnnotationSaves(value) })
  handle(C.saveNodeAnnotation, 1, 'main', (_event, value) => { if (!dependencies.saveNodeAnnotation) throw Error('Canvas annotation target unavailable'); return dependencies.saveNodeAnnotation(value) })
  handle(C.open, 1, 'main', (event, value) => dependencies.service.open(event.sender.id, value))
  handle(C.read, 0, 'media', (event, _value, sessionId) => dependencies.service.read(event.sender.id, sessionId))
  handle(C.mode, 1, 'media', (event, value, sessionId) => dependencies.service.setMode(event.sender.id, sessionId, value))
  handle(C.save, 1, 'media', (event, value, sessionId) => dependencies.service.save(event.sender.id, sessionId, value))
  handle(C.submit, 1, 'media', (event, value, sessionId) => dependencies.service.submit(event.sender.id, sessionId, value))
  handle(C.recover, 0, 'media', (event, _value, sessionId) => dependencies.service.recover(event.sender.id, sessionId))
  handle(C.cancel, 0, 'media', (event, _value, sessionId) => dependencies.service.cancel(event.sender.id, sessionId))
  handle(C.download, 0, 'media', (event, _value, sessionId) => dependencies.service.download(event.sender.id, sessionId))
  handle(C.close, 0, 'media', (event, _value, sessionId) => dependencies.service.requestClose(event.sender.id, sessionId))
  handle(C.draftChanged, 1, 'media', (event, value, sessionId) => dependencies.service.markDirty(event.sender.id, sessionId, value))
  handle(C.playback, 1, 'both', (event, value) => dependencies.playback(event, value))
  handle(C.capture, 1, 'media', (event, value, sessionId) => dependencies.service.capture(event.sender.id, sessionId, value))
  handle(C.loadAnnotation, 1, 'media', (event, value, sessionId) => dependencies.service.loadAnnotation(event.sender.id, sessionId, value))
  handle(C.projectAnnotation, 1, 'media', (event, value, sessionId) => dependencies.service.projectAnnotation(event.sender.id, sessionId, value))
  handle(C.saveAnnotationTarget, 1, 'media', (event, value, sessionId) => dependencies.service.saveAnnotationTarget(event.sender.id, sessionId, value))
  handle(C.saveAnnotation, 1, 'media', (event, value, sessionId) => dependencies.service.saveAnnotation(event.sender.id, sessionId, value))
  handle(C.listAssets, 0, 'media', (event, _value, sessionId) => dependencies.listAssets(event.sender.id, sessionId))
  handle(C.importDocument, 0, 'media', (event, _value, sessionId) => dependencies.importDocument(event.sender.id, sessionId))
  handle(C.importAssets, 1, 'media', (event, value, sessionId) => dependencies.importLocalAssets(event.sender.id, sessionId, parseCanvasMediaLocalAssetImport(value)))
  return { dispose: () => channels.forEach(channel => { registrar.removeHandler(channel) }) }
}
