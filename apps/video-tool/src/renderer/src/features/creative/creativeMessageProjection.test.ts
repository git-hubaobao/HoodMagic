import { describe, expect, it } from 'vitest'
import type { CreativeConversationEvent, CreativeMessage, CreativeQueuedInput } from '../../../../shared/creative/contracts'
import { mergeCreativeMessagePages, projectCreativeMessages, projectCreativePendingInputs, projectCreativeTranscriptMessages } from './creativeMessageProjection'
import { mergeCreativeConversationEvents, retainCreativeTransientEvents } from './useCreativeConversationEvents'

const message = (id: string, role: CreativeMessage['role'], turnId?: string): CreativeMessage => ({ id, role, text: `Saved ${id}`, createdAt: '2026-11-12T00:00:00Z', ...(turnId ? { turnId } : {}) })
const event = (sequence: number, messageId: string, turnId: string, patch: Partial<CreativeConversationEvent> = {}): CreativeConversationEvent => ({ projectId: 'project', sessionId: 'A', type: 'assistant_text', sequence, messageId, turnId, text: `Stream ${messageId} ${sequence}`, ...patch })
const ids = (messages: readonly CreativeMessage[]) => messages.map(message => message.id)

describe('durable and streamed creative transcript order', () => {
  it('shows a pending input once above the composer, then restores its original transcript row when Main starts it', () => {
    const queued: CreativeQueuedInput = { id: 'queue-A', operationId: 'next', revision: 4, sessionId: 'A', text: 'Same request', state: 'queued', context: [], createdAt: '' }
    const original = { ...message('native-message-id', 'user', 'next'), text: 'Same request' }
    const saved = [message('first-input', 'user', 'first'), message('first-body', 'assistant', 'first'), original, { ...message('other-input', 'user', 'another'), text: 'Same request' }, { ...message('legacy', 'user'), text: 'Same request' }]
    const queue = projectCreativePendingInputs([queued], saved, [], 'A', 'project')
    expect(ids(projectCreativeTranscriptMessages(saved, queue, 'A'))).toEqual(['first-input', 'first-body', 'other-input', 'legacy'])
    expect(saved[2]).toBe(original)
    const events: CreativeConversationEvent[] = [{ projectId: 'project', sessionId: 'A', turnId: 'next', sequence: 10, type: 'status', state: 'running' }]
    expect(projectCreativePendingInputs([queued], saved, events, 'A', 'project')).toEqual([])
    expect(projectCreativeTranscriptMessages(saved, [], 'A')[2]).toBe(original)
  })

  it('uses exact Main turn scope across stale readiness, foreign events and identical input text', () => {
    const queued: CreativeQueuedInput = { id: 'actual', operationId: 'queued-op', revision: 2, sessionId: 'A', text: 'Same request', state: 'queued', context: [], createdAt: '' }
    const saved = [message('user', 'user', 'queued-op')]
    const foreign = [event(1, 'foreign-answer', 'queued-op', { sessionId: 'B' }), event(2, 'foreign-project', 'queued-op', { projectId: 'other' }), { ...event(3, 'queued-state', 'queued-op'), type: 'status' as const, state: 'queued' as const }]
    expect(projectCreativePendingInputs([queued], saved, foreign, 'A', 'project')).toEqual([queued])
    expect(projectCreativeTranscriptMessages(saved, [{ ...queued, sessionId: 'B' }], 'A')).toEqual(saved)
    expect(projectCreativePendingInputs([queued], [...saved, message('actual-answer', 'assistant', 'queued-op')], [], 'A', 'project')).toEqual([])
    expect(projectCreativePendingInputs([queued], saved, [{ ...event(4, 'read', 'queued-op'), type: 'tool_summary' }], 'A', 'project')).toEqual([])
  })

  it('places interrupted history catch-up after its own old input before newer durable turns', () => {
    const saved = [message('old-input', 'user', 'old-turn'), message('old-error', 'system'), message('next-input', 'user', 'next-turn'), message('next-answer', 'assistant', 'next-turn'), message('latest-input', 'user', 'latest-turn'), message('latest-answer', 'assistant', 'latest-turn')]
    const visible = projectCreativeMessages(saved, [event(101, 'old-opening', 'old-turn'), event(103, 'old-followup', 'old-turn'), event(105, 'old-opening', 'old-turn', { final: true }), event(106, 'foreign-answer', 'old-turn', { sessionId: 'B' })], 'A')
    expect(ids(visible)).toEqual(['old-input', 'old-opening', 'old-followup', 'old-error', 'next-input', 'next-answer', 'latest-input', 'latest-answer'])
    expect(visible.find(message => message.id === 'old-opening')?.text).toBe('Stream old-opening 105')
    expect(saved.map(message => message.id)).toEqual(['old-input', 'old-error', 'next-input', 'next-answer', 'latest-input', 'latest-answer'])
  })

  it('interleaves queued inputs with their real turn and keeps first body order through late final replay', () => {
    const saved = [message('user-one', 'user', 'one'), message('user-two', 'user', 'two'), message('user-three', 'user', 'three')]
    const events = [event(20, 'one-opening', 'one', { final: true }), event(7, 'two-answer', 'two'), event(3, 'one-final', 'one'), event(2, 'one-opening', 'one'), event(21, 'one-opening', 'one', { text: 'Late stale partial' })]
    const visible = projectCreativeMessages(saved, events, 'A')
    expect(ids(visible)).toEqual(['user-one', 'one-opening', 'one-final', 'user-two', 'two-answer', 'user-three'])
    expect(visible[1]?.text).toBe('Stream one-opening 20')
    const durable = message('one-opening', 'assistant', 'one')
    expect(projectCreativeMessages([...saved, durable], events, 'A').find(message => message.id === durable.id)).toEqual(durable)
  })

  it('keeps durable turn ownership and unowned legacy order without inferring from role, ID or timestamps', () => {
    const saved = [message('legacy-user', 'user'), message('legacy-answer', 'assistant'), message('known-user', 'user', 'known'), message('known-answer', 'assistant', 'known')]
    const visible = projectCreativeMessages(saved, [event(1, 'known-answer', 'wrong-turn'), event(2, 'legacy-user', 'wrong-turn')], 'A')
    expect(visible).toEqual(saved)
    expect(ids(projectCreativeMessages(saved, [], 'A'))).toEqual(ids(saved))
  })

  it('uses the recent authoritative overlap without changing IDs or resurrecting a history-only stream', () => {
    const stale = message('answer', 'assistant', 'one'), fresh = { ...stale, text: 'Authoritative final', refs: [{ kind: 'workflow', id: 'real-canvas', revision: 3 }] }
    expect(mergeCreativeMessagePages([message('input', 'user', 'one'), stale], [fresh, message('next', 'user', 'two')])).toEqual([message('input', 'user', 'one'), fresh, message('next', 'user', 'two')])
    const replay = [event(1, 'past-answer', 'past'), event(9, 'past-answer', 'past', { final: true, messageWindow: 'history' })]
    expect(retainCreativeTransientEvents(replay, [])).toEqual([])
    expect(projectCreativeMessages([fresh], replay, 'A')).toEqual([fresh])
  })

  it('keeps an earlier unfinished body before a later durable body using payload-free sequence evidence', () => {
    const later = { ...message('later', 'assistant', 'one'), refs: [{ kind: 'workflow', id: 'real-canvas', revision: 4 }] }
    const saved = [message('input', 'user', 'one'), later], events = [event(1, 'earlier', 'one'), event(2, 'later', 'one', { final: true })]
    const retained = retainCreativeTransientEvents(events, saved)
    expect(retained.find(event => event.messageId === 'later')).toEqual({ projectId: 'project', sessionId: 'A', turnId: 'one', sequence: 2, type: 'assistant_text', messageId: 'later', messageWindow: 'history' })
    expect(ids(projectCreativeMessages(saved, retained, 'A'))).toEqual(['input', 'earlier', 'later'])
    expect(projectCreativeMessages(saved, retained, 'A')[2]).toBe(later)
    const chatter: CreativeConversationEvent[] = Array.from({ length: 2050 }, (_, index) => ({ projectId: 'project', sessionId: 'A', turnId: 'one', type: 'tool_summary', partId: 'progress', sequence: index + 3 }))
    const bounded = retainCreativeTransientEvents(mergeCreativeConversationEvents(retained, chatter, 'A'), saved)
    expect(ids(projectCreativeMessages(saved, bounded, 'A'))).toEqual(['input', 'earlier', 'later'])
    expect(bounded.find(event => event.messageId === 'later')).toEqual(retained.find(event => event.messageId === 'later'))
    const complete = [saved[0]!, later, message('earlier', 'assistant', 'one')]
    expect(ids(projectCreativeMessages(complete, retainCreativeTransientEvents(retained, complete), 'A'))).toEqual(['input', 'earlier', 'later'])
    expect(retainCreativeTransientEvents(retained, []).filter(event => event.messageWindow === 'history')).toHaveLength(1)
    expect(retainCreativeTransientEvents(retained.filter(event => event.messageId === 'later'), [])).toEqual([])
  })

  it('retains first placement and final text across a busy cursor window without pinning all tool events', () => {
    const opening = event(1, 'opening', 'one'), final = event(2, 'opening', 'one', { text: 'Proven final', final: true }), next = event(3, 'next-body', 'one')
    const tools: CreativeConversationEvent[] = Array.from({ length: 2050 }, (_, index) => ({ projectId: 'project', sessionId: 'A', turnId: 'one', type: 'tool_summary', partId: 'progress', sequence: index + 4 }))
    const merged = mergeCreativeConversationEvents([opening, final, next], [...tools, event(2054, 'next-body', 'one'), event(2055, 'opening', 'one', { text: 'Late partial' })], 'A')
    const visible = projectCreativeMessages([message('input', 'user', 'one')], merged, 'A')
    expect(ids(visible)).toEqual(['input', 'opening', 'next-body'])
    expect(visible[1]?.text).toBe('Proven final')
    expect(merged.length).toBeLessThan(2010)
    expect(merged.some(event => event.sequence === 1)).toBe(true)
    expect(merged.some(event => event.sequence === 4)).toBe(false)
  })
})
