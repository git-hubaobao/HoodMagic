import { describe, expect, it } from 'vitest'
import { chatVideoDraftRevision, nextChatVideoDraftRevision, parseChatVideoDraftReceipts } from './chatVideoDraftRevision'
import { createDefaultVideoToolData } from './videoToolDataDefaults'
import { sanitizeVideoToolData } from './videoToolData'
import { setChatVideoDraft, type ChatVideoDraft, type ChatWorkspaceItem } from './workspace'

const draft = (): ChatVideoDraft => ({ videoGenerationMode: 'text_only', modelConfigId: 'video-model', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '' })
function data() {
  const value = createDefaultVideoToolData(), time = '2026-09-30T00:00:00.000Z'
  value.workspaceItems = ['chat-A', 'chat-B'].map((id, index) => ({ id, kind: 'chat', title: id, taskIds: [], sortOrder: index, createdAt: time, updatedAt: time, generationMode: 'audio' }))
  value.activeWorkspaceItem = { kind: 'chat', id: 'chat-B' }
  return value
}
describe('independent Chat video draft revisions and recoverable write receipts', () => {
  it('starts old profiles at revision zero and increments only a changed draft in the captured Chat', () => {
    const value = data(), first = setChatVideoDraft(value, 'chat-A', draft()), item = first.workspaceItems[0] as ChatWorkspaceItem
    expect(chatVideoDraftRevision((value.workspaceItems[0] as ChatWorkspaceItem).videoDraftRevision)).toBe(0)
    expect(item.videoDraftRevision).toBe(1); expect(item.generationMode).toBe('audio')
    expect(first.workspaceItems[1]).toBe(value.workspaceItems[1]); expect(first.activeWorkspaceItem).toEqual(value.activeWorkspaceItem)
    expect(setChatVideoDraft(first, 'chat-A', structuredClone(draft()))).toBe(first)
    const second = setChatVideoDraft(first, 'chat-A', { ...draft(), seed: '123' })
    expect((second.workspaceItems[0] as ChatWorkspaceItem).videoDraftRevision).toBe(2)
    expect(item.videoDraft!.seed).toBe('')
  })
  it('preserves pending receipts through JSON serialization and normal profile sanitization', () => {
    const value = setChatVideoDraft(data(), 'chat-A', draft())
    const item = value.workspaceItems[0] as ChatWorkspaceItem
    item.videoDraftReceipts = [{ operationId: 'director-reference:operation', fingerprint: 'a'.repeat(64), revision: 1 }]
    const reopened = sanitizeVideoToolData(JSON.parse(JSON.stringify(value))), copy = reopened.workspaceItems.find((item) => item.id === 'chat-A') as ChatWorkspaceItem
    expect(copy.videoDraftRevision).toBe(1); expect(copy.videoDraftReceipts).toEqual(item.videoDraftReceipts)
    expect(copy.videoDraft).toEqual(item.videoDraft)
  })
  it.each([null, -1, 0.5, NaN, Infinity, '1'])('rejects corrupted persisted revisions instead of silently restarting their sequence: %s', (value) => {
    expect(() => chatVideoDraftRevision(value)).toThrow()
  })
  it('never overflows the safe integer counter or silently drops invalid receipt identities', () => {
    expect(() => nextChatVideoDraftRevision(Number.MAX_SAFE_INTEGER)).toThrow()
    expect(() => parseChatVideoDraftReceipts([{ operationId: 'duplicate', fingerprint: 'a'.repeat(64), revision: 1 }, { operationId: 'duplicate', fingerprint: 'b'.repeat(64), revision: 2 }])).toThrow()
    expect(() => parseChatVideoDraftReceipts([{ operationId: 'receipt', fingerprint: 'invalid', revision: 1 }])).toThrow()
    expect(() => parseChatVideoDraftReceipts([{ operationId: 'receipt', fingerprint: 'a'.repeat(64) }])).toThrow()
  })
  it('does not silently sanitize a damaged receipt out of a profile and permit duplicate insertion', () => {
    const value = data(); (value.workspaceItems[0] as ChatWorkspaceItem).videoDraftReceipts = [{ operationId: 'broken', fingerprint: 'bad', revision: 1 }]
    expect(() => sanitizeVideoToolData(JSON.parse(JSON.stringify(value)))).toThrow('receipt')
  })
})
