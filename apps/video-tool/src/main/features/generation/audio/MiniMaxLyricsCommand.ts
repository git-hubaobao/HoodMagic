import { CanvasAudioAuxiliaryUsage, type CanvasAudioAuxiliaryUsageOptions } from '../../../usage/CanvasAudioAuxiliaryUsage'
import { randomUUID } from 'node:crypto'
import type { WorkflowAudioGenerationNode, WorkflowDocument } from '@hoodmagic/video-core'
import { ProviderTransportError, type ProviderHttpClient } from '@hoodmagic/video-core'
import type { MiniMaxLyricsRequest, MiniMaxLyricsResult } from '../../../../shared/ipc/minimaxLyrics'
import { audioAdapterModelFromRuntimeBinding, type AudioRuntimeBindingResolver } from './AudioProviderAdapter'
import { MiniMaxLyricsService } from './MiniMaxLyricsService'

type LyricsDraft = Readonly<{
  modelConfigId: string
  prompt: string
  lyrics: string
  instrumental: boolean
  musicInputMode: string
}>

const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)

const findDraft = (workflow: WorkflowDocument, nodeId: string): LyricsDraft | undefined => {
  const node = workflow.nodes.find(
    (candidate): candidate is WorkflowAudioGenerationNode =>
      candidate.id === nodeId && candidate.type === 'audio_generation',
  )
  if (!node || node.data.audioIntent !== 'music' || !identifier(node.data.modelConfigId) ||
      node.data.audioContent?.instrumental === true) return undefined
  return {
    modelConfigId: node.data.modelConfigId,
    prompt: node.data.prompt,
    lyrics: node.data.audioContent?.lyrics ?? '',
    instrumental: node.data.audioContent?.instrumental ?? false,
    musicInputMode: node.data.audioContent?.musicInputMode ?? 'description',
  }
}

/**
 * A single explicit click is a separate paid text operation. Main reads the
 * persisted workflow and resolves its current modelConfigId, never accepting
 * provider URL, key, prompt or lyrics from Renderer IPC.
 */
export class MiniMaxLyricsCommand {
  private readonly inFlight = new Set<string>()

  constructor(private readonly options: Readonly<{
    getWorkflow(workflowId: string): Promise<WorkflowDocument>
    resolveRuntimeBinding: AudioRuntimeBindingResolver
    httpClient: ProviderHttpClient
    usage?: CanvasAudioAuxiliaryUsageOptions
  }>) {}

  async execute(request: MiniMaxLyricsRequest): Promise<MiniMaxLyricsResult> {
    if (!request || !identifier(request.workflowId) || !identifier(request.nodeId) ||
        !Number.isSafeInteger(request.expectedWorkflowRevision) || request.expectedWorkflowRevision < 0 ||
        !['write_full_song', 'edit'].includes(request.mode))
      return { ok: false, code: 'unavailable' }
    const key = `${request.workflowId}:${request.nodeId}`
    if (this.inFlight.has(key)) return { ok: false, code: 'busy' }
    this.inFlight.add(key)
    let usage: CanvasAudioAuxiliaryUsage | undefined
    try {
      const workflow = await this.options.getWorkflow(request.workflowId)
      if (workflow.id !== request.workflowId || workflow.revision !== request.expectedWorkflowRevision)
        return { ok: false, code: 'stale' }
      const draft = findDraft(workflow, request.nodeId)
      if (!draft || draft.prompt.length > 2000 || draft.lyrics.length > 3500 ||
          (request.mode === 'edit' && !draft.lyrics.trim()))
        return { ok: false, code: 'unavailable' }
      const binding = await this.options.resolveRuntimeBinding(draft.modelConfigId)
      if (binding.modelConfigId !== draft.modelConfigId || binding.adapterId !== 'minimax.music' ||
          !['music-3.0', 'music-2.6'].includes(binding.upstreamModel))
        return { ok: false, code: 'unavailable' }
      const model = audioAdapterModelFromRuntimeBinding(binding)
      const requestId = randomUUID()
      usage = await CanvasAudioAuxiliaryUsage.create(this.options.usage, { id: requestId, operation: 'canvas_audio_lyrics',
        workflowId: request.workflowId, nodeId: request.nodeId, connectionId: model.providerConnectionId, modelConfigId: model.id, model: model.upstreamModel,
      })
      const service = new MiniMaxLyricsService({ httpClient: usage?.client(this.options.httpClient) ?? this.options.httpClient })
      const generated = await service.generate({
        model, binding, requestId, workflowId: request.workflowId,
        recordUsage: metrics => usage?.recordUsage(metrics) ?? Promise.resolve(),
        signal: new AbortController().signal,
        input: { references: [], prompt: draft.prompt, creation: { intent: 'music' } },
      }, {
        mode: request.mode,
        ...(draft.prompt ? { prompt: draft.prompt } : {}),
        ...(request.mode === 'edit' ? { lyrics: draft.lyrics } : {}),
      })
      await usage?.complete()
      // If the user edited the prompt, lyrics, mode or model while awaiting
      // provider I/O, do not return a stale draft that could overwrite it.
      const current = await this.options.getWorkflow(request.workflowId)
      const latestDraft = findDraft(current, request.nodeId)
      if (current.id !== workflow.id || current.revision !== workflow.revision ||
          !latestDraft || JSON.stringify(latestDraft) !== JSON.stringify(draft))
        return { ok: false, code: 'stale' }
      return {
        ok: true, lyrics: generated.lyrics, workflowId: workflow.id, nodeId: request.nodeId,
        workflowRevision: workflow.revision, modelConfigId: draft.modelConfigId,
      }
    } catch (cause) {
      await usage?.failed()
      if (cause instanceof ProviderTransportError &&
          cause.messageKey === 'audio_provider_permission_denied')
        return { ok: false, code: 'permission_denied' }
      return { ok: false, code: 'provider_failure' }
    } finally {
      this.inFlight.delete(key)
    }
  }
}
