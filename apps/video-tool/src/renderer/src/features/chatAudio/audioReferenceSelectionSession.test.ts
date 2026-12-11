import { describe, expect, it } from 'vitest'
import { isCurrentAudioReferenceSelection, type AudioReferenceSelectionSession } from './audioReferenceSelectionSession'

describe('audio material receipt ownership', () => {
  const ticket: AudioReferenceSelectionSession = { workspaceItemId: 'chat-one', mode: 'video_to_sound', editRevision: 4, selectionToken: 'pick-one' }
  it('accepts only the unchanged selection session', () => {
    expect(isCurrentAudioReferenceSelection(ticket, { ...ticket })).toBe(true)
    expect(isCurrentAudioReferenceSelection(ticket, undefined)).toBe(false)
  })
  it.each([
    { workspaceItemId: 'chat-two' }, { mode: 'music' as const }, { editRevision: 5 },
    { selectionToken: 'pick-two' }, { replaceEntryId: 'another-reference' },
  ])('rejects a late receipt after %j', (change) => {
    expect(isCurrentAudioReferenceSelection(ticket, { ...ticket, ...change })).toBe(false)
  })
})
