import { expect, it } from 'vitest'
import { sanitizeWorkflowAudioGenerationNode } from './workflowAudioGenerationNodeSanitizer'
it('round-trips finite per-intent drafts and rejects unknown scope or secret properties', () => {
  const data = { label: 'Audio', prompt: 'active video sound', modelConfigId: 'sfx', providerId: '', model: 'sfx', audioIntent: 'video_to_sound',
    parameterState: { schemaId: 'sfx', values: { format: 'mp3' } },
    audioModeDrafts: { speech: { prompt: 'original words', modelConfigId: 'speech-A', providerId: '', model: 'tts',
      parameterState: { schemaId: 'tts', values: { voiceId: 'voice-A' } } }, text_to_sound: { prompt: 'wind', modelConfigId: 'text-sfx', providerId: '', model: 'text-sfx' } } }
  const parsed = sanitizeWorkflowAudioGenerationNode({ id: 'node', position: { x: 0, y: 0 }, data })
  expect(parsed?.data.audioModeDrafts).toEqual(data.audioModeDrafts)
  expect(parsed?.data.audioIntent).toBe('video_to_sound')
  expect(sanitizeWorkflowAudioGenerationNode({ id: 'node', position: { x: 0, y: 0 }, data: { ...data, audioModeDrafts: { speech: { ...data.audioModeDrafts.speech, apiKey: 'forged' } } } })).toBeUndefined()
  expect(sanitizeWorkflowAudioGenerationNode({ id: 'node', position: { x: 0, y: 0 }, data: { ...data, audioModeDrafts: { remote: data.audioModeDrafts.speech } } })).toBeUndefined()
})
