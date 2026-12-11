import { describe, expect, it } from 'vitest'
import type { CreativeMessage } from './contracts'
import { orderCreativeMessagesByTurn } from './conversationOrder'

const message = (id: string, role: CreativeMessage['role'], turnId?: string): CreativeMessage => ({ id, role, text: 'Repeated content', createdAt: id === 'u1' ? '2099-01-01T00:00:00.000Z' : '2000-01-01T00:00:00.000Z', ...(turnId !== undefined ? { turnId } : {}) })
const ids = (messages: readonly CreativeMessage[]) => messages.map(value => value.id)

describe('explicit turn transcript ordering', () => {
  it('keeps queued user inputs behind replies to earlier admitted turns without timestamp or text inference', () => {
    const values = [message('u1', 'user', 't1'), message('u2', 'user', 't2'), message('a1', 'assistant', 't1'), message('a2', 'assistant', 't2')]
    expect(ids(orderCreativeMessagesByTurn(values))).toEqual(['u1', 'a1', 'u2', 'a2'])
  })

  it('retains same-turn intermediate, system and final rows in their original order with the user first', () => {
    const values = [message('stream-first', 'assistant', 't1'), message('u1', 'user', 't1'), message('u2', 'user', 't2'), message('system-error', 'system', 't1'), message('stream-second', 'assistant', 't1'), message('final', 'assistant', 't1')]
    expect(ids(orderCreativeMessagesByTurn(values))).toEqual(['u1', 'stream-first', 'system-error', 'stream-second', 'final', 'u2'])
  })

  it('anchors a partially loaded turn at its first known row and leaves legacy rows independent', () => {
    const values = [message('legacy-user', 'user'), message('orphan-first', 'assistant', 'partial'), message('legacy-answer', 'assistant'), message('u2', 'user', 't2'), message('orphan-second', 'assistant', 'partial'), message('empty-turn-id', 'system', ''), message('a2', 'assistant', 't2')]
    expect(ids(orderCreativeMessagesByTurn(values))).toEqual(['legacy-user', 'orphan-first', 'orphan-second', 'legacy-answer', 'u2', 'a2', 'empty-turn-id'])
  })

  it('keeps equal-content turns distinct and is idempotent without changing the records or input array', () => {
    const values = Object.freeze([Object.freeze(message('u1', 'user', 'not-a-sortable-uuid-z')), Object.freeze(message('u2', 'user', 'not-a-sortable-uuid-a')), Object.freeze({ ...message('a1', 'assistant', 'not-a-sortable-uuid-z'), refs: [{ kind: 'document', id: 'real-document', revision: 3 }] })])
    const original = JSON.stringify(values), ordered = orderCreativeMessagesByTurn(values)
    expect(ids(ordered)).toEqual(['u1', 'a1', 'u2'])
    expect(orderCreativeMessagesByTurn(ordered)).toEqual(ordered)
    expect(ordered[1]).toBe(values[2]); expect(JSON.stringify(values)).toBe(original)
  })
  it('keeps independently identified reanswers after all source rows and before the next turn', () => {
    const r1 = { ...message('r1', 'assistant', 'operation-1'), answerSourceTurnId: 't1' }
    const r2 = { ...message('r2', 'assistant', 'operation-2'), answerSourceTurnId: 't1' }
    const values = [message('u1', 'user', 't1'), message('u2', 'user', 't2'), message('a1', 'assistant', 't1'), r1, message('a2', 'assistant', 't2'), message('late-result', 'assistant', 't1'), r2]
    const ordered = orderCreativeMessagesByTurn(values)
    expect(ids(ordered)).toEqual(['u1', 'a1', 'late-result', 'r1', 'r2', 'u2', 'a2'])
    expect(orderCreativeMessagesByTurn(ordered)).toEqual(ordered)
    expect(ordered[3]).toBe(r1)
    expect(ordered[4]).toBe(r2)
  })

  it('preserves the page position when the source turn is absent', () => {
    const values = [message('legacy', 'assistant'), { ...message('retry', 'assistant', 'operation'), answerSourceTurnId: 'off-page' }, message('u2', 'user', 't2'), message('a2', 'assistant', 't2')]
    expect(orderCreativeMessagesByTurn(values)).toEqual(values)
  })
})
