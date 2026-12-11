import type { GenerationOwner } from '@hoodmagic/generation-core'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { CanonicalUsageMetric, CanonicalUsageRecord } from '../../shared/usage/canonicalUsageTypes'
import { auxiliaryUsage, publishAuxiliaryUsage } from './AuxiliaryUsage'
import { CanonicalUsageReceiptJournal } from './CanonicalUsageReceiptJournal'
import type { CanonicalUsageStorePort } from './CanonicalUsageStoreContracts'

type CanvasOwner = Extract<GenerationOwner, { kind: 'canvas' }>
export type CanvasAudioAuxiliaryUsageOptions = Readonly<{
  dataDirectory: string
  /** Main resolves the workspace independently of the active UI and project ID. */
  resolveOwner(workflowId: string, nodeId: string): Promise<CanvasOwner | null>
}>
type Identity = Readonly<{
  id: string; operation: 'canvas_audio_lyrics' | 'canvas_audio_cover'
  workflowId: string; nodeId: string; connectionId: string; modelConfigId: string; model: string
}>
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** One actual helper POST, not a generation run. Replaying its normalized journal never sends HTTP. */
export class CanvasAudioAuxiliaryUsage {
  private readonly journal: CanonicalUsageReceiptJournal
  private acceptedAt: string | undefined
  private sequence = 0
  private succeeded = false
  private definitiveRejection = false
  private metrics: readonly CanonicalUsageMetric[] = []

  private constructor(options: CanvasAudioAuxiliaryUsageOptions, private readonly identity: Identity, private readonly owner: CanvasOwner | null) {
    const store = { canonicalUsage: async (request: { type: string; input: unknown }) => {
      if (request.type !== 'observe') throw new Error('auxiliary_usage_write_only')
      return publishAuxiliaryUsage(request.input as Parameters<typeof publishAuxiliaryUsage>[0])
    } } as CanonicalUsageStorePort
    this.journal = new CanonicalUsageReceiptJournal(options.dataDirectory, store)
  }

  static async create(options: CanvasAudioAuxiliaryUsageOptions | undefined, identity: Identity): Promise<CanvasAudioAuxiliaryUsage | undefined> {
    if (!options) return undefined // Legacy isolated constructors; production composition always supplies this.
    const owner = await options.resolveOwner(identity.workflowId, identity.nodeId)
    if (owner && (owner.kind !== 'canvas' || owner.workflowId !== identity.workflowId || owner.nodeId !== identity.nodeId)) throw new Error('auxiliary_usage_owner_mismatch')
    return new CanvasAudioAuxiliaryUsage(options, identity, owner)
  }

  client(http: ProviderHttpClient): ProviderHttpClient {
    return { request: async input => {
      // Service validation/reference resolution occurs before it calls this client.
      // No receipt is created for a local preflight failure or a Cover confirmation.
      if (this.acceptedAt) throw new Error('auxiliary_usage_duplicate_submission')
      this.acceptedAt = new Date().toISOString()
      // A crash from this point cannot establish whether the provider received the POST.
      await this.checkpoint('submission_unknown')
      const response = await http.request(input)
      let payload: Record<string, unknown> | undefined
      try { payload = object(JSON.parse(new TextDecoder().decode(response.body))) } catch { /* No raw response is retained. */ }
      const code = object(payload?.base_resp)?.status_code
      this.definitiveRejection = [400, 401, 403, 404, 410, 422, 429].includes(response.status) ||
        (response.status < 500 && typeof code === 'number' && Number.isFinite(code) && code !== 0)
      return response
    } }
  }

  async recordUsage(metrics: readonly CanonicalUsageMetric[]): Promise<void> {
    if (!metrics.length || !this.acceptedAt) return
    this.metrics = metrics
    await this.checkpoint('submission_unknown')
  }
  async complete(): Promise<void> {
    if (!this.acceptedAt) return
    this.succeeded = true
    // Persist provider success before a changed Canvas draft or local session save rejects the result.
    await this.checkpoint('succeeded')
  }
  async failed(): Promise<void> {
    if (!this.acceptedAt || this.succeeded) return
    await this.checkpoint(this.definitiveRejection ? 'failed' : 'submission_unknown')
  }
  private async checkpoint(status: CanonicalUsageRecord['status']): Promise<void> {
    await this.journal.append(auxiliaryUsage({ ...this.identity, owner: this.owner,
      acceptedAt: this.acceptedAt!, observedAt: new Date().toISOString(), sequence: ++this.sequence, status, metrics: this.metrics,
    }))
  }
}
