import { parseGenerationOwner } from '@hoodmagic/generation-core'
import type { CanonicalUsageSource } from '../../../../shared/usage/canonicalUsageTypes'

export type GenerationSourceFocusRequest = Readonly<Extract<CanonicalUsageSource, { available: true }> & { sequence: number; requestedAt: number }>

/** One captured navigation target, consumed only by its owning mounted workspace. */
export class GenerationSourceFocusStore {
  private request: GenerationSourceFocusRequest | undefined
  private sequence = 0
  private readonly listeners = new Set<() => void>()
  readonly snapshot = (): GenerationSourceFocusRequest | undefined => this.request
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  requestFocus(source: Extract<CanonicalUsageSource, { available: true }>, now = Date.now()): void {
    this.request = Object.freeze({ available: true, owner: parseGenerationOwner(source.owner), ...(source.runId ? { runId: source.runId } : {}), ...(source.legacyTaskId ? { legacyTaskId: source.legacyTaskId } : {}), sequence: ++this.sequence, requestedAt: now })
    this.emit()
  }
  matches(workspaceItemId: string, kind: 'chat' | 'canvas', workflowId?: string, now = Date.now()): boolean {
    const request = this.request
    return Boolean(request && now - request.requestedAt >= 0 && now - request.requestedAt < 120_000 && request.owner.kind !== 'storyboard' && request.owner.workspaceItemId === workspaceItemId && request.owner.kind === kind && (request.owner.kind !== 'canvas' || request.owner.workflowId === workflowId))
  }
  matchesStoryboard(bookId: string, now = Date.now()): boolean {
    const request = this.request
    return Boolean(request && request.owner.kind === 'storyboard' && request.owner.bookId === bookId && now - request.requestedAt >= 0 && now - request.requestedAt < 120_000)
  }
  consume(sequence: number): void {
    if (this.request?.sequence !== sequence) return
    this.request = undefined
    this.emit()
  }
  private emit(): void { for (const listener of this.listeners) listener() }
}
export const generationSourceFocus = new GenerationSourceFocusStore()
