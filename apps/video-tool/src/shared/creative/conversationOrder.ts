import type { CreativeMessage } from './contracts'

/** Input admission appends users before an earlier turn has finished. Display
 * and page whole turns in admitted-user order, never completion-time order.
 * Legacy rows stay independent and partial turns keep their first-row anchor.
 * A reanswer has its own turn ID and follows the full source turn when loaded.
 * The original records, IDs, timestamps, refs and arrays remain untouched. */
export function orderCreativeMessagesByTurn<T extends CreativeMessage>(messages: readonly T[]): readonly T[] {
  const turns = new Map<string, { anchor: number; users: T[]; replies: T[]; sourceTurnId?: string }>()
  const groups: { anchor: number; versionAnchor: number; messages: readonly T[] }[] = []
  messages.forEach((message, index) => {
    if (typeof message.turnId !== 'string' || !message.turnId.length) {
      groups.push({ anchor: index, versionAnchor: -1, messages: [message] })
      return
    }
    let turn = turns.get(message.turnId)
    if (!turn) {
      turn = { anchor: index, users: [], replies: [] }
      turns.set(message.turnId, turn)
    }
    if (message.role === 'user') {
      if (!turn.users.length) turn.anchor = index
      turn.users.push(message)
    } else {
      turn.replies.push(message)
      if (message.role === 'assistant' && message.answerSourceTurnId) turn.sourceTurnId ??= message.answerSourceTurnId
    }
  })
  for (const turn of turns.values()) {
    const source = !turn.users.length && turn.sourceTurnId ? turns.get(turn.sourceTurnId) : undefined
    // Reanswers point directly at the original turn. Missing sources and
    // invalid chains, including self-links, retain their own page anchors.
    const sourceAnchor = source && !source.sourceTurnId ? source.anchor : undefined
    groups.push({
      anchor: sourceAnchor ?? turn.anchor,
      versionAnchor: sourceAnchor === undefined ? -1 : turn.anchor,
      messages: [...turn.users, ...turn.replies],
    })
  }
  return groups.sort((a, b) => a.anchor - b.anchor || a.versionAnchor - b.versionAnchor).flatMap(group => group.messages)
}
