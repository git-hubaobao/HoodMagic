import type { WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import {
  TextGenerationAttachmentControls,
  TextGenerationDocumentContextControl,
} from './TextGenerationAttachmentControls'
import {
  WorkflowNodeActionsProvider,
  type WorkflowNodeActions as RendererWorkflowNodeActions,
} from './workflowNodeActions'

const workflow = createPrimaryWorkflow('text-attachment-controls')
const node: WorkflowTextGenerationNode = {
  id: 'text-node',
  type: 'text_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Text',
    prompt: 'Write a summary.',
    providerId: 'provider-1',
    model: 'model-1',
    temperature: 0.4,
    maxTokens: 256,
    attachments: [
      {
        kind: 'markdown',
        inputId: 'a'.repeat(64),
        contentHash: 'a'.repeat(64),
        contentIdentity: `sha256:${'a'.repeat(64)}`,
        name: 'brief.md',
        sizeBytes: 32,
        characterCount: 32,
      },
    ],
  },
}

const actions = (supportsImageInput: boolean): RendererWorkflowNodeActions => ({
  language: 'en',
  workflow,
  mutationsDisabled: false,
  runsByNodeId: new Map(),
  runningNodeIds: new Set(),
  modifiedNodeIds: new Set(),
  textModelOptions: [
    { id: 'model-1', label: 'Writing model', providerId: 'provider-1', model: 'model-1', supportsImageInput },
  ],
  getMentionCandidates: () => [],
  hasMentionConsumers: () => false,
  onPromptChange: () => undefined,
  onPromptMentionSelect: () => false,
  onRunNode: () => undefined,
  getRunDisabledReason: () => undefined,
  onUpdateText: vi.fn(),
})

const renderControls = (supportsImageInput: boolean): string =>
  renderToStaticMarkup(
    <WorkflowNodeActionsProvider value={actions(supportsImageInput)}>
      <TextGenerationAttachmentControls disabled={false} node={node} />
    </WorkflowNodeActionsProvider>,
  )

describe('TextGenerationAttachmentControls', () => {
  it('uses direct Canvas selection without upload/library menus and keeps persisted Markdown context removable', () => {
    const markup = renderControls(true)
    expect(markup).toContain('aria-label="Add attachment"')
    expect(markup).not.toContain('aria-haspopup="dialog"')
    expect(markup).not.toContain('type="file"')
    expect(markup).toContain('brief.md (32 bytes, 32 characters)')
    expect(markup).toContain('aria-label="Remove attachment: brief.md (32 bytes, 32 characters)"')
  })

  it('keeps header upload a body-source menu without any prompt attachment import targets', () => {
    const markup = renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={actions(true)}>
        <TextGenerationAttachmentControls disabled={false} node={node} uploadOnly />
      </WorkflowNodeActionsProvider>,
    )
    expect(markup).toContain('aria-label="Upload"')
    expect(markup).not.toContain('canvas-text-attachments')
    expect(markup).not.toContain('type="file"')
    expect(markup).toContain('aria-haspopup="dialog"')
  })

  it('does not expose image import as an executable option without an explicit model capability', () => {
    const markup = renderControls(false)
    expect(markup).toContain('data-image-input-supported="false"')
  })

  it('keeps the ordinary text controls with media references and leaves validation feedback to the host', () => {
    const mediaNode: WorkflowTextGenerationNode = { ...node, data: { ...node.data, attachments: [{
      kind: 'audio',
      inputId: 'b'.repeat(64),
      contentHash: 'b'.repeat(64),
      contentIdentity: `sha256:${'b'.repeat(64)}`,
      name: 'voice.wav',
      mimeType: 'audio/wav',
      sizeBytes: 64,
      processing: { mode: 'transcription-required' },
    }, {
      kind: 'video',
      inputId: 'c'.repeat(64),
      contentHash: 'c'.repeat(64),
      contentIdentity: `sha256:${'c'.repeat(64)}`,
      name: 'clip.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 128,
      durationSeconds: 5,
      processing: { mode: 'frame-analysis', startSeconds: 0, endSeconds: 5, maxFrames: 3 },
    }] } }
    const markup = renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={actions(true)}>
        <TextGenerationAttachmentControls
          allowImport={false}
          disabled={false}
          showAttachments={false}
          showDocumentContext={false}
          node={mediaNode}
        />
      </WorkflowNodeActionsProvider>,
    )
    expect(markup).not.toContain('canvas-text-video-sampling')
    expect(markup).not.toContain('canvas-text-audio-processing')
    expect(markup).not.toContain('Video processing')
    expect(markup).not.toContain('Audio processing')
    expect(markup).not.toContain('canvas-text-attachments__error')
    expect(markup).not.toContain('View provider settings')
    expect(markup).not.toContain('canvas-text-attachments__document-context')
    expect(markup).not.toContain('canvas-text-attachments__toolbar')
    expect(markup).toBe(renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={actions(true)}>
        <TextGenerationAttachmentControls allowImport={false} disabled={false} showAttachments={false}
          showDocumentContext={false} node={node} />
      </WorkflowNodeActionsProvider>,
    ))
    const chips = renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={actions(true)}>
        <TextGenerationAttachmentControls disabled={false} node={mediaNode} />
      </WorkflowNodeActionsProvider>,
    )
    expect(chips).toContain('voice.wav')
    expect(chips).toContain('clip.mp4')
    expect(chips).toContain('Remove attachment: voice.wav')
    expect(chips).toContain('Remove attachment: clip.mp4')
    expect(chips).not.toContain('canvas-text-video-sampling')
    expect(chips).not.toContain('canvas-text-audio-processing')
  })

  it.each([
    { documentText: 'Node body', checked: true, locked: false, disabled: false },
    { documentText: 'Node body', checked: false, locked: true, disabled: true },
    { documentText: '   ', checked: true, locked: false, disabled: true },
  ])('preserves node-body toggle state and availability: %j', ({ documentText, checked, locked, disabled }) => {
    const markup = renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={actions(true)}>
        <TextGenerationDocumentContextControl
          disabled={locked}
          node={{ ...node, data: { ...node.data, documentText, includeDocumentContext: checked } }}
        />
      </WorkflowNodeActionsProvider>,
    )
    expect(markup).toContain('Use node text')
    expect(markup.includes('checked=""')).toBe(checked)
    expect(markup.includes('disabled=""')).toBe(disabled)
    expect(markup).not.toContain('canvas-text-attachments__toolbar')
  })
})
