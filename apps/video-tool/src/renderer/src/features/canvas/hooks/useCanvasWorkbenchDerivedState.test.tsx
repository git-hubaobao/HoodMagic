import type { GenerationRun } from '@hoodmagic/generation-core'
import {
  createPrimaryWorkflow,
  type WorkflowAudioGenerationNode,
  type WorkflowTextGenerationNode,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TextGenerationNodeViewDto } from '../../../../../shared/video'
import { useCanvasWorkbenchDerivedState } from './useCanvasWorkbenchDerivedState'

const createdAt = '2026-07-29T00:00:00.000Z'

const run = (status: WorkflowVideoNodeRun['status']): WorkflowVideoNodeRun => ({
  id: `run-${status}`,
  commandId: `command-${status}`,
  workflowId: 'workflow-derived-primary',
  nodeId: 'video-1',
  status,
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: '',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'provider-v1',
    model: 'video-model',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: `fingerprint-${status}`,
  request: {
    provider: 'hoodmagic',
    model: 'video-model',
    prompt: '',
    mode: 'text_only',
    content: [{ type: 'text', text: '' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  createdAt,
  updatedAt: createdAt,
})

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (result === undefined) throw new Error('Hook harness did not render.')
  return result
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useCanvasWorkbenchDerivedState', () => {
  it('skips upstream input lookups for text and audio drafts without a selected run', () => {
    const base = createPrimaryWorkflow('derived-drafts', createdAt)
    const drafts = Array.from(
      { length: 100 },
      (_, i): WorkflowTextGenerationNode => ({
        id: `text-${i}`,
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: { label: 'Text', prompt: '', providerId: '', model: '', maxTokens: 4096, temperature: 0.7 },
      }),
    )
    const audio: WorkflowAudioGenerationNode = {
      id: 'audio-1',
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: { label: 'Audio', prompt: '', providerId: '', model: '', voice: 'nova', responseFormat: 'mp3' },
    }
    const edges = base.edges.map((edge) => ({ ...edge, targetNodeId: 'text-1' }))
    let reads = 0
    const render = (view: TextGenerationNodeViewDto) =>
      mountHook(() =>
        useCanvasWorkbenchDerivedState({
          activeGenerationCount: { one: '{count}', other: '{count}' },
          audioGenerationViews: new Map(),
          confirmGenerationNodeDeletion: '',
          imageGenerationViews: new Map(),
          language: 'en',
          runs: [],
          selectedNodeId: undefined,
          textGenerationViews: new Map([['text-1', view]]),
          videoGenerationViews: new Map(),
          workflow: {
            ...base,
            nodes: [...base.nodes, ...drafts, audio],
            get edges() {
              reads++
              return edges
            },
          },
        }),
      )
    const draft = { runtimeV2Enabled: true, runs: [], artifacts: [] }
    expect(render(draft).modifiedNodeIds.size).toBe(0)
    expect(reads).toBe(0)

    const selected: GenerationRun = {
      id: 'selected-run',
      commandId: 'text-command',
      commandFingerprint: 'text-fingerprint',
      workflowId: base.id,
      mediaKind: 'text',
      revision: 1,
      submissionSequence: 1,
      submittedBy: 'user',
      expectedNodeRevision: 0,
      artifactIds: ['artifact'],
      acceptedAt: createdAt,
      updatedAt: createdAt,
      nodeId: 'text-1',
      status: 'succeeded',
      inputSnapshot: { prompt: '' },
      configurationSnapshot: { providerId: '', model: '', maxTokens: 4096, temperature: 0.7 },
    }
    const view: TextGenerationNodeViewDto = {
      ...draft,
      runs: [selected],
      selection: {
        id: 'selected',
        workflowId: base.id,
        nodeId: selected.nodeId,
        policy: 'pinned',
        availability: 'available',
        runId: selected.id,
        artifactId: 'artifact',
        revision: 1,
        hasNewerVersion: false,
        updatedAt: createdAt,
      },
    }
    expect(render(view).modifiedNodeIds.size).toBe(0)
    const prompt = base.nodes.find((node) => node.type === 'prompt')
    if (!prompt) throw new Error('Missing prompt fixture')
    prompt.data.text = 'Changed upstream text'
    expect(render(view).modifiedNodeIds).toEqual(new Set(['text-1']))
  })

  it('does not count old unknown text histories as live work', () => {
    const workflow = createPrimaryWorkflow('derived-text', createdAt)
    const unknown = { id: 'old-text-unknown', nodeId: 'text-1', status: 'submission_unknown' } as GenerationRun
    const state = mountHook(() =>
      useCanvasWorkbenchDerivedState({
        activeGenerationCount: { one: '{count} active', other: '{count} active' },
        audioGenerationViews: new Map(),
        confirmGenerationNodeDeletion: '',
        imageGenerationViews: new Map(),
        language: 'en',
        runs: [],
        selectedNodeId: undefined,
        textGenerationViews: new Map([['text-1', { runtimeV2Enabled: true, runs: [unknown], artifacts: [] }]]),
        videoGenerationViews: new Map(),
        workflow,
      }),
    )
    expect(state.activeRunsLabel).toBe('')
    expect(state.historicalRunNodeIds.has('text-1')).toBe(true)
  })
  it('indexes runs and projects selected and active runtime state', () => {
    const workflow = createPrimaryWorkflow('derived', createdAt)
    const activeRun = run('running')
    const state = mountHook(() =>
      useCanvasWorkbenchDerivedState({
        activeGenerationCount: {
          one: '{count} active generation',
          other: '{count} active generations',
        },
        audioGenerationViews: new Map(),
        confirmGenerationNodeDeletion: '',
        imageGenerationViews: new Map(),
        language: 'en',
        runs: [activeRun],
        selectedNodeId: 'video-1',
        textGenerationViews: new Map(),
        videoGenerationViews: new Map(),
        workflow,
      }),
    )

    expect(state.selectedNode?.id).toBe('video-1')
    expect(state.selectedRuns).toEqual([activeRun])
    expect(state.runsByNodeId.get('video-1')).toEqual([activeRun])
    expect(state.historicalRunNodeIds).toEqual(new Set(['video-1']))
    expect(state.activeRunsLabel).toBe('1 active generation')
  })

  it('formats paid-run deletion impact and returns the user decision', () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal('window', { confirm })
    const workflow = createPrimaryWorkflow('derived', createdAt)
    const state = mountHook(() =>
      useCanvasWorkbenchDerivedState({
        activeGenerationCount: { one: '{count}', other: '{count}' },
        audioGenerationViews: new Map(),
        confirmGenerationNodeDeletion: 'nodes={nodeCount}; runs={runCount}; active={activeCount}',
        imageGenerationViews: new Map(),
        language: 'en',
        runs: [run('running')],
        selectedNodeId: undefined,
        textGenerationViews: new Map(),
        videoGenerationViews: new Map(),
        workflow,
      }),
    )

    expect(state.confirmNodeRemoval(new Set(['video-1']))).toBe(false)
    expect(confirm).toHaveBeenCalledExactlyOnceWith('nodes=1; runs=1; active=1')
  })

  it('adds audio nodes whose current editable input differs from the selected Run snapshot', () => {
    const base = createPrimaryWorkflow('derived-audio', createdAt)
    const audioNode: WorkflowAudioGenerationNode = {
      id: 'audio-1',
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Narration',
        prompt: 'Current narration',
        providerId: 'speech-provider',
        model: 'tts-1',
        voice: 'nova',
        responseFormat: 'mp3',
      },
    }
    const audioRun: GenerationRun = {
      id: 'audio-run-1',
      commandId: 'audio-command-1',
      commandFingerprint: 'audio-fingerprint-1',
      workflowId: base.id,
      nodeId: audioNode.id,
      mediaKind: 'audio',
      status: 'succeeded',
      revision: 1,
      submissionSequence: 1,
      inputSnapshot: { text: 'Previous narration' },
      configurationSnapshot: {
        providerId: audioNode.data.providerId,
        model: audioNode.data.model,
        ...(audioNode.data.voice === undefined ? {} : { voice: audioNode.data.voice }),
        ...(audioNode.data.responseFormat === undefined ? {} : { format: audioNode.data.responseFormat }),
      },
      submittedBy: 'user',
      expectedNodeRevision: 0,
      artifactIds: ['audio-artifact-1'],
      acceptedAt: createdAt,
      updatedAt: createdAt,
      completedAt: createdAt,
    }
    const state = mountHook(() =>
      useCanvasWorkbenchDerivedState({
        activeGenerationCount: { one: '{count}', other: '{count}' },
        audioGenerationViews: new Map([
          [
            audioNode.id,
            {
              runtimeV2Enabled: true,
              runs: [audioRun],
              artifacts: [],
              selection: {
                id: 'audio-selection-1',
                workflowId: base.id,
                nodeId: audioNode.id,
                policy: 'pinned',
                availability: 'available',
                revision: 1,
                hasNewerVersion: false,
                runId: audioRun.id,
                artifactId: 'audio-artifact-1',
                submissionSequence: 1,
                acceptedAt: createdAt,
                updatedAt: createdAt,
              },
            },
          ],
        ]),
        confirmGenerationNodeDeletion: '',
        imageGenerationViews: new Map(),
        language: 'en',
        runs: [],
        selectedNodeId: audioNode.id,
        textGenerationViews: new Map(),
        videoGenerationViews: new Map(),
        workflow: { ...base, nodes: [...base.nodes, audioNode] },
      }),
    )

    expect(state.modifiedNodeIds).toContain(audioNode.id)
  })
})
