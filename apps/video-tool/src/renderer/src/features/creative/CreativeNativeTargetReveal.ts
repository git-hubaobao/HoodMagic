import type { CanonicalUsageSource } from '../../../../shared/usage/canonicalUsageTypes'
import type { ChatTextApi, ChatTextMessage } from '../../../../shared/workbench/chatText'
import { generationSourceFocus } from '../usage/GenerationSourceFocus'

export type CreativeNativeTargetRoute = Readonly<{ id: string; targetId?: string; media?: 'text' | 'image' | 'video' | 'audio'; source?: Extract<CanonicalUsageSource, { available: true }> }>
export type CreativeChatTextRevealRequest = Readonly<{ workspaceItemId: string; messageId: string; sequence: number; requestedAt: number }>
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 1000 && !/[\u0000-\u001f]/u.test(value)

/** A captured native-text target remains separate from supplier runs and media. */
export class CreativeChatTextRevealStore {
  private current: CreativeChatTextRevealRequest | undefined
  private sequence = 0
  private listeners = new Set<() => void>()
  readonly snapshot = () => this.current
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  request(workspaceItemId: string, messageId: string, now = Date.now()): void {
    if (!identity(workspaceItemId) || !identity(messageId)) throw new Error('Invalid native Chat text target.')
    this.current = Object.freeze({ workspaceItemId, messageId, sequence: ++this.sequence, requestedAt: now }); this.emit()
  }
  matches(request: CreativeChatTextRevealRequest, workspaceItemId: string, now = Date.now()): boolean { return this.current?.sequence === request.sequence && request.workspaceItemId === workspaceItemId && now >= request.requestedAt && now - request.requestedAt < 120_000 }
  consume(sequence: number): void { if (this.current?.sequence === sequence) { this.current = undefined; this.emit() } }
  private emit() { for (const listener of this.listeners) listener() }
}
export const creativeChatTextReveal = new CreativeChatTextRevealStore()

/** Called after a successful native task selection. Main supplies real owners. */
export function requestCreativeNativeTargetReveal(route: CreativeNativeTargetRoute, workspaceKind: 'canvas' | 'chat', stores: Readonly<{ text: CreativeChatTextRevealStore; generation: Pick<typeof generationSourceFocus, 'requestFocus' | 'snapshot' | 'consume'> }> = { text: creativeChatTextReveal, generation: generationSourceFocus }): 'workspace' | 'text' | 'generation' {
  if (!identity(route.id)) throw new Error('Invalid native workspace target.')
  const clearText = () => { const previous = stores.text.snapshot(); if (previous) stores.text.consume(previous.sequence) }
  const clearGeneration = () => { const previous = stores.generation.snapshot(); if (previous) stores.generation.consume(previous.sequence) }
  if (!route.targetId && !route.source) { clearText(); clearGeneration(); return 'workspace' }
  if (route.targetId !== undefined && !identity(route.targetId)) throw new Error('Invalid native object target.')
  const source = route.source
  if (source) {
    const owner = source.owner
    if (owner.kind === 'storyboard' || owner.kind !== workspaceKind || owner.workspaceItemId !== route.id) throw new Error('Native target owner does not match the selected task.')
    const allowed = owner.kind === 'canvas' ? [owner.nodeId, source.runId] : [owner.messageId, source.legacyTaskId, source.runId]
    if (route.targetId && !allowed.includes(route.targetId)) throw new Error('Native object target does not match its Main owner.')
  }
  if (workspaceKind === 'chat' && route.media === 'text') {
    const messageId = source?.owner.kind === 'chat' ? source.owner.messageId : route.targetId
    if (!identity(messageId)) throw new Error('Native Chat message identity is missing.')
    clearGeneration(); stores.text.request(route.id, messageId); return 'text'
  }
  if (!source) throw new Error('A native Canvas or media target requires its Main owner source.')
  clearText(); stores.generation.requestFocus(source); return 'generation'
}

/** Exact read only: never generate, page blindly, create a Canvas or rewrite text. */
export async function readCreativeChatTextReveal(request: CreativeChatTextRevealRequest, workspaceItemId: string, api: Pick<ChatTextApi, 'getChatTextMessage'>, store = creativeChatTextReveal): Promise<ChatTextMessage | undefined> {
  if (!store.matches(request, workspaceItemId)) return undefined
  const message = await api.getChatTextMessage({ workspaceItemId: request.workspaceItemId, messageId: request.messageId })
  if (!store.matches(request, workspaceItemId)) return undefined
  if (!message || message.deletedAt || message.id !== request.messageId || message.workspaceItemId !== request.workspaceItemId) throw new Error('The original Chat text message is unavailable; no other message was selected.')
  return message
}

/** A newest-page refresh must not evict an exact older message being revealed. */
export function retainRevealedCreativeChatText(current: readonly ChatTextMessage[], next: readonly ChatTextMessage[], target: Readonly<{ workspaceItemId: string; messageId: string }> | undefined): readonly ChatTextMessage[] {
  if (!target || next.some(message => message.id === target.messageId && message.workspaceItemId === target.workspaceItemId)) return next
  const retained = current.find(message => message.id === target.messageId && message.workspaceItemId === target.workspaceItemId && !message.deletedAt)
  return retained ? [...next, retained] : next
}

/** Compare attribute values directly; no target is interpolated into a selector. */
export function focusCreativeChatTextTarget(root: HTMLElement, request: CreativeChatTextRevealRequest): boolean {
  if (root.closest('[inert], [hidden], [aria-hidden="true"]')) return false
  const target = [...root.querySelectorAll<HTMLElement>('[data-message-id]')].find(element => element.getAttribute('data-message-id') === request.messageId)
  if (!target || target.closest('[inert], [hidden], [aria-hidden="true"]')) return false
  target.scrollIntoView({ block: 'center', behavior: 'instant' }); target.focus({ preventScroll: true })
  return target.ownerDocument.activeElement === target
}
