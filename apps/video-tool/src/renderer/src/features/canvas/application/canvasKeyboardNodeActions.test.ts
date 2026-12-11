import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowNode, WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  type CanvasNodeKeyboardState,
  canvasNodeKeyboardIntentForKeydown,
  resolveCanvasNodeKeyboardAction,
} from './canvasKeyboardNodeActions'

const key = (
  value: string,
  modifiers: Partial<Readonly<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }>> = {},
) => ({
  key: value,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
})

const node = (type: WorkflowNode['type'], data: Record<string, unknown> = {}): WorkflowNode =>
  ({
    id: 'node-1',
    type,
    position: { x: 0, y: 0 },
    data,
  }) as WorkflowNode

const workflow = (selected: WorkflowNode): WorkflowDocument =>
  ({
    id: 'workflow-1',
    name: 'Keyboard workflow',
    revision: 0,
    nodes: [selected],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: '2026-07-29T00:00:00.000Z',
    updatedAt: '2026-07-29T00:00:00.000Z',
  }) as unknown as WorkflowDocument

const generationRun = (id: string, status: GenerationRun['status'], sequence: number): GenerationRun =>
  ({
    id,
    commandId: `command-${id}`,
    commandFingerprint: `fingerprint-${id}`,
    workflowId: 'workflow-1',
    nodeId: 'node-1',
    mediaKind: 'image',
    status,
    revision: 0,
    submissionSequence: sequence,
    inputSnapshot: {},
    configurationSnapshot: {},
    submittedBy: 'user',
    expectedNodeRevision: 0,
    artifactIds: status === 'succeeded' ? [`artifact-${id}`] : [],
    acceptedAt: `2026-07-29T00:00:0${sequence}.000Z`,
    updatedAt: `2026-07-29T00:00:0${sequence}.000Z`,
  }) as GenerationRun

const artifact = (runId: string, id: string, outputIndex = 0): GenerationArtifact =>
  ({
    id,
    runId,
    workflowId: 'workflow-1',
    nodeId: 'node-1',
    mediaKind: 'image',
    role: 'primary',
    outputIndex,
    isPrimary: outputIndex === 0,
    availability: 'available',
    locator: { kind: 'controlled_local', url: `hoodmagic-media://image/${id}` },
    contentIdentity: `identity-${id}`,
    metadata: {},
    createdAt: '2026-07-29T00:00:00.000Z',
  }) as GenerationArtifact

const legacyVideoRun = (
  id: string,
  availability: 'available' | 'missing' | 'remote_expired' = 'available',
): WorkflowNodeRun =>
  ({
    id,
    commandId: `command-${id}`,
    workflowId: 'workflow-1',
    nodeId: 'node-1',
    mediaKind: 'video',
    status: 'succeeded',
    revision: 1,
    inputFingerprint: `fingerprint-${id}`,
    inputSnapshot: {},
    createdAt: '2026-07-29T00:00:00.000Z',
    updatedAt: '2026-07-29T00:00:00.000Z',
    output: {
      availability,
      videoUrl: availability === 'available' ? `https://video.example/${id}.mp4` : undefined,
      createdAt: '2026-07-29T00:00:00.000Z',
    },
  }) as unknown as WorkflowNodeRun

const state = (selected: WorkflowNode, overrides: Partial<CanvasNodeKeyboardState> = {}): CanvasNodeKeyboardState => ({
  selectedNodeId: selected.id,
  workflow: workflow(selected),
  runs: [],
  textGenerationViews: new Map(),
  imageGenerationViews: new Map(),
  audioGenerationViews: new Map(),
  ...overrides,
})

describe('canvas keyboard node actions', () => {
  it('maps explicit non-editing shortcuts without colliding with the existing modifier commands', () => {
    expect(canvasNodeKeyboardIntentForKeydown(key('i'))).toBe('open-inspector')
    expect(canvasNodeKeyboardIntentForKeydown(key('Enter', { ctrlKey: true }))).toBe('run-or-cancel')
    expect(canvasNodeKeyboardIntentForKeydown(key('Enter', { metaKey: true }))).toBe('run-or-cancel')
    expect(canvasNodeKeyboardIntentForKeydown(key('ArrowLeft', { altKey: true }))).toBe('select-previous-result')
    expect(canvasNodeKeyboardIntentForKeydown(key('ArrowRight', { altKey: true }))).toBe('select-next-result')
    expect(canvasNodeKeyboardIntentForKeydown(key('i', { ctrlKey: true }))).toBeUndefined()
    expect(canvasNodeKeyboardIntentForKeydown(key('Enter', { ctrlKey: true, shiftKey: true }))).toBeUndefined()
  })

  it('opens the selected node Inspector and toggles run into cancellation for active work', () => {
    const selected = node('video_generation')
    const active = {
      id: 'legacy-active',
      nodeId: selected.id,
      status: 'running',
    } as WorkflowNodeRun

    expect(resolveCanvasNodeKeyboardAction('open-inspector', state(selected))).toEqual({
      type: 'open-inspector',
      nodeId: selected.id,
    })
    expect(resolveCanvasNodeKeyboardAction('run-or-cancel', state(selected))).toEqual({
      type: 'run-node',
      nodeId: selected.id,
    })
    expect(resolveCanvasNodeKeyboardAction('run-or-cancel', state(selected, { runs: [active] }))).toEqual({
      type: 'cancel-legacy-run',
      nodeId: selected.id,
      runId: active.id,
    })
  })

  it('prefers the active V2 run and cycles only available succeeded artifacts in displayed order', () => {
    const selected = node('image_generation')
    const firstRun = generationRun('run-new', 'succeeded', 2)
    const secondRun = generationRun('run-old', 'succeeded', 1)
    const active = generationRun('run-active', 'running', 3)
    const firstArtifact = artifact(firstRun.id, 'artifact-new')
    const secondArtifact = artifact(secondRun.id, 'artifact-old')
    const view = {
      runtimeV2Enabled: true,
      runs: [active, firstRun, secondRun],
      artifacts: [firstArtifact, secondArtifact],
      selection: {
        id: 'selection-1',
        workflowId: 'workflow-1',
        nodeId: selected.id,
        policy: 'pinned' as const,
        availability: 'available' as const,
        revision: 3,
        hasNewerVersion: false,
        runId: firstRun.id,
        artifactId: firstArtifact.id,
        updatedAt: '2026-07-29T00:00:00.000Z',
      },
    }
    const current = state(selected, { imageGenerationViews: new Map([[selected.id, view]]) })

    expect(resolveCanvasNodeKeyboardAction('run-or-cancel', current)).toEqual({
      type: 'cancel-generation-run',
      mediaKind: 'image',
      nodeId: selected.id,
      runId: active.id,
    })
    expect(resolveCanvasNodeKeyboardAction('select-next-result', current)).toEqual({
      type: 'pin-generation-artifact',
      mediaKind: 'image',
      nodeId: selected.id,
      runId: secondRun.id,
      artifactId: secondArtifact.id,
    })
    expect(resolveCanvasNodeKeyboardAction('select-previous-result', current)).toEqual({
      type: 'pin-generation-artifact',
      mediaKind: 'image',
      nodeId: selected.id,
      runId: secondRun.id,
      artifactId: secondArtifact.id,
    })
  })

  it('cycles legacy video versions without selecting missing or expired outputs', () => {
    const selected = node('video_generation', { selectedRunId: 'run-new' })
    const newest = legacyVideoRun('run-new')
    const missing = legacyVideoRun('run-missing', 'missing')
    const expired = legacyVideoRun('run-expired', 'remote_expired')
    const older = legacyVideoRun('run-old')
    const current = state(selected, { runs: [newest, missing, expired, older] })

    expect(resolveCanvasNodeKeyboardAction('select-next-result', current)).toEqual({
      type: 'select-legacy-output',
      nodeId: selected.id,
      runId: older.id,
    })
    expect(resolveCanvasNodeKeyboardAction('select-previous-result', current)).toEqual({
      type: 'select-legacy-output',
      nodeId: selected.id,
      runId: older.id,
    })

    const unresolved = node('video_generation', { selectedRunId: 'run-deleted' })
    expect(resolveCanvasNodeKeyboardAction('select-next-result', state(unresolved, { runs: current.runs }))).toEqual({
      type: 'select-legacy-output',
      nodeId: unresolved.id,
      runId: newest.id,
    })
    expect(
      resolveCanvasNodeKeyboardAction('select-previous-result', state(unresolved, { runs: current.runs })),
    ).toEqual({
      type: 'select-legacy-output',
      nodeId: unresolved.id,
      runId: older.id,
    })
  })

  it('does not invent node actions for an absent selection, a non-generator, or a single selected result', () => {
    const prompt = node('prompt')
    expect(resolveCanvasNodeKeyboardAction('run-or-cancel', state(prompt))).toBeUndefined()
    const { selectedNodeId: _selectedNodeId, ...unselected } = state(prompt)
    expect(resolveCanvasNodeKeyboardAction('open-inspector', unselected)).toBeUndefined()

    const selected = node('image_generation')
    const run = generationRun('run-only', 'succeeded', 1)
    const onlyArtifact = artifact(run.id, 'artifact-only')
    const current = state(selected, {
      imageGenerationViews: new Map([
        [
          selected.id,
          {
            runtimeV2Enabled: true,
            runs: [run],
            artifacts: [onlyArtifact],
            selection: {
              id: 'selection-1',
              workflowId: 'workflow-1',
              nodeId: selected.id,
              policy: 'pinned',
              availability: 'available',
              revision: 1,
              hasNewerVersion: false,
              runId: run.id,
              artifactId: onlyArtifact.id,
              updatedAt: '2026-07-29T00:00:00.000Z',
            },
          },
        ],
      ]),
    })
    expect(resolveCanvasNodeKeyboardAction('select-next-result', current)).toBeUndefined()
  })
})
