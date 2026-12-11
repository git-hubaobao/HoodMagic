import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { CANVAS_LOCAL_MEDIA_IPC, type CanvasLocalMediaIdentity, type CanvasLocalMediaRequest } from '../../shared/ipc/canvasLocalMedia'
import { libraryIdentity, libraryRecord } from '../../shared/workbench/libraryValidation'
import { canvasFilmName } from './CanvasAvOutput'
import type { CanvasLocalMediaGateway } from './CanvasLocalMediaGateway'
import type { WorkflowRuntimeSenderTrustPolicy } from './WorkflowRuntimeSenderTrust'

const exact = (value: unknown, required: readonly string[], optional: readonly string[] = []) => {
  if (!libraryRecord(value) || !required.every(key => Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) throw new TypeError('local_media_request_invalid')
  return value
}
const integer = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new TypeError('local_media_request_invalid')
  return value
}
const dimensions = (value: Record<string, unknown>) => ({ width: integer(value.width, 1, 8192), height: integer(value.height, 1, 8192) })
const identity = (value: Record<string, unknown>): CanvasLocalMediaIdentity => ({ workflowId: libraryIdentity(value.workflowId), operationId: libraryIdentity(value.operationId) })

export function parseCanvasLocalMediaCommand(input: unknown): CanvasLocalMediaRequest {
  const value = exact(input, ['workflowId', 'operationId', 'nodeId', 'expectedGraphRevision', 'action'])
  const request = { ...identity(value), nodeId: libraryIdentity(value.nodeId), expectedGraphRevision: integer(value.expectedGraphRevision) }
  if (!libraryRecord(value.action)) throw new TypeError('local_media_request_invalid')
  switch (value.action.kind) {
    case 'render_sequence': {
      const action = exact(value.action, ['kind', 'expectedSequenceRevision', 'width', 'height', 'frameRate'])
      const rate = exact(action.frameRate, ['numerator', 'denominator'])
      const frameRate = { numerator: integer(rate.numerator, 1, 100000), denominator: integer(rate.denominator, 1, 100000) }
      return { ...request, action: { kind: 'render_sequence', expectedSequenceRevision: integer(action.expectedSequenceRevision), ...dimensions(action), frameRate } }
    }
    case 'extract_frame': {
      const action = exact(value.action, ['kind', 'frame'])
      const frame = exact(action.frame, ['mode'], ['atMs'])
      if (frame.mode === 'at') return { ...request, action: { kind: 'extract_frame', frame: { mode: 'at', atMs: integer(frame.atMs) } } }
      if ((frame.mode !== 'first' && frame.mode !== 'last') || Object.hasOwn(frame, 'atMs')) throw new TypeError('local_media_request_invalid')
      return { ...request, action: { kind: 'extract_frame', frame: { mode: frame.mode } } }
    }
    case 'run_recipe': {
      const action = exact(value.action, ['kind'], ['name'])
      return { ...request, action: { kind: 'run_recipe', ...(Object.hasOwn(action, 'name') ? { name: canvasFilmName(action.name) } : {}) } }
    }
    case 'separate_av': {
      const action = exact(value.action, ['kind'], ['audioStreamIndex'])
      return { ...request, action: { kind: 'separate_av', ...(Object.hasOwn(action, 'audioStreamIndex') ? { audioStreamIndex: integer(action.audioStreamIndex, 0, 31) } : {}) } }
    }
    case 'crop_resize': {
      const action = exact(value.action, ['kind', 'width', 'height'], ['crop'])
      const area = action.crop === undefined ? undefined : exact(action.crop, ['x', 'y', 'width', 'height'])
      return { ...request, action: { kind: 'crop_resize', ...dimensions(action), ...(area ? { crop: { x: integer(area.x), y: integer(area.y), ...dimensions(area) } } : {}) } }
    }
    default: throw new TypeError('local_media_request_invalid')
  }
}

export function registerCanvasLocalMediaIpc(ipc: Pick<IpcMain, 'handle' | 'removeHandler'>, service: CanvasLocalMediaGateway,
  trusted: WorkflowRuntimeSenderTrustPolicy) {
  const authorize = (event: IpcMainInvokeEvent) => async () => {
    if (!event.senderFrame || !trusted({ sender: event.sender, senderFrame: event.senderFrame })) throw new Error('local_media_sender_denied')
  }
  const actor = 'canvas:human'
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.exportFilm, (event, input) => {
    const value = exact(input, ['workflowId', 'nodeId', 'operationId'])
    return service.exportFilm({ ...identity(value), nodeId: libraryIdentity(value.nodeId) }, actor, authorize(event))
  })
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.films, (event, input) => {
    const value = exact(input, ['workflowId', 'nodeId'])
    return service.listFilms({ workflowId: libraryIdentity(value.workflowId), nodeId: libraryIdentity(value.nodeId) }, actor, authorize(event))
  })
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.sequenceOutput, (event, input) => {
    const value = exact(input, ['workflowId', 'nodeId'])
    return service.getSequenceOutput({ workflowId: libraryIdentity(value.workflowId), nodeId: libraryIdentity(value.nodeId) }, authorize(event))
  })
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.playback, (event, input) => {
    const value = exact(input, ['workflowId', 'sequenceNodeId', 'expectedGraphRevision', 'expectedSequenceRevision'])
    return service.getSequencePlayback({ workflowId: libraryIdentity(value.workflowId), sequenceNodeId: libraryIdentity(value.sequenceNodeId),
      expectedGraphRevision: integer(value.expectedGraphRevision), expectedSequenceRevision: integer(value.expectedSequenceRevision),
    }, authorize(event))
  })
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.save, (event, input) => {
    const value = exact(input, ['workflowId', 'operationId', 'role'])
    if (value.role !== 'image' && value.role !== 'audio' && value.role !== 'video') throw new TypeError('local_media_request_invalid')
    return service.saveOriginal(identity(value), value.role, actor, authorize(event))
  })
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.source, (event, input) => {
    const value = exact(input, ['workflowId', 'nodeId', 'sequenceNodeId', 'expectedGraphRevision'])
    return service.getSequenceSource({ workflowId: libraryIdentity(value.workflowId), nodeId: libraryIdentity(value.nodeId),
      sequenceNodeId: libraryIdentity(value.sequenceNodeId), expectedGraphRevision: integer(value.expectedGraphRevision),
    }, authorize(event))
  })
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.start, async (event, input) => {
    await authorize(event)()
    return service.start(parseCanvasLocalMediaCommand(input), actor, authorize(event))
  })
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.get, (event, input) => service.get(identity(exact(input, ['workflowId', 'operationId'])), actor, authorize(event), true))
  ipc.handle(CANVAS_LOCAL_MEDIA_IPC.cancel, (event, input) => service.cancel(identity(exact(input, ['workflowId', 'operationId'])), actor, authorize(event)))
  return { dispose() {
    for (const channel of Object.values(CANVAS_LOCAL_MEDIA_IPC)) ipc.removeHandler(channel)
    return service.dispose()
  } }
}
