import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import type { WorkflowAudioModelOption } from '../../../components/workflow/audioGenerationController'
import { supportsCanvasAudioPromptMentions } from './useCanvasNodeComposerPromptMentions'

const node = (): WorkflowAudioGenerationNode => ({
  id: 'audio-target',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Audio target',
    prompt: 'Sound',
    providerId: 'display-provider',
    model: 'Display name',
    modelConfigId: 'exact-runtime-binding',
  },
})

const option = (patch: Partial<WorkflowAudioModelOption> = {}): WorkflowAudioModelOption => ({
  id: 'exact-runtime-binding',
  providerId: 'different-display-provider',
  model: 'Different label',
  label: 'Sound model',
  parameterSchemaId: 'test',
  parameterControls: [],
  legacyDisplayBindings: [],
  maxInputChars: 3000,
  promptReferenceMode: 'ordered_audio_mentions',
  audioIntent: 'speech',
  referencePolicy: {
    acceptedMedia: ['audio'],
    maxByMedia: { audio: 3, image: 0 },
    allowsMixedMedia: false,
  },
  legacyOpenAiSpeech: false,
  ...patch,
})

describe('Canvas audio prompt mention enablement', () => {
  it('uses the exact runtime model configuration, not provider or model display names', () => {
    expect(supportsCanvasAudioPromptMentions(node(), [option()])).toBe(true)
    expect(supportsCanvasAudioPromptMentions(node(), [option({ id: 'another-runtime-binding' })])).toBe(false)
    const { modelConfigId: _modelConfigId, ...legacyData } = node().data
    expect(
      supportsCanvasAudioPromptMentions({ ...node(), data: legacyData }, [
        option({ providerId: legacyData.providerId, model: legacyData.model }),
      ]),
    ).toBe(true)
  })

  it('only enables an opted-in speech model with audio references', () => {
    expect(supportsCanvasAudioPromptMentions(node(), [option({ promptReferenceMode: 'none' })])).toBe(false)
    expect(supportsCanvasAudioPromptMentions(node(), [option({ audioIntent: 'speech' })])).toBe(true)
    expect(supportsCanvasAudioPromptMentions(node(), [option({ audioIntent: 'music' })])).toBe(false)
    expect(
      supportsCanvasAudioPromptMentions(node(), [
        option({
          referencePolicy: { acceptedMedia: ['image'], maxByMedia: { image: 1, audio: 0 }, allowsMixedMedia: false },
        }),
      ]),
    ).toBe(false)
  })
})
