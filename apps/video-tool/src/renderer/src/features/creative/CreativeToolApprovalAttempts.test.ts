import { expect, it } from 'vitest'
import { CreativeToolApprovalAttempts, type CreativeApprovalAttempt } from './CreativeToolApprovalAttempts'

const make = (sessionId: string): CreativeApprovalAttempt => ({ original: { operationId: `human-${sessionId}`, projectId: 'project', sessionId, approvalId: `approval-${sessionId}`, expectedRevision: 3, decision: 'approve' }, item: { id: `approval-${sessionId}`, revision: 3, projectId: 'project', sessionId, turnId: `turn-${sessionId}`, toolName: 'canvas_apply', summary: { zh: '修改开场画板', en: 'Edit the opening canvas' }, status: 'pending', createdAt: '', updatedAt: '' } })

it('retains only public original review identities across remounts without erasing another chat', () => {
  const cache = new Map<string, string>(), storage = { getItem: (key: string) => cache.get(key) ?? null, setItem: (key: string, value: string) => { cache.set(key, value) } }
  const first = new CreativeToolApprovalAttempts(storage), second = new CreativeToolApprovalAttempts(storage)
  const original = make('A')
  first.save({ ...original, item: { ...original.item, rawArguments: 'private path and prompt' } as typeof original.item })
  second.save(make('B'))
  expect(new CreativeToolApprovalAttempts(storage).list()).toEqual([original, make('B')])
  expect([...cache.values()].join('')).not.toContain('rawArguments')
  first.remove(original.original)
  expect(second.list()).toEqual([make('B')])
  second.remove({ ...make('B').original, operationId: 'another-operation' })
  expect(first.list()).toEqual([make('B')])
})

it('does not restore malformed scope/revision data as an automatic read identity', () => {
  const original = make('A'), values = [original, { ...original, original: { ...original.original, projectId: 'other' } }, { ...original, original: { ...original.original, expectedRevision: 4 } }, { ...original, item: { ...original.item, status: 'approved' } }]
  const journal = new CreativeToolApprovalAttempts({ getItem: () => JSON.stringify(values), setItem() {} })
  expect(journal.list()).toEqual([original])
})
