import type { AudioProviderExecutionInput } from './AudioProviderAdapter'

type Identity = Readonly<{
  workflowId: string
  nodeId: string
  modelConfigId: string
  providerConnectionId: string
  reference: string
}>
type Session = Readonly<
  Identity & {
    featureId: string
    expiresAt: number
    confirmed: boolean
    confirmedRevision?: number
  }
>

/** Ephemeral Main-only feature: never stored in a workflow, run snapshot or IPC result. */
export class MiniMaxCoverSession {
  private readonly sessions = new Map<string, Session>()
  constructor(private readonly now: () => number = Date.now) {}

  static reference(references: readonly Readonly<Record<string, unknown>>[]): string | undefined {
    if (references.length !== 1) return undefined
    const ref = references[0]
    if (ref?.mediaKind !== 'audio' || typeof ref.contentHash !== 'string' || !/^[a-f0-9]{64}$/u.test(ref.contentHash))
      return undefined
    const source = ref.source as Record<string, unknown> | undefined
    if (!source || !['asset', 'generation_artifact', 'workbench_content'].includes(String(source.kind))) return undefined
    if (source.kind === 'workbench_content' && (typeof source.contentId !== 'string' || !new RegExp(`^${ref.contentHash}\\.[a-z0-9]{1,12}$`, 'u').test(source.contentId))) return undefined
    const id = source.kind === 'workbench_content' ? source.contentId : source.kind === 'asset' ? source.assetId : `${source.runId}:${source.artifactId}`
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(id)) return undefined
    return `${source.kind}:${id}:${ref.contentHash}`
  }

  private key(identity: Pick<Identity, 'workflowId' | 'nodeId'>): string {
    return `${identity.workflowId}\u0000${identity.nodeId}`
  }

  save(identity: Identity, featureId: string, expiresAt = this.now() + 24 * 60 * 60 * 1000): void {
    if (!/^[A-Za-z0-9_-]{16,128}$/u.test(featureId) || !Number.isFinite(expiresAt) || expiresAt <= this.now() || expiresAt > this.now() + 24 * 60 * 60 * 1000) throw new TypeError('Invalid or expired cover feature.')
    this.sessions.set(this.key(identity), {
      ...identity,
      featureId,
      expiresAt,
      confirmed: false,
    })
  }

  remove(identity: Pick<Identity, 'workflowId' | 'nodeId'>, expectedFeatureId?: string): void {
    const key = this.key(identity)
    if (expectedFeatureId === undefined || this.sessions.get(key)?.featureId === expectedFeatureId) this.sessions.delete(key)
  }

  confirm(identity: Identity, workflowRevision: number): 'confirmed' | 'expired' | 'stale' {
    const key = this.key(identity)
    const current = this.sessions.get(key)
    if (!current) return 'expired'
    if (current.expiresAt <= this.now()) {
      this.sessions.delete(key)
      return 'expired'
    }
    if (!this.matches(current, identity)) return 'stale'
    if (!Number.isSafeInteger(workflowRevision) || workflowRevision < 0) return 'stale'
    this.sessions.set(key, { ...current, confirmed: true, confirmedRevision: workflowRevision })
    return 'confirmed'
  }

  /** One-shot; stale/expired or unconfirmed features cannot silently fall back to raw audio. */
  consume(request: AudioProviderExecutionInput): string | undefined {
    const nodeId = request.nodeId
    if (!nodeId || request.model.upstreamModel !== 'music-cover') return undefined
    const key = this.key({ workflowId: request.workflowId, nodeId })
    const current = this.sessions.get(key)
    if (!current) {
      if (request.input.coverPreparationOperationId !== undefined) throw new TypeError('The explicitly selected cover preparation expired. Preprocess again before generating.')
      return undefined // Existing explicitly selected one-step cover remains supported.
    }
    const creation = request.input.creation as Record<string, unknown> | undefined
    if (typeof creation?.lyrics !== 'string' || creation.lyrics.trim().length < 10 || creation.lyrics.length > 1000)
      throw new TypeError('MiniMax cover feature lyrics are required.')
    const reference = MiniMaxCoverSession.reference(request.input.references as readonly Record<string, unknown>[])
    if (
      !current.confirmed ||
      current.confirmedRevision !== request.workflowRevision ||
      current.expiresAt <= this.now() ||
      !reference ||
      !this.matches(current, {
        workflowId: request.workflowId,
        nodeId,
        reference,
        modelConfigId: request.model.id,
        providerConnectionId: request.model.providerConnectionId,
      })
    )
      throw new TypeError('The cover reference or confirmation changed. Preprocess again.')
    this.sessions.delete(key)
    return current.featureId
  }

  private matches(left: Identity, right: Identity): boolean {
    return (
      left.workflowId === right.workflowId &&
      left.nodeId === right.nodeId &&
      left.modelConfigId === right.modelConfigId &&
      left.providerConnectionId === right.providerConnectionId &&
      left.reference === right.reference
    )
  }
}
