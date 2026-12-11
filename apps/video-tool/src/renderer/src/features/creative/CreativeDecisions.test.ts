import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CreativeRecord } from '../../../../shared/creative/contracts'
import { CreativeDecisions, readCreativeDecisionReceipt } from './CreativeDecisions'

const input = { operationId: 'human-write', projectId: 'project', decisionId: 'decision', expectedRevision: 2, answer: 'detail' }
const receipt = { decisionId: 'decision', projectId: 'project', revision: 3, status: 'answered', answer: 'detail', contextRevision: 2, workspaceId: 'workspace', affectedWorkIds: ['work-a', 'work-b'], reviewRequired: true }
describe('human decision revision and review presentation', () => {
  it('accepts only the authoritative current decision and complete review receipt', () => {
    expect(readCreativeDecisionReceipt({ result: receipt }, input, 'revise')).toEqual(receipt)
    expect(() => readCreativeDecisionReceipt({ result: { ...receipt, revision: 99 } }, input, 'revise')).toThrow('receipt_mismatch')
    expect(() => readCreativeDecisionReceipt({ result: { ...receipt, answer: 'scene' } }, input, 'revise')).toThrow('receipt_mismatch')
    expect(() => readCreativeDecisionReceipt({ result: { ...receipt, decisionId: 'other' } }, input, 'revise')).toThrow('receipt_mismatch')
    expect(() => readCreativeDecisionReceipt({ result: { ...receipt, reviewRequired: false } }, input, 'revise')).toThrow('review_receipt_mismatch')
    expect(() => readCreativeDecisionReceipt({ result: { ...receipt, contextRevision: undefined } }, input, 'revise')).toThrow('review_receipt_mismatch')
    const reviewed = { ...receipt, revision: 4, reviewRequired: false }
    expect(readCreativeDecisionReceipt({ result: reviewed }, { operationId: 'human-review', projectId: input.projectId, decisionId: input.decisionId, expectedRevision: 3, reason: 'Reviewed retained deliveries.' }, 'review')).toEqual(reviewed)
  })
  it('renders both languages with explicit revision, review and retained-result semantics without starting work', () => {
    const onAnswer = vi.fn(), onRevise = vi.fn(), onResolveReview = vi.fn(), onAnswered = vi.fn()
    const decision: CreativeRecord = { id: 'decision', kind: 'document', projectId: 'project', revision: 3, value: { kind: 'decision', question: 'Direction?', choices: [{ id: 'detail', label: 'Product details' }, { id: 'scene', label: 'Usage scene' }], ...receipt }, createdAt: '2026-11-07', updatedAt: '2026-11-07' }
    const render = (language: 'zh' | 'en') => renderToStaticMarkup(createElement(CreativeDecisions, { documents: [decision], projectId: 'project', language, onAnswer, onRevise, onResolveReview, onAnswered }))
    const zh = render('zh'), en = render('en')
    expect(zh).toContain('修改决定'); expect(zh).toContain('确认已重审'); expect(zh).toContain('上下文版本'); expect(zh).toContain('后续执行仍需明确继续')
    expect(en).toContain('Revise decision'); expect(en).toContain('Confirm review complete'); expect(en).toContain('Context revision'); expect(en).toContain('retained deliveries')
    expect(zh).toContain('data-decision-revision="3"'); expect(zh).toContain('data-review-required="true"')
    expect(onAnswer).not.toHaveBeenCalled(); expect(onRevise).not.toHaveBeenCalled(); expect(onResolveReview).not.toHaveBeenCalled()
  })
})
