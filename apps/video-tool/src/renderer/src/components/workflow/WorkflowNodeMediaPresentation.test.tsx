import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { GenerationVersionControl } from './WorkflowNodeMediaPresentation'
import { WorkflowNodeActionsProvider } from './workflowNodeActions'

describe('standard generation node selectable version count', () => {
  it.each(['image', 'video', 'audio'] as const)(
    'counts transferred %s V1 and real V2 but not uploads or failed attempts',
    (mediaKind) => {
      const runs = [
        { id: 'transfer', purpose: 'result_transfer', status: 'succeeded', submissionSequence: 0 },
        { id: 'upload', purpose: 'asset_adoption', status: 'succeeded', submissionSequence: 1 },
        { id: 'failed', purpose: 'generation', status: 'failed', submissionSequence: 2 },
        { id: 'V2', purpose: 'generation', status: 'succeeded', submissionSequence: 3 },
      ] as GenerationRun[]
      const artifacts = runs.map((run) => ({
        id: run.id,
        runId: run.id,
        mediaKind,
        availability: 'available',
        outputIndex: 0,
        origin:
          run.purpose === 'result_transfer'
            ? 'transferred_generation'
            : run.purpose === 'asset_adoption'
              ? 'uploaded_asset'
              : 'provider_generation',
      })) as GenerationArtifact[]
      const value = {
        language: 'zh' as const,
        workflow: createPrimaryWorkflow('target-canvas'),
        mutationsDisabled: false,
        runsByNodeId: new Map(),
        runningNodeIds: new Set<string>(),
        modifiedNodeIds: new Set<string>(),
        getMentionCandidates: () => [],
        hasMentionConsumers: () => false,
        onPromptChange: vi.fn(),
        onPromptMentionSelect: () => false,
        onOpenGenerationVersions: vi.fn(),
        onRunNode: vi.fn(),
        getRunDisabledReason: () => undefined,
      }
      const render = (selectedRuns: GenerationRun[]) =>
        renderToStaticMarkup(
          <WorkflowNodeActionsProvider value={value}>
            <GenerationVersionControl
              artifacts={artifacts}
              runs={selectedRuns}
              mediaKind={mediaKind}
              nodeId="target-node"
            />
          </WorkflowNodeActionsProvider>,
        )
      expect(render(runs.slice(0, 1))).toContain('版本管理，1个可选版本')
      expect(render(runs)).toContain('版本管理，2个可选版本')
      expect(render(runs)).not.toContain('chat-output')
    },
  )
})
