import { isInternalRuntimeMessage, type RuntimeMessage } from './contracts'

type OwnedMessage = Readonly<{ message: RuntimeMessage; turnId: string }>
type Compaction = { requestId: string; turnId: string; summaryId?: string }
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const automaticOverflow = (message: RuntimeMessage): boolean => {
  const part = message.parts.length === 1 ? object(message.parts[0]) : {}
  return message.agent === 'hoodmagic' && part.type === 'compaction' && part.auto === true && part.overflow === true
}
const clonedInput = (message: RuntimeMessage): boolean => message.agent === 'hoodmagic' && message.parts.length > 0 && message.parts.every(raw => { const part = object(raw); return part.type === 'text' && typeof part.text === 'string' })

/** OpenCode 1.19.5 overflow compaction inserts an internal user/summary pair,
 * then a fresh user ID for the admitted input. Its schema has no clone-origin
 * pointer. Reconstruct only that bounded, authenticated runtime identity chain:
 * Main input ID -> auto overflow ID <- completed summary parentID -> next clone
 * ID <- public assistant parentID. Text never establishes ownership. */
export function runtimeConversationOwnership(messages: readonly RuntimeMessage[], inputTurns: ReadonlyMap<string, string>): Readonly<{ owned: readonly OwnedMessage[]; aliases: ReadonlyMap<string, string> }> {
  const users = new Map(inputTurns), aliases = new Map<string, string>(), owned: OwnedMessage[] = []
  let activeTurn: string | undefined, compaction: Compaction | undefined
  for (const message of messages) {
    if (message.role === 'user') {
      const admitted = inputTurns.get(message.id)
      if (admitted) { users.set(message.id, admitted); activeTurn = admitted; compaction = undefined }
      else if (activeTurn && automaticOverflow(message)) { compaction = { requestId: message.id, turnId: activeTurn }; activeTurn = undefined }
      else if (compaction?.summaryId && clonedInput(message)) { users.set(message.id, compaction.turnId); aliases.set(message.id, compaction.turnId); activeTurn = compaction.turnId; compaction = undefined }
      else { activeTurn = undefined; compaction = undefined }
      continue
    }
    if (message.role !== 'assistant') { activeTurn = undefined; compaction = undefined; continue }
    if (isInternalRuntimeMessage(message)) {
      if (compaction && !compaction.summaryId && message.parentId === compaction.requestId && message.completed === true && !message.error) compaction.summaryId = message.id
      else { activeTurn = undefined; compaction = undefined }
      continue
    }
    // A public assistant between the internal summary and its clone breaks the
    // structural proof. An arbitrary unknown user must never inherit a turn.
    compaction = undefined
    const turnId = message.parentId ? users.get(message.parentId) : undefined
    if (turnId) owned.push({ message, turnId })
  }
  return { owned, aliases }
}
