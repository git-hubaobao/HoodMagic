import type {
  WorkflowAudioGenerationNode,
  WorkflowDocument,
  WorkflowImageGenerationNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CanvasWorkflowNodeActionsProvider } from '../../../components/workflow/AudioWorkflowNodes'
import type { WorkflowNodeActions } from '../../../components/workflow/workflowNodeActionTypes'
import { CanvasNodeComposerLayer } from './CanvasNodeComposerLayer'

const baseWorkflow = createPrimaryWorkflow('composer-layer', '2026-08-06T00:00:00.000Z')
const textNode: WorkflowTextGenerationNode = {
  id: 'text-1',
  type: 'text_generation',
  position: { x: 240, y: 360 },
  data: {
    label: 'Text',
    prompt: 'Draft a concise brief.',
    documentText: 'Current copy',
    generationPrompt: 'Draft a concise brief.',
    providerId: 'provider-1',
    model: 'text-model',
    temperature: 0.7,
    maxTokens: 512,
  },
}
const videoNode = baseWorkflow.nodes.find(
  (node): node is WorkflowVideoGenerationNode => node.type === 'video_generation',
)
if (!videoNode) throw new Error('Video composer fixture is required.')
videoNode.data.generationMode = 'reference'
videoNode.data.modelConfigId = 'sd2-fixture'
const imageEditorNode: WorkflowImageGenerationNode = {
  id: 'image-editor-1',
  type: 'image_generation',
  position: { x: 480, y: 360 },
  data: {
    label: 'Image editor',
    providerProfileId: 'image-provider',
    modelConfigId: 'image-model',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    functionMode: 'image_editor',
  },
}
const orderedAudioNode: WorkflowAudioGenerationNode = {
  id: 'audio-ordered-1',
  type: 'audio_generation',
  position: { x: 720, y: 360 },
  data: {
    label: 'Ordered audio',
    prompt: 'Blend the selected audio.',
    providerId: 'audio-provider',
    model: 'audio-ordered',
  },
}
const plainAudioNode: WorkflowAudioGenerationNode = {
  id: 'audio-plain-1',
  type: 'audio_generation',
  position: { x: 960, y: 360 },
  data: {
    label: 'Plain audio',
    prompt: 'Read this text.',
    providerId: 'audio-provider',
    model: 'audio-plain',
  },
}
const workflow: WorkflowDocument = {
  ...baseWorkflow,
  nodes: [...baseWorkflow.nodes, textNode, imageEditorNode, orderedAudioNode, plainAudioNode],
}

const workflowActions: WorkflowNodeActions = {
  language: 'en',
  workflow,
  mutationsDisabled: false,
  runsByNodeId: new Map(),
  runningNodeIds: new Set(),
  modifiedNodeIds: new Set(),
  textModelOptions: [
    {
      id: 'text-model',
      label: 'Text model',
      providerId: textNode.data.providerId,
      model: textNode.data.model,
      supportsImageInput: false,
    },
  ],
  videoModelOptions: [
    {
      id: 'sd2-fixture',
      label: 'SD2',
      model: 'sd2-fixture',
      supportedResolutions: ['720p'],
      supportedRatios: ['adaptive'],
      durationMin: 4,
      durationMax: 15,
      allowSmartDuration: true,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsOmniReference: true,
      supportsFirstFrame: true,
      supportsFirstLastFrame: true,
    },
  ],
  getMentionCandidates: () => [],
  hasMentionConsumers: () => false,
  onPromptChange: () => undefined,
  onPromptMentionSelect: () => false,
  onRunNode: () => undefined,
  getRunDisabledReason: () => undefined,
  onUpdateText: () => undefined,
  onOpenContextPicker: () => undefined,
}

const renderComposer = (nodeId: string, overrides: Partial<WorkflowNodeActions> = {}): string =>
  renderToStaticMarkup(
    createElement(
      CanvasWorkflowNodeActionsProvider,
      {
        value: {
          workflow: { ...workflowActions, ...overrides },
          audio: {
            views: new Map(),
            enabled: true,
            modelOptions: [
              {
                id: 'audio-ordered',
                label: 'Ordered audio',
                providerId: 'audio-provider',
                model: 'audio-ordered',
                parameterSchemaId: 'test_ordered_audio_v1',
                parameterControls: [],
                legacyDisplayBindings: [],
                maxInputChars: 3000,
                promptReferenceMode: 'ordered_audio_mentions',
                legacyOpenAiSpeech: false,
              },
              {
                id: 'audio-plain',
                label: 'Plain audio',
                providerId: 'audio-provider',
                model: 'audio-plain',
                parameterSchemaId: 'test_plain_audio_v1',
                parameterControls: [],
                legacyDisplayBindings: [],
                maxInputChars: 3000,
                promptReferenceMode: 'none',
                legacyOpenAiSpeech: false,
              },
            ],
            onUpdate: () => undefined,
            onCancel: () => undefined,
            onRetry: () => undefined,
          },
        },
      },
      createElement(
        ReactFlowProvider,
        null,
        createElement(CanvasNodeComposerLayer, {
          activeComposer: { nodeId, opener: {} as HTMLElement },
          api: {
            createTextLibraryItem: async () => ({
              duplicate: false,
              item: {
                byteCount: 4,
                characterCount: 4,
                contentHash: 'hash',
                createdAt: '2026-08-06T00:00:00.000Z',
                excerpt: 'Text',
                format: 'text/markdown' as const,
                id: 'text-library-1',
                title: 'Text',
                updatedAt: '2026-08-06T00:00:00.000Z',
              },
            }),
            exportTextDocument: async () => ({ cancelled: false }),
          },
          onError: () => undefined,
          onClose: () => undefined,
          onTextLibraryChanged: async () => undefined,
          onToast: () => undefined,
          stageRef: { current: null },
          workflow,
        }),
      ),
    ),
  )

describe('CanvasNodeComposerLayer', () => {
  it('renders one Composer for the active generator node without reviving static-node configuration DOM', () => {
    const markup = renderComposer(textNode.id)

    expect(markup).toContain('class="canvas-node-composer nodrag nopan nowheel"')
    expect(markup).toContain(`aria-label="${textNode.data.label} composer"`)
    expect(markup).toContain('aria-label="Prompt"')
    expect(markup).toContain('class="canvas-node-composer__prompt-region"')
    const attachmentTriggers = markup.match(/<button\b[^>]*aria-label="Add material"[^>]*>/gu) ?? []
    expect(attachmentTriggers).toHaveLength(1)
    expect(attachmentTriggers[0]).not.toContain('aria-haspopup')
    expect(attachmentTriggers[0]).not.toContain('aria-expanded')
    expect(attachmentTriggers[0]).not.toMatch(/\sdisabled(?:=|\s|>)/u)
    expect(markup).not.toContain('node-upload-menu')
    expect(markup).not.toContain('data-image-input-supported=')
    expect(markup).not.toContain('canvas-text-video-sampling')
    expect(markup).not.toContain('canvas-text-audio-processing')
    expect(markup).toContain('aria-label="Upload reference files"')
    expect(markup).toContain('aria-label="Run"')
    expect(markup).not.toContain('canvas-node-composer__node-tools')
    expect(markup).toContain('Text document actions')
    expect(markup).toContain('class="media-composer__submit"')
    expect(markup).toContain('data-text-document-action="library"')
    expect(markup).toContain('data-text-document-action="markdown"')
    expect(markup).toContain('aria-label="Export Markdown"')
    expect(markup).not.toContain('data-text-document-action="text"')
    expect(markup).not.toContain('aria-label="Export TXT"')
    expect(markup).not.toContain('workflow-node-configuration')
    expect(markup).not.toContain('workflow-node-footer')
    expect(markup).toContain('aria-label="Text settings"')
    expect(markup).toContain('Save to library')
    expect(markup).not.toContain('>TXT<')
    expect(markup).not.toContain('>Markdown<')
  })

  it('places one node-body toggle immediately before the document save actions in the footer', () => {
    const markup = renderComposer(textNode.id)
    const footer = markup.slice(markup.indexOf('class="media-composer__submit"'))
    const toggle = 'class="canvas-text-attachments__document-context"'

    expect(markup.match(/class="canvas-text-attachments__document-context"/gu)).toHaveLength(1)
    expect(footer).toContain(toggle)
    expect(footer).toContain('Use node text')
    expect(footer.indexOf(toggle)).toBeLessThan(footer.indexOf('canvas-node-composer__text-actions'))
    expect(footer.indexOf(toggle)).toBeLessThan(footer.indexOf('data-text-document-action="library"'))
    expect(markup.slice(0, markup.indexOf('class="media-composer__submit"'))).not.toContain(toggle)
    expect(markup).not.toContain('class="canvas-text-attachments__toolbar"')
  })

  it('does not duplicate active generated text below the prompt panel', () => {
    const markup = renderComposer(textNode.id, {
      textGenerationViews: new Map([[textNode.id, {
        runtimeV2Enabled: true,
        runs: [],
        artifacts: [],
        activeText: 'Generated text belongs only in the node window',
      }]]),
    })
    expect(markup).not.toContain('Generated text belongs only in the node window')
    expect(markup).not.toContain('canvas-node-composer__candidate')
    expect(markup).toContain('data-text-document-action="library"')
  })

  it('does not render a Composer when the active node is not a generation node', () => {
    const promptNode = workflow.nodes.find((node) => node.type === 'prompt')
    expect(promptNode).toBeDefined()
    if (!promptNode) return

    expect(renderComposer(promptNode.id)).toBe('')
  })

  it('provides explicit source recovery for an image editor without exposing material conversion', () => {
    const markup = renderComposer(imageEditorNode.id)
    expect(markup).toContain('Rebind source')
    expect(markup).not.toContain('data-node-control="asset-upload"')
  })

  it('keeps video inputs readonly and its run control in the shared Composer', () => {
    const markup = renderComposer(videoNode.id)
    const trigger = 'data-video-prompt-material-trigger="true"'
    const triggerIndex = markup.indexOf(trigger)

    expect(markup).not.toContain(trigger)
    expect(markup).toContain('class="canvas-node-composer__prompt-region"')
    expect(markup).toContain('video-prompt-mention-editor__surface')
    expect(markup).not.toContain('video-prompt-mention-editor__trigger')
    expect(triggerIndex).toBe(-1)
    expect(markup).toContain('data-action="run"')
    expect(markup).toContain('media-composer')
  })

  it('shows the audio mention surface only for an ordered-audio-mentions model', () => {
    const orderedMarkup = renderComposer(orderedAudioNode.id)
    const plainMarkup = renderComposer(plainAudioNode.id)
    const trigger = 'data-video-prompt-material-trigger="true"'

    expect(orderedMarkup).toContain('video-prompt-mention-editor__surface')
    expect(orderedMarkup).not.toContain(trigger)
    expect(orderedMarkup).not.toContain('<textarea')
    expect(plainMarkup).toContain('<textarea')
    expect(plainMarkup).not.toContain('video-prompt-mention-editor__surface')
    expect(plainMarkup).not.toContain(trigger)
  })
})
