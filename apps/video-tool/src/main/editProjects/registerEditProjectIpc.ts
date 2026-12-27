import { createHash } from 'node:crypto'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { IpcMain, WebFrameMain } from 'electron'
import {
  EDIT_PROJECT_IPC, type AdoptCanvasEditProjectRequest, type CreateEditProjectRequest, type EditProjectCommand,
  type EditProjectOperationIdentity, type EditProjectRevision, type EditProjectExportRequest, type EditProjectExportIdentity, type EditProjectThumbnailRequest,
} from '../../shared/ipc/editProjects'
import { EDIT_PROJECT_ASSET_IPC, type EditProjectAssetMutation, type EditProjectAssetTarget } from '../../shared/ipc/editProjectAssets'
import { desktopClassicEdit } from './opencut/ClassicExchange'
import type { EditProjectAssets } from './EditProjectAssets'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { EditProjectMedia } from './EditProjectMedia'
import type { EditProjectService } from './EditProjectService'

export function registerEditProjectIpc(ipc: Pick<IpcMain, 'handle' | 'removeHandler'>, service: EditProjectService, media: EditProjectMedia, trust: WorkflowRuntimeSenderTrustPolicy, assets?: EditProjectAssets) {
  // Deliver only to the previously authorized top-level frame and recheck on every publication (navigation may have changed).
  const recipients = new Map<WebFrameMain, () => boolean>()
  const assetRequest = (input: unknown, keys: string[], optional: string[] = [], mutation = true) => {
    if (!isRecord(input) || !hasExactKeys(input, ['editProjectId', 'expectedRevision', ...(mutation ? ['operationId'] : []), ...keys], optional))
      throw new Error('edit_project_asset_request_invalid')
    return input
  }
  const assetHandlers = assets ? {
    [EDIT_PROJECT_IPC.classic]: (input: unknown, authorize: () => void) => desktopClassicEdit(input, service, assets, authorize),
    [EDIT_PROJECT_ASSET_IPC.import]: (input: unknown, authorize: () => void) => {
      const value = assetRequest(input, [], ['files'])
      const { files, ...request } = value
      const options = Object.hasOwn(value, 'files') ? { files } : {}
      return service.mutateAssets(request as EditProjectAssetMutation, { type: 'importAssets', ...request,
        ...(files === undefined ? {} : { selection: createHash('sha256').update(JSON.stringify(files)).digest('hex') }) }, authorize, async () => {
        const add = await assets.importFiles(options, authorize)
        return add ? { add } : undefined
      })
    },
    [EDIT_PROJECT_ASSET_IPC.reference]: (input: unknown, authorize: () => void) => {
      const value = assetRequest(input, [], ['assetId', 'selection'])
      const { assetId, selection, ...request } = value
      const options = Object.hasOwn(value, 'assetId') ? { assetId } : { selection }
      if (Object.hasOwn(value, 'assetId') && Object.hasOwn(value, 'selection')) throw new Error('edit_project_asset_request_invalid')
      return service.mutateAssets(request as EditProjectAssetMutation, { type: 'referenceAsset', ...value }, authorize,
        async () => ({ add: [await assets.referenceLibrary(options, authorize)] }))
    },
    [EDIT_PROJECT_ASSET_IPC.preview]: async (input: unknown, authorize: () => void) => {
      const target = assetRequest(input, ['assetId'], [], false) as EditProjectAssetTarget
      const preview = await assets.preview(await service.getAsset(target))
      authorize()
      await service.getAsset(target)
      return preview
    },
    [EDIT_PROJECT_ASSET_IPC.remove]: (input: unknown, authorize: () => void) => {
      const value = assetRequest(input, ['assetId'])
      const { assetId, ...request } = value
      if (typeof assetId !== 'string') throw new Error('edit_project_asset_request_invalid')
      return service.mutateAssets(request as EditProjectAssetMutation, { type: 'removeAsset', ...value }, authorize, async () => ({ remove: assetId }))
    },
    [EDIT_PROJECT_ASSET_IPC.relink]: (input: unknown, authorize: () => void) => {
      const value = assetRequest(input, ['assetId'], ['file'])
      const { assetId, file, ...request } = value
      const options = Object.hasOwn(value, 'file') ? { file } : {}
      if (typeof assetId !== 'string') throw new Error('edit_project_asset_request_invalid')
      return service.mutateAssets(request as EditProjectAssetMutation, { type: 'relinkAsset', ...request, assetId,
        ...(typeof file === 'string' ? { selection: createHash('sha256').update(file).digest('hex') } : {}) }, authorize,
        async () => await assets.relink(await service.getAsset({ ...request, assetId } as EditProjectAssetTarget), options, authorize) ? { repair: true } : undefined)
    },
  } : {}
  const handlers = {
    ...assetHandlers,
    [EDIT_PROJECT_IPC.list]: (input: unknown) => service.list(input === true),
    [EDIT_PROJECT_IPC.lifecycle]: (input: unknown) => service.lifecycle(input as import('../../shared/ipc/editProjects').EditLifecycle),
    [EDIT_PROJECT_IPC.create]: (input: unknown) => service.create(input as CreateEditProjectRequest),
    [EDIT_PROJECT_IPC.get]: (input: unknown) => service.get(input as string),
    [EDIT_PROJECT_IPC.adopt]: (input: unknown) => service.adoptCanvas(input as AdoptCanvasEditProjectRequest),
    [EDIT_PROJECT_IPC.apply]: (input: unknown) => service.apply(input as EditProjectCommand),
    [EDIT_PROJECT_IPC.thumbnails]: (input: unknown) => media.thumbnails(input as EditProjectThumbnailRequest),
    [EDIT_PROJECT_IPC.waveform]: (input: unknown) => media.waveform(input as EditProjectRevision & { clipId: string }),
    [EDIT_PROJECT_IPC.playback]: (input: unknown) => media.playback(input as EditProjectRevision),
    [EDIT_PROJECT_IPC.export]: (input: unknown, authorize: () => void) => media.export(input as EditProjectExportRequest, authorize),
    [EDIT_PROJECT_IPC.startExport]: (input: unknown, authorize: () => void) => media.startExport(input as EditProjectExportRequest, authorize),
    [EDIT_PROJECT_IPC.exportStatus]: (input: unknown) => media.exportStatus(input as EditProjectExportIdentity),
    [EDIT_PROJECT_IPC.cancelExport]: (input: unknown) => media.cancelExport(input as EditProjectExportIdentity),
    [EDIT_PROJECT_IPC.latestExport]: (input: unknown) => media.latestExport(input as string),
    [EDIT_PROJECT_IPC.operation]: (input: unknown) => service.getOperation(input as EditProjectOperationIdentity),
  }
  for (const [channel, handle] of Object.entries(handlers)) ipc.handle(channel, (event, input: unknown) => {
    const frame = event.senderFrame
    const allowed = () => Boolean(frame && !event.sender.isDestroyed() && trust({ sender: event.sender, senderFrame: frame }))
    if (!frame || !allowed()) throw new Error('edit_project_sender_denied')
    recipients.set(frame, allowed)
    return handle(input, () => { if (!allowed()) throw new Error('edit_project_sender_denied') })
  })
  const unsubscribe = service.observe(project => {
    for (const [frame, allowed] of recipients) {
      if (!allowed()) { recipients.delete(frame); continue }
      try { frame.send(EDIT_PROJECT_IPC.changed, project) } catch { recipients.delete(frame) }
    }
  })
  return { dispose: () => {
    unsubscribe()
    recipients.clear()
    for (const channel of Object.keys(handlers)) ipc.removeHandler(channel)
  } }
}
