import { describe, expect, it } from 'vitest'
import type { RuntimeMessage } from './contracts'
import { runtimeConversationOwnership } from './RuntimeConversationOwnership'

const input = (id: string, text = 'User request'): RuntimeMessage => ({ id, role: 'user', agent: 'hoodmagic', parts: [{ type: 'text', text }] })
const compaction = (id: string): RuntimeMessage => ({ id, role: 'user', agent: 'hoodmagic', parts: [{ type: 'compaction', auto: true, overflow: true }] })
const summary = (id: string, parentId: string): RuntimeMessage => ({ id, parentId, role: 'assistant', summary: true, mode: 'compaction', agent: 'compaction', completed: true, parts: [{ type: 'text', text: 'Private runtime context' }] })
const answer = (id: string, parentId: string, completed = false): RuntimeMessage => ({ id, parentId, role: 'assistant', agent: 'hoodmagic', mode: 'hoodmagic', completed, parts: [{ type: 'text', text: 'Normal public answer' }] })
const inputs = new Map([['main_input_a', 'turn_a'], ['main_input_b', 'turn_b']])

describe('trusted runtime conversation ownership across overflow compaction', () => {
  it('rebuilds exact clone and assistant identities without any request/reply text matching', () => {
    const messages = [input('main_input_a', 'Original text'), answer('empty_attempt', 'main_input_a', true), compaction('compact_request'), summary('compact_summary', 'compact_request'), input('runtime_clone', 'Runtime context may differ'), answer('unfinished_answer', 'runtime_clone')]
    const result = runtimeConversationOwnership(messages, inputs)
    expect([...result.aliases]).toEqual([['runtime_clone', 'turn_a']])
    expect(result.owned.map(value => [value.message.id, value.turnId])).toEqual([['empty_attempt', 'turn_a'], ['unfinished_answer', 'turn_a']])
  })
  it('keeps repeated compactions and subsequent real inputs within their original turns', () => {
    const result = runtimeConversationOwnership([input('main_input_a'), compaction('compact_a1'), summary('summary_a1', 'compact_a1'), input('clone_a1'), compaction('compact_a2'), summary('summary_a2', 'compact_a2'), input('clone_a2'), answer('reply_a', 'clone_a2', true), input('main_input_b'), answer('reply_b', 'main_input_b', true)], inputs)
    expect(result.owned.map(value => [value.message.id, value.turnId])).toEqual([['reply_a', 'turn_a'], ['reply_b', 'turn_b']])
    expect([...result.aliases]).toEqual([['clone_a1', 'turn_a'], ['clone_a2', 'turn_a']])
  })
  it.each(['wrong_parent', 'incomplete', 'error', 'manual', 'foreign_agent', 'intervening_user', 'intervening_assistant', 'missing_original'] as const)('does not borrow the last active turn for %s provenance', mode => {
    let compact = compaction('compact'), hidden = summary('summary', mode === 'wrong_parent' ? 'other_compaction' : 'compact'), clone = input('clone')
    const messages: RuntimeMessage[] = mode === 'missing_original' ? [] : [input('main_input_a')]
    if (mode === 'manual') compact = { ...compact, parts: [{ type: 'compaction', auto: false, overflow: true }] }
    if (mode === 'incomplete') hidden = { ...hidden, completed: false }
    if (mode === 'error') hidden = { ...hidden, error: { name: 'APIError' } }
    if (mode === 'foreign_agent') clone = { ...clone, agent: 'other_agent' }
    messages.push(compact, hidden)
    if (mode === 'intervening_user') messages.push({ ...input('foreign_user'), agent: 'other_agent' })
    if (mode === 'intervening_assistant') messages.push(answer('unrelated_assistant', 'foreign_user'))
    messages.push(clone, answer('must_not_appear', 'clone'))
    const result = runtimeConversationOwnership(messages, inputs)
    expect(result.aliases.size).toBe(0); expect(result.owned).toEqual([])
  })
  it('requires the actual assistant parent ID and does not use ordering or a newer turn as fallback', () => {
    const result = runtimeConversationOwnership([input('main_input_a'), input('unknown_user'), answer('foreign_answer', 'unknown_user'), input('main_input_b'), answer('old_exact_parent', 'main_input_a'), { id: 'missing_parent', role: 'assistant', parts: [{ type: 'text', text: 'No parent identity' }] }, answer('current_exact_parent', 'main_input_b')], inputs)
    expect(result.owned.map(value => [value.message.id, value.turnId])).toEqual([['old_exact_parent', 'turn_a'], ['current_exact_parent', 'turn_b']])
  })
})
