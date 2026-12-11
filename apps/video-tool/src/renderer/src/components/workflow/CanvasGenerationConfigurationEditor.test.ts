import { describe, expect, it } from 'vitest'
import { audioModeSwitchPatch, audioModelSwitchPatch } from './AudioGenerationComposerControls'
import { audioRunDisabledCode, applyAudioGenerationNodePatch, audioModelOptionsFromCatalog, defaultAudioGenerationFromCatalog } from './audioGenerationController'
import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import type { WorkflowAudioModelOption } from './audioGenerationController'

describe('AudioGenerationComposerControls model switching', () => {
  it('retains mode-specific drafts and long lyrics across switches without carrying an incompatible model', () => {
    const node = {
      id: 'audio-1',
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Audio', prompt: 'old sound', providerId: 'seed', model: 'seed-audio-1.0',
        modelConfigId: 'seed-1', audioIntent: 'sound',
        parameterState: { schemaId: 'volcengine_seed_audio_v1', values: { format: 'mp3' } },
        audioContent: {
          lyrics: '[Verse]\n' + '重要歌词\n'.repeat(200),
          instrumental: false, musicInputMode: 'lyrics', modePrompts: { music: 'old music' },
        },
      },
    } satisfies WorkflowAudioGenerationNode
    const afterMusic = applyAudioGenerationNodePatch(node.data,
      audioModeSwitchPatch(node, [], 'music'))
    expect(afterMusic).toMatchObject({
      audioIntent: 'music', prompt: 'old music', providerId: '', model: '',
      audioContent: { modePrompts: { sound: 'old sound', music: 'old music' } },
    })
    expect(afterMusic.modelConfigId).toBeUndefined()
    expect(afterMusic.parameterState).toBeUndefined()
    const back = applyAudioGenerationNodePatch({ ...node.data, ...afterMusic },
      audioModeSwitchPatch({ ...node, data: afterMusic }, [], 'sound'))
    expect(back.prompt).toBe('old sound')
    expect(back.audioContent?.lyrics).toBe(node.data.audioContent.lyrics)
  })
  it('switches schema defaults without retaining legacy OpenAI fields', () => {
    const generativeAudio = {
      id: 'audio-generation',
      label: 'Audio generation',
      providerId: 'audio-provider',
      model: 'seed-audio-1.0',
      parameterSchemaId: 'volcengine_seed_audio_v1',
      legacyDisplayBindings: [],
      parameterControls: [
        {
          key: 'format',
          kind: 'select',
          label: 'Format',
          defaultValue: 'mp3',
          options: [{ value: 'mp3', label: 'mp3' }],
        },
        {
          key: 'enableSubtitle',
          kind: 'toggle',
          label: 'Subtitles',
          defaultValue: false,
        },
      ],
      maxInputChars: 3000,
      promptReferenceMode: 'ordered_audio_mentions',
      legacyOpenAiSpeech: false,
    } satisfies WorkflowAudioModelOption

    expect(audioModelSwitchPatch(generativeAudio)).toEqual({
      audioIntent: 'speech',
      modelConfigId: 'audio-generation',
      providerId: 'audio-provider',
      model: 'seed-audio-1.0',
      parameterState: {
        schemaId: 'volcengine_seed_audio_v1',
        values: { format: 'mp3', enableSubtitle: false },
      },
      voice: null,
      responseFormat: null,
      speed: null,
    })
  })

  it('does not apply a model switch from an incomplete parameter projection', () => {
    const incompleteProjection = {
      id: 'audio-generation',
      label: 'Audio generation',
      providerId: 'audio-provider',
      model: 'seed-audio-1.0',
      maxInputChars: 3000,
      promptReferenceMode: 'ordered_audio_mentions',
      legacyOpenAiSpeech: false,
    } as unknown as WorkflowAudioModelOption

    expect(audioModelSwitchPatch(incompleteProjection)).toBeUndefined()
  })

  it('keeps music unselected on first entry and restores a saved MiniMax choice without discarding lyrics', () => {
    const music = {
      id: 'music-1', label: 'Music', providerId: 'minimax', model: 'music-3.0',
      audioIntent: 'music' as const, musicInputModes: ['lyrics', 'auto_lyrics'] as const,
      parameterSchemaId: 'minimax_music_v1', parameterControls: [], legacyDisplayBindings: [],
      maxInputChars: 2000, legacyOpenAiSpeech: false,
    } satisfies WorkflowAudioModelOption
    const node = {
      id: 'audio-2', type: 'audio_generation' as const, position: { x: 0, y: 0 },
      data: {
        label: 'Audio', prompt: 'rain', providerId: '', model: '', audioIntent: 'sound' as const,
        audioContent: { lyrics: 'Kept verse', instrumental: false, musicInputMode: 'description' as const },
      },
    } satisfies WorkflowAudioGenerationNode
    const patched = applyAudioGenerationNodePatch(node.data, audioModeSwitchPatch(node, [music], 'music'))
    expect(patched.audioContent).toMatchObject({ lyrics: 'Kept verse', musicInputMode: 'description' })
    expect(patched.audioIntent).toBe('music')
    expect(patched.modelConfigId).toBeUndefined()
    const savedNode = { ...node, data: { ...node.data, audioModeDrafts: {
      music: { prompt: 'Saved song', providerId: music.providerId, model: music.model, modelConfigId: music.id },
    } } } satisfies WorkflowAudioGenerationNode
    const restored = applyAudioGenerationNodePatch(savedNode.data, audioModeSwitchPatch(savedNode, [music], 'music'))
    expect(restored).toMatchObject({ audioIntent: 'music', modelConfigId: music.id, prompt: 'Saved song',
      audioContent: { lyrics: 'Kept verse', musicInputMode: 'auto_lyrics' } })
  })
})


describe('Audio intent defaults and compatible voices', () => {
  const option = (id: string): WorkflowAudioModelOption => ({
    id, label: id, providerId: 'fixture', model: id, audioIntent: 'speech',
    parameterSchemaId: id, legacyDisplayBindings: [], maxInputChars: 1000, legacyOpenAiSpeech: false,
    parameterControls: [{ key: 'voiceId', kind: 'select', label: 'Voice', defaultValue: 'Cherry',
      options: [{ value: 'Cherry', label: 'Cherry' }, { value: 'shared-voice', label: 'Shared voice' }] }],
  })
  const node: WorkflowAudioGenerationNode = { id: 'audio', type: 'audio_generation', position: { x: 0, y: 0 },
    data: { label: 'Audio', prompt: 'Hello', model: '', providerId: '', audioIntent: 'sound' } }
  it('retains a compatible voice and falls back to the target default for incompatible voices', () => {
    expect(audioModelSwitchPatch(option('flash'), 'shared-voice')?.parameterState).toEqual({
      schemaId: 'flash', values: { voiceId: 'shared-voice' },
    })
    expect(audioModelSwitchPatch(option('flash'), 'foreign-voice')?.parameterState).toEqual({
      schemaId: 'flash', values: { voiceId: 'Cherry' },
    })
  })
  it('does not auto-select a directory default or first model and restores an explicit mode draft', () => {
    const first = option('first')
    const preferred = { ...option('preferred'), isIntentDefault: true }
    for (const options of [[first, preferred], [preferred, first]]) {
      expect(audioModeSwitchPatch(node, options, 'speech').modelConfigId).toBeNull()
      const savedNode = { ...node, data: { ...node.data, audioModeDrafts: {
        speech: { prompt: 'Saved speech', providerId: first.providerId, model: first.model, modelConfigId: first.id },
      } } } satisfies WorkflowAudioGenerationNode
      expect(audioModeSwitchPatch(savedNode, options, 'speech')).toMatchObject({
        modelConfigId: first.id, prompt: 'Saved speech',
      })
    }
    expect(audioModeSwitchPatch(node, [first, option('second')], 'speech').modelConfigId).toBeNull()
  })
  it('projects each explicit safe catalog intent default instead of using the generic audio default', () => {
    const catalog = { schemaVersion: 1 as const, retiredModels: [], defaults: { audio: 'first', speech: 'preferred' },
      models: ['first', 'preferred'].map((id) => ({
        modelConfigId: id, mediaKind: 'audio' as const, display: { groupLabel: 'Fixture', modelLabel: id },
        readiness: 'ready' as const, surfaces: { canvas: 'ready' as const, chat: 'not_applicable' as const },
        capabilities: { audioIntent: 'speech' as const, maxInputChars: 1000,
          parameterSchema: { modelConfigId: id, schemaId: id, controls: option(id).parameterControls, legacyDisplayBindings: [] } },
      })),
    }
    const projected = audioModelOptionsFromCatalog(catalog)
    expect(projected.map(({ id, isIntentDefault }) => ({ id, isIntentDefault }))).toEqual([
      { id: 'first', isIntentDefault: false }, { id: 'preferred', isIntentDefault: true },
    ])
    expect(audioModeSwitchPatch(node, projected, 'speech').modelConfigId).toBeNull()
  })
})

it('never falls back from ordinary speech creation to a music default', () => {
  const ready = (id: string, audioIntent: 'speech' | 'music') => ({ modelConfigId: id, mediaKind: 'audio' as const,
    display: { groupLabel: 'Fixture', modelLabel: id }, readiness: 'ready' as const,
    surfaces: { canvas: 'ready' as const, chat: 'not_applicable' as const }, capabilities: { audioIntent, maxInputChars: 3000 } })
  const base = { schemaVersion: 1 as const, retiredModels: [], defaults: { audio: 'music', music: 'music', speech: 'speech-z' } }
  expect(defaultAudioGenerationFromCatalog({ ...base, models: [ready('music', 'music')] })).toBeUndefined()
  expect(defaultAudioGenerationFromCatalog({ ...base, models: [] })).toBeUndefined()
  expect(defaultAudioGenerationFromCatalog({ ...base, models: [ready('music', 'music'), ready('speech-a', 'speech'), ready('speech-z', 'speech')] })?.modelConfigId).toBe('speech-z')
  expect(defaultAudioGenerationFromCatalog({ ...base, defaults: {}, models: [ready('speech-z', 'speech'), ready('speech-a', 'speech')] })?.modelConfigId).toBe('speech-a')
})

it('keeps the compatibility speech archive across repeated mode switches', () => {
  const node: WorkflowAudioGenerationNode = { id: 'old', type: 'audio_generation', position: { x: 0, y: 0 },
    data: { label: 'Audio', prompt: 'current voice', providerId: '', model: '', audioIntent: 'speech',
      audioContent: { lyrics: 'verse', instrumental: false, musicInputMode: 'description',
        modePrompts: { speech: 'current voice', sound: 'old sound', legacySpeech: 'old speech' } } } }
  const music = applyAudioGenerationNodePatch(node.data, audioModeSwitchPatch(node, [], 'music'))
  const speech = applyAudioGenerationNodePatch(music, audioModeSwitchPatch({ ...node, data: music }, [], 'speech'))
  expect(speech.prompt).toBe('current voice')
  expect(speech.audioContent?.modePrompts).toMatchObject({ sound: 'old sound', legacySpeech: 'old speech' })
})

it('projects reviewed music fields independently of the custom display label', () => {
  const catalog = { defaults: {}, models: [{ modelConfigId: 'music-v1', mediaKind: 'audio', readiness: 'ready', surfaces: { canvas: 'ready' }, display: { modelLabel: 'My renamed music model' },
    capabilities: { audioIntent: 'music', maxInputChars: 2000, lyricsUsesDescription: false, supportsInstrumental: true,
      musicInputModes: ['description', 'lyrics'], parameterSchema: { schemaId: 'bailian_fun_music_v1', controls: [], legacyDisplayBindings: [] } },
  }] } as unknown as Parameters<typeof audioModelOptionsFromCatalog>[0]
  expect(audioModelOptionsFromCatalog(catalog)[0]).toMatchObject({ model: 'My renamed music model', lyricsUsesDescription: false, supportsInstrumental: true })
})

it('does not disable Canvas lyric-only generation for a long dormant description', () => {
  const model = { id: 'music', audioIntent: 'music', maxInputChars: 2000, lyricsUsesDescription: false, parameterSchemaId: 'bailian_fun_music_v1', parameterControls: [], legacyDisplayBindings: [] } as unknown as WorkflowAudioModelOption
  const node = { id: 'music-node', type: 'audio_generation', data: { modelConfigId: 'music', audioIntent: 'music', audioContent: { lyrics: 'A song verse', musicInputMode: 'lyrics', instrumental: false } } } as WorkflowAudioGenerationNode
  expect(audioRunDisabledCode(node, 'old '.repeat(600), undefined, [model])).toBeUndefined()
  expect(audioRunDisabledCode(node, 'old '.repeat(600), undefined, [{ ...model, lyricsUsesDescription: true }])).toBe('prompt')
})
