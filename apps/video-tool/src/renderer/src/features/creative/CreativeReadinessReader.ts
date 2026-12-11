import type { CreativeReadiness, CreativeRequest } from '../../../../shared/creative/contracts'

export type CreativeReadinessRequest = Extract<CreativeRequest, { type: 'readiness' }>

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

/** A transitional or malformed IPC result is not a readiness verdict. */
export function readCreativeReadinessResult(envelope: unknown): CreativeReadiness | undefined {
  const response = record(envelope)
  if (!response || response.error) return
  const result = record(response.result)
  if (!result || typeof record(result.runtime)?.state !== 'string'
    || typeof record(result.model)?.state !== 'string'
    || typeof record(result.run)?.state !== 'string'
    || typeof result.canSubmit !== 'boolean' || !Array.isArray(result.blockers)
    || !Array.isArray(result.models) || !Array.isArray(result.queue)) return
  return result as CreativeReadiness
}

/** Coalesce only unfinished reads of the exact same scope. There is no settled
 * cache: the next read observes current configuration, proofs and queue state.
 * Mutations and selection changes invalidate old flights and their UI result. */
export class CreativeReadinessReader {
  private readonly pending = new Map<string, Promise<CreativeReadiness | undefined>>()
  private epoch = 0
  constructor(private readonly request: (input: CreativeReadinessRequest) => Promise<CreativeReadiness | undefined>) {}
  get revision(): number { return this.epoch }
  invalidate(): void { this.epoch++; this.pending.clear() }
  read(input: CreativeReadinessRequest): Promise<CreativeReadiness | undefined> {
    const key = JSON.stringify([this.epoch, input.projectId ?? null, input.sessionId ?? null, input.modelId ?? null])
    const existing = this.pending.get(key)
    if (existing) return existing
    const pending = Promise.resolve().then(() => this.request(input)).finally(() => {
      if (this.pending.get(key) === pending) this.pending.delete(key)
    })
    this.pending.set(key, pending)
    return pending
  }
}
