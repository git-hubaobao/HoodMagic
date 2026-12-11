import { describe, expect, it } from 'vitest'
import { generationOwnerKey, parseGenerationOwner, sameGenerationOwner } from './owner'

describe('explicit generation ownership', () => {
  it('keeps two Chat messages and a canvas node independent', () => {
    const a = { kind: 'chat' as const, workspaceItemId: 'A', messageId: 'message' }
    const b = { ...a, workspaceItemId: 'B' }
    const canvas = { kind: 'canvas' as const, workspaceItemId: 'A', workflowId: 'workflow', nodeId: 'message' }
    expect(new Set([generationOwnerKey(a), generationOwnerKey(b), generationOwnerKey(canvas)]).size).toBe(3)
    expect(sameGenerationOwner(a, { ...a })).toBe(true)
  })
  it('rejects graph identity and private execution fields in Chat DTOs', () => {
    const owner = { kind: 'chat', workspaceItemId: 'chat', messageId: 'message' }
    for (const field of ['workflowId', 'nodeId', 'executionScopeId', 'apiKey']) expect(() => parseGenerationOwner({ ...owner, [field]: 'not-allowed' })).toThrow('cannot contain canvas')
  })
  it('does not infer a kind from prefixes or silently accept malformed IDs', () => {
    expect(() => parseGenerationOwner({ workspaceItemId: 'chat:123', messageId: 'm' })).toThrow('kind')
    expect(() => parseGenerationOwner({ kind: 'chat', workspaceItemId: ' A ', messageId: 'm' })).toThrow('identity')
    expect(() => parseGenerationOwner({ kind: 'canvas', workspaceItemId: 'A', workflowId: 'w', nodeId: '' })).toThrow('identity')
  })
  it('uses unambiguous structured keys even when IDs contain separators', () => {
    expect(generationOwnerKey({ kind: 'chat', workspaceItemId: 'a:b', messageId: 'c' })).not.toBe(generationOwnerKey({ kind: 'chat', workspaceItemId: 'a', messageId: 'b:c' }))
  })
})
