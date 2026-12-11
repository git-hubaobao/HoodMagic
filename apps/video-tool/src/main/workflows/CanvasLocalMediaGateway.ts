import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { serializeJsonPathOperation } from '../persistence/atomicJson'
import type { CanvasLocalMediaIdentity, CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from '../../shared/ipc/canvasLocalMedia'
import type { CanvasLocalMediaService } from './CanvasLocalMediaService'
import type { WorkflowInstanceRunner } from './WorkflowInstanceRunner'

/** Application routing only: singleton jobs stay in the media service, composed jobs in the existing runner. */
type Authorize = () => Promise<void>
export function canvasLocalMediaGateway(dataDirectory: string, media: CanvasLocalMediaService, runner: WorkflowInstanceRunner,
  exportFilm: (film: { name: string; receipt?: CanvasLocalMediaReceipt }, authorize: Authorize) => Promise<{ cancelled: boolean }>) {
  return {
    start: (request: CanvasLocalMediaRequest, actor: string, authorize: Authorize) => {
      const key = createHash('sha256').update(JSON.stringify([request.workflowId, request.operationId])).digest('hex')
      return serializeJsonPathOperation(join(dataDirectory, 'canvas-local-media-admissions', key), async () => {
        await authorize()
        // Check the other durable namespace before admitting a new operation. An old singleton
        // stays readable and idempotent even if its graph later becomes a composed film.
        if (await media.hasOperationIdentity(request)) return media.start(request, actor, authorize)
        if (request.action.kind === 'run_recipe') {
          const receipt = await runner.startCanvasAv({ ...request, action: request.action }, actor, authorize)
          if (receipt) return receipt
        } else if (await runner.hasCanvasAv(request)) throw new Error('local_media_identity_conflict')
        return media.start(request, actor, authorize)
      })
    },
    // A native read (Agent or MCP) does not authorize a render dispatch.
    get: async (id: CanvasLocalMediaIdentity, actor: string, authorize: Authorize, advance = false) =>
      await runner.getCanvasAv(id, actor, authorize, advance) ?? media.get(id, actor, authorize),
    resume: async (id: CanvasLocalMediaIdentity, actor: string, authorize: Authorize,
      target: { nodeId: string; expectedGraphRevision: number }) => {
      const receipt = await runner.getCanvasAv(id, actor, authorize, true, target)
      if (!receipt) throw new Error('workflow_av_original_operation_unavailable')
      return receipt
    },
    exportFilm: async (id: CanvasLocalMediaIdentity & { nodeId: string }, actor: string, authorize: Authorize) => {
      await authorize()
      const film = await runner.hasCanvasAv(id) ? await runner.readCanvasAvFilm(id, authorize) : await media.readSequenceFilm(id, actor, authorize)
      return exportFilm(film, authorize)
    },
    listFilms: runner.listCanvasAvFilms.bind(runner),
    cancel: async (id: CanvasLocalMediaIdentity, actor: string, authorize: Authorize) => {
      if (!await runner.cancelCanvasAv(id, actor, authorize)) await media.cancel(id, actor, authorize)
    },
    saveOriginal: async (id: CanvasLocalMediaIdentity, role: 'video' | 'audio' | 'image', actor: string, authorize: Authorize) => {
      const original = await runner.canvasAvOriginal(id, actor, authorize)
      if (!original) return media.saveOriginal(id, role, actor, authorize)
      return media.saveOriginal(original.render, role, original.actor, authorize, original.receipt.name)
    },
    getSequenceOutput: media.getSequenceOutput.bind(media),
    getSequencePlayback: media.getSequencePlayback.bind(media),
    getSequenceSource: media.getSequenceSource.bind(media),
    dispose: media.dispose.bind(media),
  }
}
export type CanvasLocalMediaGateway = ReturnType<typeof canvasLocalMediaGateway>
