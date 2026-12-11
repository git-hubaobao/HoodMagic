import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import type { TextGenerationNodeViewDto } from '../../../shared/video'
import { isTextGenerationViewStale, requireTextSelectionRevision } from './textGenerationState'

const node: WorkflowTextGenerationNode = {
  id: 'text-1',
  type: 'text_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Text',
    prompt: 'Current prompt',
    providerId: 'provider-1',
    model: 'model-1',
    temperature: 0.4,
    maxTokens: 100,
  },
}

const run = {
  id: 'run-1',
  inputSnapshot: { prompt: 'Current prompt' },
  configurationSnapshot: {
    providerId: 'provider-1',
    model: 'model-1',
    temperature: 0.4,
    maxTokens: 100,
  },
} as unknown as GenerationRun

const view: TextGenerationNodeViewDto = {
  runtimeV2Enabled: true,
  runs: [run],
  artifacts: [],
  selection: {
    id: 'selection-1',
    workflowId: 'workflow-1',
    nodeId: node.id,
    policy: 'auto_latest_success',
    availability: 'available',
    runId: run.id,
    artifactId: 'artifact-1',
    revision: 1,
    hasNewerVersion: false,
    updatedAt: '2026-07-28T00:00:00.000Z',
  },
}
const selection = view.selection
if (!selection) throw new Error('Expected the fixture to include a generation selection.')

describe('isTextGenerationViewStale', () => {
  it('keeps the selected snapshot current while prompt and effective inputs match', () => {
    expect(isTextGenerationViewStale(node, 'Current prompt', view)).toBe(false)
  })

  it('marks prompt and configuration drift without clearing the selected output', () => {
    expect(isTextGenerationViewStale(node, 'Changed upstream prompt', view)).toBe(true)
    expect(isTextGenerationViewStale({ ...node, data: { ...node.data, maxTokens: 101 } }, 'Current prompt', view)).toBe(
      true,
    )
    expect(view.selection?.artifactId).toBe('artifact-1')
  })

  it('does not label a legacy projection with no selected V2 snapshot as stale', () => {
    expect(
      isTextGenerationViewStale(node, 'Changed prompt', {
        runtimeV2Enabled: true,
        runs: [],
        artifacts: [],
        activeText: 'Legacy output',
        legacyProjection: true,
      }),
    ).toBe(false)
  })
})

describe('requireTextSelectionRevision', () => {
  it('returns the current durable selection revision for mutation CAS', () => {
    expect(requireTextSelectionRevision(view)).toBe(1)
  })

  it.each([
    undefined,
    { runtimeV2Enabled: true, runs: [], artifacts: [] },
    {
      ...view,
      selection: { ...selection, revision: -1 },
    },
  ])('fails closed when the current selection revision is unavailable or invalid', (candidate) => {
    expect(() => requireTextSelectionRevision(candidate as TextGenerationNodeViewDto | undefined)).toThrow(
      'Text generation selection is unavailable.',
    )
  })
})
