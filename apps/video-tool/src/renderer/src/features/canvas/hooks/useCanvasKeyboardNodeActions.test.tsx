import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import {
  type NodeRunActionResult,
  type NodeRunActions,
  nodeRunActionSucceeded,
} from '../../../components/workflow/canvasInspectorTypes'
import type { CanvasNodeKeyboardIntent } from '../application/canvasKeyboardNodeActions'
import { useCanvasKeyboardNodeActions } from './useCanvasKeyboardNodeActions'

const deferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve
  })
  return { promise, resolve }
}

const imageNode = (): WorkflowNode =>
  ({
    id: 'image-1',
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: { label: 'Image', prompt: '', count: 1 },
  }) as WorkflowNode

const workflow = (node: WorkflowNode): WorkflowDocument =>
  ({
    version: 1,
    id: 'workflow-1',
    projectId: 'project-1',
    name: 'Keyboard workflow',
    revision: 0,
    nodes: [node],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: '2026-07-29T00:00:00.000Z',
    updatedAt: '2026-07-29T00:00:00.000Z',
  }) as WorkflowDocument

const run = (id: string, status: GenerationRun['status'], submissionSequence: number): GenerationRun =>
  ({
    id,
    commandId: `command-${id}`,
    commandFingerprint: `fingerprint-${id}`,
    workflowId: 'workflow-1',
    nodeId: 'image-1',
    mediaKind: 'image',
    status,
    revision: 0,
    submissionSequence,
    inputSnapshot: {},
    configurationSnapshot: {},
    submittedBy: 'user',
    expectedNodeRevision: 0,
    artifactIds: status === 'succeeded' ? [`artifact-${id}`] : [],
    acceptedAt: `2026-07-29T00:00:0${submissionSequence}.000Z`,
    updatedAt: `2026-07-29T00:00:0${submissionSequence}.000Z`,
  }) as GenerationRun

const artifact = (sourceRun: GenerationRun): GenerationArtifact =>
  ({
    id: `artifact-${sourceRun.id}`,
    runId: sourceRun.id,
    workflowId: 'workflow-1',
    nodeId: 'image-1',
    mediaKind: 'image',
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: { kind: 'controlled_local', url: `hoodmagic-media://image/${sourceRun.id}` },
    contentIdentity: `identity-${sourceRun.id}`,
    metadata: {},
    createdAt: sourceRun.acceptedAt,
  }) as GenerationArtifact

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve()
}

describe('useCanvasKeyboardNodeActions', () => {
  it('opens Inspector and coalesces repeated paid run shortcuts while the first action is pending', async () => {
    const selected = imageNode()
    const pending = deferred<NodeRunActionResult>()
    const runNode = vi.fn(() => pending.promise)
    const openInspectorForNode = vi.fn()
    let execute: ((intent: CanvasNodeKeyboardIntent) => boolean) | undefined
    const Harness = () => {
      execute = useCanvasKeyboardNodeActions({
        audioGenerationViews: new Map(),
        cancelAudioRun: vi.fn(),
        cancelImageRun: vi.fn(),
        cancelTextRun: vi.fn(),
        historyRef: {
          current: {
            past: [],
            pastOperations: [],
            present: workflow(selected),
            future: [],
            futureOperations: [],
          },
        },
        imageGenerationViews: new Map(),
        nodeRunActions: {
          run: runNode,
          cancel: vi.fn(async () => nodeRunActionSucceeded()),
          retry: vi.fn(async () => nodeRunActionSucceeded()),
          selectOutput: vi.fn(async () => nodeRunActionSucceeded()),
          createResultNode: vi.fn(async () => nodeRunActionSucceeded()),
          downloadArtifact: vi.fn(async () => nodeRunActionSucceeded()),
          revealArtifact: vi.fn(async () => nodeRunActionSucceeded()),
        } satisfies NodeRunActions,
        onActionError: vi.fn(),
        openInspectorForNode,
        pinAudioArtifact: vi.fn(),
        pinImageArtifact: vi.fn(),
        pinTextArtifact: vi.fn(),
        runsRef: { current: [] },
        selectedNodeIdRef: { current: selected.id },
        textGenerationViews: new Map(),
      })
      return createElement('output')
    }
    renderToStaticMarkup(createElement(Harness))

    expect(execute?.('open-inspector')).toBe(true)
    expect(openInspectorForNode).toHaveBeenCalledExactlyOnceWith(selected.id)
    expect(execute?.('run-or-cancel')).toBe(true)
    expect(execute?.('run-or-cancel')).toBe(true)
    expect(runNode).toHaveBeenCalledOnce()

    pending.resolve(nodeRunActionSucceeded())
    await settle()
    expect(execute?.('run-or-cancel')).toBe(true)
    expect(runNode).toHaveBeenCalledTimes(2)
  })

  it('pins the adjacent V2 artifact selected by the pure keyboard model', async () => {
    const selected = imageNode()
    const newer = run('newer', 'succeeded', 2)
    const older = run('older', 'succeeded', 1)
    const newerArtifact = artifact(newer)
    const olderArtifact = artifact(older)
    const pinImageArtifact = vi.fn()
    let execute: ((intent: CanvasNodeKeyboardIntent) => boolean) | undefined
    const Harness = () => {
      execute = useCanvasKeyboardNodeActions({
        audioGenerationViews: new Map(),
        cancelAudioRun: vi.fn(),
        cancelImageRun: vi.fn(),
        cancelTextRun: vi.fn(),
        historyRef: {
          current: {
            past: [],
            pastOperations: [],
            present: workflow(selected),
            future: [],
            futureOperations: [],
          },
        },
        imageGenerationViews: new Map([
          [
            selected.id,
            {
              runtimeV2Enabled: true,
              runs: [newer, older],
              artifacts: [newerArtifact, olderArtifact],
              selection: {
                id: 'selection-1',
                workflowId: 'workflow-1',
                nodeId: selected.id,
                policy: 'pinned',
                availability: 'available',
                revision: 1,
                hasNewerVersion: false,
                runId: newer.id,
                artifactId: newerArtifact.id,
                updatedAt: '2026-07-29T00:00:00.000Z',
              },
            },
          ],
        ]),
        nodeRunActions: {
          run: vi.fn(async () => nodeRunActionSucceeded()),
          cancel: vi.fn(async () => nodeRunActionSucceeded()),
          retry: vi.fn(async () => nodeRunActionSucceeded()),
          selectOutput: vi.fn(async () => nodeRunActionSucceeded()),
          createResultNode: vi.fn(async () => nodeRunActionSucceeded()),
          downloadArtifact: vi.fn(async () => nodeRunActionSucceeded()),
          revealArtifact: vi.fn(async () => nodeRunActionSucceeded()),
        },
        onActionError: vi.fn(),
        openInspectorForNode: vi.fn(),
        pinAudioArtifact: vi.fn(),
        pinImageArtifact,
        pinTextArtifact: vi.fn(),
        runsRef: { current: [] },
        selectedNodeIdRef: { current: selected.id },
        textGenerationViews: new Map(),
      })
      return createElement('output')
    }
    renderToStaticMarkup(createElement(Harness))

    expect(execute?.('select-next-result')).toBe(true)
    await settle()
    expect(pinImageArtifact).toHaveBeenCalledExactlyOnceWith(selected.id, older.id, olderArtifact.id)
  })
})
