import {
  createPrimaryWorkflow,
  type VideoGenerationMode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CanvasVideoOperationComposer } from '../../features/canvas/components/CanvasVideoOperationComposer'
import type { GenerateViewController } from '../../views/generation/useGenerateViewController'
import { VideoGenerationComposer } from '../../views/generation/VideoGenerationComposer'
import { type WorkflowNodeActions, WorkflowNodeActionsProvider } from '../workflow/workflowNodeActions'
import type { WorkflowVideoModelOption } from '../workflow/workflowNodeModels'
import type { MediaComposer } from './MediaComposer'
import { VIDEO_OPERATION_MODES, videoOperationLabel } from './videoOperationModel'

const capture = vi.hoisted(() => ({
  composer: vi.fn<(props: ComponentProps<typeof MediaComposer>) => null>(() => null),
}))

// Keep both business callers real; observe the choice they pass to the shared menu.
vi.mock('./MediaComposer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./MediaComposer')>()),
  MediaComposer: capture.composer,
}))

const orderedModes: readonly VideoGenerationMode[] = [
  'text_only',
  'reference',
  'first_frame',
  'last_frame',
  'first_last_frame',
  'edit',
  'extend',
  'avatar',
  'lip_sync',
  'motion_control',
]
const labels = {
  zh: ['文生视频', '全能参考', '首帧参考', '尾帧参考', '首尾帧参考', '视频编辑', '视频延长', '数字人', '对嘴型', '动作控制'],
  en: [
    'Text to video',
    'Omni reference',
    'First frame reference',
    'Last frame reference',
    'First and last frame references',
    'Edit video',
    'Extend video',
    'Avatar',
    'Lip sync',
    'Motion control',
  ],
}
const model: WorkflowVideoModelOption = {
  id: 'mode-fixture-model',
  label: 'Mode fixture',
  model: 'mode-fixture',
  supportedResolutions: ['720p'],
  supportedRatios: ['16:9'],
  durationMin: 4,
  durationMax: 12,
  allowSmartDuration: false,
  supportsAudio: false,
  supportsWebSearch: false,
  supportsOmniReference: false,
  supportsFirstFrame: false,
  supportsFirstLastFrame: false,
  operations: {
    text_only: 'ready',
    reference: 'ready',
    first_frame: 'ready',
    last_frame: 'ready',
    first_last_frame: 'ready',
    edit: 'ready',
    extend: 'ready',
    avatar: 'ready',
    lip_sync: 'ready',
    motion_control: 'ready',
  },
}
const renderChoice = (
  surface: 'chat' | 'canvas',
  language: 'zh' | 'en',
  capabilities: WorkflowVideoModelOption | null = model,
  currentMode: VideoGenerationMode = 'first_frame',
) => {
  capture.composer.mockClear()
  const onChange = vi.fn()
  if (surface === 'chat') {
    const controller = {
      language,
      selectedVideoCapabilities: capabilities,
      videoGenerationMode: currentMode,
      selectedMedia: [],
      assets: [],
      duration: '5',
      resolution: '720p',
      ratio: '16:9',
      prompt: 'Keep the original prompt.',
      videoPromptRef: { current: null },
      text: { guidance: 'Video prompt', submit: 'Generate' },
      videoModelSelectionValue: capabilities?.id ?? '',
      videoModelSelectOptions: [],
      videoModelOptions: [],
      videoRatioOptions: ['16:9'],
      setVideoGenerationMode: onChange,
      canSubmit: false,
    } as unknown as GenerateViewController
    renderToStaticMarkup(<VideoGenerationComposer controller={controller} />)
  } else {
    const base = createPrimaryWorkflow('mode-choice-regression', '2026-10-13T00:00:00.000Z')
    const node: WorkflowVideoGenerationNode = {
      id: 'mode-video-node',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Video',
        prompt: 'Keep the original prompt.',
        modelConfigId: model.id,
        generationMode: currentMode,
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
      },
    }
    const actions: WorkflowNodeActions = {
      language,
      workflow: { ...base, nodes: [node], edges: [] },
      mutationsDisabled: false,
      runsByNodeId: new Map(),
      runningNodeIds: new Set(),
      modifiedNodeIds: new Set(),
      videoModelOptions: capabilities ? [capabilities] : [],
      getMentionCandidates: () => [],
      hasMentionConsumers: () => false,
      onPromptChange: vi.fn(),
      onPromptMentionSelect: () => false,
      onRunNode: vi.fn(),
      getRunDisabledReason: () => undefined,
      onUpdateVideo: (_id, patch) => onChange(patch.generationMode),
    }
    renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={actions}>
        <CanvasVideoOperationComposer node={node} disabled={false} onError={vi.fn()} />
      </WorkflowNodeActionsProvider>,
    )
  }
  const props = capture.composer.mock.calls.at(-1)?.[0]
  const choice = surface === 'chat' ? props?.operationChoice : props?.mode
  if (!choice) throw new Error(`${surface} video mode choice was not rendered`)
  return { choice, onChange }
}

describe('shared Chat and Canvas video mode copy and order', () => {
  it('orders text, references, editing and reviewed specialized operations consistently', () => {
    expect(VIDEO_OPERATION_MODES).toEqual(orderedModes)
  })

  it.each(['zh', 'en'] as const)('keeps each %s label bound to its original mode value', (language) => {
    expect(orderedModes.map((mode) => videoOperationLabel(mode, language === 'zh'))).toEqual(labels[language])
  })

  describe.each(['chat', 'canvas'] as const)('%s business caller', (surface) => {
    it.each(['zh', 'en'] as const)('passes the shared order and %s copy to its actual mode menu', (language) => {
      const { choice, onChange } = renderChoice(surface, language)

      expect(choice.value).toBe('first_frame')
      expect(choice.options.map(({ value }) => value)).toEqual(orderedModes)
      expect(choice.options.map(({ label }) => label)).toEqual(labels[language])
      if (surface === 'chat') expect(choice.options.every(({ group }) => group === undefined)).toBe(true)
      expect(choice.options.every(({ disabled }) => !disabled)).toBe(true)
      expect(onChange).not.toHaveBeenCalled()
    })

    it('keeps ready, unsupported and unintegrated model conditions while retaining every option', () => {
      const { choice, onChange } = renderChoice(surface, 'zh', {
        ...model,
        operations: {
          text_only: 'ready',
          reference: 'unsupported',
          first_frame: 'ready',
          last_frame: 'unintegrated',
          first_last_frame: 'unsupported',
          edit: 'unsupported',
          extend: 'ready',
          avatar: 'unsupported',
          lip_sync: 'unintegrated',
          motion_control: 'unsupported',
        },
      })

      expect(choice.options.map(({ value }) => value)).toEqual(orderedModes)
      expect(choice.options.map(({ disabled }) => disabled)).toEqual([false, true, false, true, true, true, false, true, true, true])
      choice.onChange('reference')
      choice.onChange('last_frame')
      choice.onChange('first_last_frame')
      choice.onChange('edit')
      choice.onChange('avatar')
      choice.onChange('lip_sync')
      choice.onChange('motion_control')
      expect(onChange).not.toHaveBeenCalled()
      choice.onChange('first_frame')
      choice.onChange('extend')
      expect(onChange.mock.calls).toEqual([['first_frame'], ['extend']])
    })

    it('sends the original internal values when supported modes are selected', () => {
      const { choice, onChange } = renderChoice(surface, 'en')

      for (const value of orderedModes) choice.onChange(value)
      expect(onChange.mock.calls).toEqual(orderedModes.map((value) => [value]))
    })

    it('keeps the selected mode unchanged when its model is unavailable', () => {
      const { choice, onChange } = renderChoice(surface, 'zh', null)

      expect(choice.value).toBe('first_frame')
      expect(choice.options.every(({ disabled }) => disabled)).toBe(true)
      for (const value of orderedModes) choice.onChange(value)
      expect(onChange).not.toHaveBeenCalled()
    })
  })
})
