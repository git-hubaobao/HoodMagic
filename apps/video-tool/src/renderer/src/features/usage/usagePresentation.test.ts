import { describe, expect, it } from 'vitest'
import { usageFixtureRecord } from '../../../../shared/usage/canonicalUsageFixtures'
import { usageOperationLabel, usageSourceLabel } from './usagePresentation'

describe('independent auxiliary task presentation', () => {
  it.each(['zh', 'en'] as const)('distinguishes lyrics, Cover and connection-owned voice actions (%s)', language => {
    const records = ['chat_audio_lyrics', 'chat_audio_cover', 'voice_clone', 'voice_design'].map(operation => usageFixtureRecord(operation, {
      operation, owner: null, sourceAvailability: 'unresolved', ...(operation.startsWith('voice_') ? {} : { auxiliaryWorkspaceItemId: 'chat-A' }),
    }))
    expect(new Set(records.map(record => usageOperationLabel(record, language))).size).toBe(4)
    expect(usageOperationLabel({ operation: 'canvas_audio_lyrics', mediaKind: 'text' }, language)).toBe(usageOperationLabel(records[0]!, language))
    expect(usageOperationLabel({ operation: 'canvas_audio_cover', mediaKind: 'audio' }, language)).toBe(usageOperationLabel(records[1]!, language))
    expect(usageSourceLabel(records[0]!, new Map([['chat-A', 'Original Chat']]), language)).toBe('Original Chat')
    expect(usageSourceLabel(records[2]!, new Map(), language)).toContain('fixture-connection')
    expect(usageSourceLabel(records[3]!, new Map(), language)).toContain('fixture-connection')
    expect(usageOperationLabel(records[3]!, language)).toBe(language === 'zh' ? '音色设计' : 'Voice design')
  })
})
