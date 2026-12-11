import {
  completeWorkflowTransferRecipeFields,
  createPrimaryWorkflow,
  type WorkflowAudioGenerationNode,
  type WorkflowDocument,
  type WorkflowImageGenerationNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { useCanvasNodeUpdateActions } from '../../features/canvas/hooks/useCanvasNodeUpdateActions'
import { createHistory } from '../../workflow/history'
import { AudioParameterFields } from '../generation/AudioParameterFields'
import { ImageSecondaryOptions } from '../generation/ImageSecondaryOptions'
import { AudioGenerationComposerControls } from './AudioGenerationComposerControls'
import {
  applyAudioGenerationNodePatch,
  audioParameterValuesFor,
  type WorkflowAudioModelOption,
} from './audioGenerationController'
import { type WorkflowNodeActions, WorkflowNodeActionsProvider } from './workflowNodeActions'

const marker = {
  version: 1 as const,
  source: 'chat_result' as const,
  missingFields: ['prompt', 'count', 'generateAudio', 'lyrics', 'instrumental'],
  inputs: [],
}
const audio: WorkflowAudioGenerationNode = {
  id: 'restored-audio',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Audio',
    prompt: '',
    providerId: '',
    model: '',
    modelConfigId: 'old-model',
    audioIntent: 'music',
    audioContent: { lyrics: '', instrumental: false, musicInputMode: 'lyrics' },
    parameterState: { schemaId: 'old_schema', values: { voiceId: 'old-voice', seed: 0, enabled: false, style: '' } },
    transferRecipe: marker,
  },
}
const option: WorkflowAudioModelOption = {
  id: 'old-model',
  label: 'Audio model',
  providerId: '',
  model: 'Old model',
  parameterSchemaId: 'current_schema',
  parameterControls: [
    {
      key: 'voiceId',
      kind: 'select',
      label: 'Voice',
      defaultValue: 'today-default',
      options: [{ value: 'today-default', label: 'Default' }],
    },
    { key: 'speed', kind: 'slider', label: 'Speed', defaultValue: 1, min: 0, max: 2, step: 0.1 },
  ],
  legacyDisplayBindings: [],
  legacyOpenAiSpeech: false,
  maxInputChars: 9999,
}

describe('restored generation composer state', () => {
  it('shows saved primitives exactly without merging today schema defaults, even when the schema changed', () => {
    expect(audioParameterValuesFor(audio, option)).toEqual(audio.data.parameterState!.values)
    expect(
      audioParameterValuesFor(
        { ...audio, data: { ...audio.data, parameterState: { schemaId: 'old_schema', values: {} } } },
        option,
      ),
    ).toEqual({})
  })
  it('renders missing audio controls blank rather than showing defaults; normal nodes retain existing defaults', () => {
    const schema = { schemaId: option.parameterSchemaId, controls: option.parameterControls }
    const restored = renderToStaticMarkup(
      createElement(AudioParameterFields, {
        schema,
        values: {},
        language: 'en',
        preserveAbsence: true,
        onChange: () => {},
      }),
    )
    expect(restored).toContain('Not recorded; choose a value')
    expect(restored).toContain('value=""')
    expect(restored).not.toContain('value="1"')
    const normal = renderToStaticMarkup(
      createElement(AudioParameterFields, { schema, values: {}, language: 'en', onChange: () => {} }),
    )
    expect(normal).toContain('value="1"')
  })
  it('uses the explicit narrow acknowledgment to avoid clearing dormant lyrics on a prompt or instrumental edit', () => {
    const promptEdit = applyAudioGenerationNodePatch(audio.data, {
      prompt: 'New prompt',
      audioContent: audio.data.audioContent!,
      transferRecipe: completeWorkflowTransferRecipeFields(audio.data.transferRecipe, { prompt: 'New prompt' })!,
    })
    expect(promptEdit.transferRecipe!.missingFields).toEqual(['count', 'generateAudio', 'lyrics', 'instrumental'])
    const instrumental = applyAudioGenerationNodePatch(promptEdit, {
      audioContent: { ...audio.data.audioContent!, instrumental: false },
      transferRecipe: completeWorkflowTransferRecipeFields(promptEdit.transferRecipe, {
        audioContent: { instrumental: false },
      })!,
    })
    expect(instrumental.transferRecipe!.missingFields).toContain('lyrics')
    expect(instrumental.transferRecipe!.missingFields).not.toContain('instrumental')
  })
  it('does not normalize transferred count4, format, ratio, duration0/-1 or absent direction on unrelated edits', () => {
    const image: WorkflowImageGenerationNode = {
      id: 'image',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        providerProfileId: 'historical-profile',
        modelConfigId: 'available-image',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'webp',
        count: 4,
        transferRecipe: marker,
      },
    }
    const video: WorkflowVideoGenerationNode = {
      id: 'video',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Video',
        modelConfigId: 'available-video',
        generationMode: 'extend',
        functionMode: 'video_extender',
        resolution: '4k',
        ratio: '9:16',
        duration: 0,
        seed: -1,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
        transferRecipe: marker,
      },
    }
    const historyRef = {
      current: createHistory({ ...createPrimaryWorkflow('restored'), nodes: [image, video], edges: [] }),
    }
    let updates: ReturnType<typeof useCanvasNodeUpdateActions> | undefined
    const Harness = () => {
      updates = useCanvasNodeUpdateActions({
        historyRef,
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
        commitDocument: (next: WorkflowDocument) => {
          historyRef.current = createHistory(next)
          return true
        },
        imageModelOptions: [
          {
            id: 'available-image',
            label: 'Image',
            providerProfileId: 'current-profile',
            supportedSizes: ['1024x1024'],
            supportedQualities: ['auto'],
            supportedFormats: ['png'],
            maxOutputCount: 1,
          },
        ],
        videoModelOptions: [
          {
            id: 'available-video',
            label: 'Video',
            model: 'model',
            supportedResolutions: ['720p'],
            supportedRatios: ['adaptive'],
            durationMin: 4,
            durationMax: 8,
            allowSmartDuration: true,
            supportsAudio: true,
            supportsWebSearch: false,
            supportsOmniReference: false,
            supportsFirstFrame: false,
            supportsFirstLastFrame: false,
            operations: { extend: 'ready' },
          },
        ],
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    updates!.updateImage('image', { prompt: 'Changed image prompt' })
    updates!.updateVideo('video', { prompt: 'Changed video prompt' })
    expect(historyRef.current.present.nodes[0]!.data).toMatchObject({
      count: 4,
      quality: 'high',
      outputFormat: 'webp',
      providerProfileId: 'historical-profile',
    })
    expect(historyRef.current.present.nodes[1]!.data).toMatchObject({
      ratio: '9:16',
      duration: 0,
      resolution: '4k',
      seed: -1,
      generateAudio: false,
    })
    expect(historyRef.current.present.nodes[1]!.data).not.toHaveProperty('extendDirection')
    expect(historyRef.current.present.nodes[1]!.data).toMatchObject({
      transferRecipe: { missingFields: ['count', 'generateAudio', 'lyrics', 'instrumental'] },
    })
    updates!.updateVideo('video', { generateAudio: false })
    expect(historyRef.current.present.nodes[1]!.data).toMatchObject({
      transferRecipe: { missingFields: ['count', 'lyrics', 'instrumental'] },
    })
  })
  it('keeps missing model and voice feedback on controls without a persistent history banner or a mount-time mutation', () => {
    const node: WorkflowAudioGenerationNode = {
      ...audio,
      data: {
        ...audio.data,
        audioIntent: 'speech',
        parameterState: { schemaId: option.parameterSchemaId, values: {} },
        transferRecipe: { ...marker, missingFields: ['parameterState.voiceId', 'parameterState.speed'] },
      },
    }
    const before = JSON.stringify(node)
    let updates = 0
    const render = (language: 'en' | 'zh', available: boolean) => {
      const actions: WorkflowNodeActions = {
        language,
        workflow: { ...createPrimaryWorkflow('controls'), nodes: [node] },
        mutationsDisabled: false,
        runsByNodeId: new Map(),
        runningNodeIds: new Set(),
        modifiedNodeIds: new Set(),
        getMentionCandidates: () => [],
        hasMentionConsumers: () => false,
        onPromptChange: () => {},
        onPromptMentionSelect: () => false,
        onRunNode: () => {},
        getRunDisabledReason: () => 'Set parameters',
      }
      return renderToStaticMarkup(
        <WorkflowNodeActionsProvider value={actions}>
          <AudioGenerationComposerControls
            node={node}
            disabled={false}
            actions={{
              modelOptions: available ? [option] : [],
              onUpdate: () => {
                updates++
              },
            }}
          />
        </WorkflowNodeActionsProvider>,
      )
    }
    const available = render('en', true)
    expect(available).toContain('Choose voice')
    expect(available).toContain('Set parameters')
    expect(available).not.toContain('Not recorded:')
    expect(available).not.toContain('audio-voice-change-notice')
    expect(render('zh', false)).toContain('原型号已不可用')
    expect(render('zh', false)).not.toContain('历史未记录')
    expect(updates).toBe(0)
    expect(JSON.stringify(node)).toBe(before)
  })
  it('shows missing image values beside their controls without presenting stored placeholders as selected', () => {
    const markup = renderToStaticMarkup(
      createElement(ImageSecondaryOptions, {
        quality: 'high',
        format: 'png',
        count: 1,
        qualities: ['high'],
        formats: ['png'],
        maxCount: 1,
        missingFields: ['quality', 'outputFormat', 'count'],
        chinese: false,
        onQuality: () => {},
        onFormat: () => {},
        onCount: () => {},
      }),
    )
    expect(markup.match(/Choose a value/gu)).toHaveLength(3)
    expect(markup).not.toContain('aria-pressed="true"')
  })
})
