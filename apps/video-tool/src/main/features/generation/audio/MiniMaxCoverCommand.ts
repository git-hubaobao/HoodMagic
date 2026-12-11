import { CanvasAudioAuxiliaryUsage, type CanvasAudioAuxiliaryUsageOptions } from '../../../usage/CanvasAudioAuxiliaryUsage'
import { randomUUID } from 'node:crypto'
import { ProviderTransportError, type ProviderHttpClient } from '@hoodmagic/video-core'
import type { CanvasGenerationPreflight } from '../canvas/CanvasGenerationPreflightService'
import type { MiniMaxCoverRequest, MiniMaxCoverResult } from '../../../../shared/ipc/minimaxCover'
import { audioAdapterModelFromRuntimeBinding, type AudioRuntimeBindingResolver, type ProviderAudioReferenceResolver } from './AudioProviderAdapter'
import { MiniMaxCoverPreprocessService } from './MiniMaxCoverPreprocessService'
import { MiniMaxCoverSession } from './MiniMaxCoverSession'

type Identity = Readonly<{
  workflowId: string
  nodeId: string
  modelConfigId: string
  providerConnectionId: string
  reference: string
}>
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)

/** A Main preflight supplies verified, content-addressed references; IPC carries identities only. */
export class MiniMaxCoverCommand {
  private readonly inFlight = new Set<string>()
  constructor(private readonly options: Readonly<{
    preflight(request: { workflowId: string; nodeId: string; expectedWorkflowRevision: number }, purpose?: 'minimax_cover_preprocess'): Promise<CanvasGenerationPreflight>
    resolveRuntimeBinding: AudioRuntimeBindingResolver
    resolveReferences: ProviderAudioReferenceResolver
    httpClient: ProviderHttpClient
    sessions: MiniMaxCoverSession
    usage?: CanvasAudioAuxiliaryUsageOptions
  }>) {}

  private async context(request: MiniMaxCoverRequest): Promise<
    | { identity: Identity; preflight: CanvasGenerationPreflight;
        binding: Awaited<ReturnType<AudioRuntimeBindingResolver>> }
    | { code: 'stale' | 'unavailable' }
  > {
    const preflight = await this.options.preflight({
      workflowId: request.workflowId, nodeId: request.nodeId, expectedWorkflowRevision: request.expectedWorkflowRevision,
    }, request.action === 'preprocess' ? 'minimax_cover_preprocess' : undefined)
    if (preflight.workflowRevision !== request.expectedWorkflowRevision) return { code: 'stale' }
    const node = preflight.node
    const references = preflight.snapshot?.references
    const reference = references && MiniMaxCoverSession.reference(references)
    if (!preflight.ok || node?.type !== 'audio_generation' || !reference ||
        node.data.audioIntent !== 'music' || node.data.audioContent?.instrumental === true ||
        !identifier(node.data.modelConfigId)) return { code: 'unavailable' }
    const binding = await this.options.resolveRuntimeBinding(node.data.modelConfigId)
    if (binding.modelConfigId !== node.data.modelConfigId || binding.adapterId !== 'minimax.music' ||
        binding.upstreamModel !== 'music-cover') return { code: 'unavailable' }
    const model = audioAdapterModelFromRuntimeBinding(binding)
    if (model.capabilities.maxAudioReferences !== 1) return { code: 'unavailable' }
    return { preflight, binding, identity: {
      workflowId: request.workflowId, nodeId: node.id, modelConfigId: model.id,
      providerConnectionId: model.providerConnectionId, reference,
    } }
  }

  async execute(request: MiniMaxCoverRequest): Promise<MiniMaxCoverResult> {
    if (!request || !identifier(request.workflowId) || !identifier(request.nodeId) ||
        !Number.isSafeInteger(request.expectedWorkflowRevision) || request.expectedWorkflowRevision < 0 ||
        (request.action !== 'preprocess' && request.action !== 'confirm'))
      return { ok: false, code: 'unavailable' }
    const key = `${request.workflowId}\u0000${request.nodeId}`
    if (this.inFlight.has(key)) return { ok: false, code: 'busy' }
    this.inFlight.add(key)
    let usage: CanvasAudioAuxiliaryUsage | undefined
    try {
      const context = await this.context(request)
      if ('code' in context) return { ok: false, code: context.code }
      if (request.action === 'confirm') {
        const status = this.options.sessions.confirm(context.identity, request.expectedWorkflowRevision)
        return status === 'confirmed'
          ? { ok: true, action: 'confirm', workflowRevision: request.expectedWorkflowRevision }
          : { ok: false, code: status === 'expired' ? 'expired' : 'stale' }
      }
      const { binding, preflight } = context
      const model = audioAdapterModelFromRuntimeBinding(binding)
      const requestId = randomUUID()
      usage = await CanvasAudioAuxiliaryUsage.create(this.options.usage, { id: requestId, operation: 'canvas_audio_cover',
        workflowId: request.workflowId, nodeId: request.nodeId, connectionId: model.providerConnectionId, modelConfigId: model.id, model: model.upstreamModel,
      })
      const service = new MiniMaxCoverPreprocessService({ httpClient: usage?.client(this.options.httpClient) ?? this.options.httpClient, resolveReferences: this.options.resolveReferences })
      const result = await service.preprocess({
        binding, model, requestId, workflowId: request.workflowId,
        recordUsage: metrics => usage?.recordUsage(metrics) ?? Promise.resolve(),
        nodeId: request.nodeId, signal: new AbortController().signal,
        input: { references: preflight.snapshot!.references },
      })
      await usage?.complete()
      const latest = await this.context(request)
      if ('code' in latest || latest.identity.reference !== context.identity.reference ||
          latest.identity.modelConfigId !== context.identity.modelConfigId ||
          latest.identity.providerConnectionId !== context.identity.providerConnectionId)
        return { ok: false, code: 'stale' }
      this.options.sessions.save(context.identity, result.coverFeatureId)
      return { ok: true, action: 'preprocess', lyrics: result.formattedLyrics ?? '',
        workflowRevision: request.expectedWorkflowRevision }
    } catch (cause) {
      await usage?.failed()
      if (cause instanceof ProviderTransportError && cause.messageKey === 'audio_provider_permission_denied')
        return { ok: false, code: 'permission_denied' }
      return { ok: false, code: 'provider_failure' }
    } finally {
      this.inFlight.delete(key)
    }
  }
}
