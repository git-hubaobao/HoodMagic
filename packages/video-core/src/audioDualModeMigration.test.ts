import { describe, expect, it } from 'vitest'
import { sanitizeWorkflowAudioGenerationNode } from './workflowAudioGenerationNodeSanitizer'
describe('legacy sound active node migration', () => {
  it('keeps all dormant drafts and identity while normalizing active mode idempotently', () => {
    const input = { id: 'old', position: { x: 1, y: 2 }, data: { label: 'Audio', prompt: 'active sound', audioIntent: 'sound', model: 'seed-audio-1.0', providerId: 'seed', modelConfigId: 'stable', audioContent: { lyrics: 'kept', instrumental: false, musicInputMode: 'description', modePrompts: { speech: 'dormant speech', sound: 'dormant sound' } } } }
    const node = sanitizeWorkflowAudioGenerationNode(input)!
    expect(node.data.audioIntent).toBe('speech')
    expect(node.data.prompt).toBe('active sound')
    expect(node.data.modelConfigId).toBe('stable')
    expect(node.data.audioContent?.modePrompts).toEqual({ sound: 'dormant sound', speech: 'active sound', legacySpeech: 'dormant speech' })
    expect(sanitizeWorkflowAudioGenerationNode(node)).toEqual(node)
  })
  it('keeps unknown model identity in a speech draft instead of guessing a replacement', () => {
    const node = sanitizeWorkflowAudioGenerationNode({ id: 'old', position: { x: 0, y: 0 }, data: { label: 'Audio', prompt: 'keep me', audioIntent: 'sound', modelConfigId: 'missing', model: 'unknown', providerId: 'old' } })!
    expect(node.data).toMatchObject({ audioIntent: 'speech', modelConfigId: 'missing', model: 'unknown', prompt: 'keep me' })
  })
})
