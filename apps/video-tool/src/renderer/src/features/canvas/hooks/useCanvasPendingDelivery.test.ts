import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { CanvasOperation, WorkflowDocument } from '@hoodmagic/video-core'
import { beforeEach, expect, it, vi } from 'vitest'
import { WorkflowRepository } from '../../../../../main/workflows/workflowRepository'
import { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import {
  acknowledgeCanvasHistory,
  commitHistory,
  createHistory,
  redoHistory,
  undoHistory,
} from '../../../workflow/history'
import { CanvasCommandClient } from '../application/CanvasCommandClient'
import { useCanvasPendingDelivery } from './useCanvasPendingDelivery'

const hooks = vi.hoisted(() => ({ effects: [] as (() => void)[], refs: [] as { current: unknown }[], index: 0 }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void) => hooks.effects.push(effect),
  useRef: (value: unknown) => {
    const index = hooks.index++
    hooks.refs[index] ??= { current: value }
    return hooks.refs[index]
  },
}))
beforeEach(() => {
  hooks.effects = []
  hooks.refs = []
  hooks.index = 0
})

const artifact = {
  id: 'local-image',
  taskId: 'chat-task',
  outputId: 'output-2',
  fileUrl: 'hoodmagic-image://artifact/local-image',
  mimeType: 'image/png',
  width: 768,
  height: 1024,
  createdAt: '2026-09-11T00:00:00.000Z',
  outputIndex: 1,
  sizeBytes: 1200,
  source: 'provider_base64',
  promotions: [],
} satisfies ImageArtifactPublicDto

const harness = async () => {
  const root = fileURLToPath(new URL('../../../../../../../../tmp/', import.meta.url))
  await mkdir(root, { recursive: true })
  const dataDirectory = await mkdtemp(join(root, 'canvas-delivery-'))
  const repository = new WorkflowRepository({ dataDirectory })
  const workflow = await repository.getPrimaryWorkflow('delivery-canvas')
  const historyRef = { current: createHistory(workflow) }
  const api = {
    applyCanvasCommand: vi.fn(async (command: Parameters<WorkflowRepository['applyCanvasCommand']>[0]) => ({
      ok: true as const,
      result: await repository.applyCanvasCommand(command),
    })),
  }
  const canvasCommandClient = new CanvasCommandClient(api, workflow)
  const autosave = new WorkflowAutosaveQueue(workflow, canvasCommandClient.saveAcknowledgement, {
    onAcknowledged: (ack) => {
      historyRef.current = acknowledgeCanvasHistory(historyRef.current, ack.workflow, ack.nodeIdentityAssignments)
    },
  })
  const options = {
    acknowledgeDelivery: vi.fn(),
    autosave,
    canvasCommandClient,
    clearSaveTimer: vi.fn(),
    commitDocument: (next: WorkflowDocument, operations: readonly CanvasOperation[]) => {
      const current = historyRef.current.present
      historyRef.current = commitHistory(historyRef.current, next, operations)
      canvasCommandClient.stage(current, next, operations)
      autosave.enqueue(next)
      return true
    },
    historyRef,
    imageArtifacts: [artifact],
    itemId: 'canvas-item',
    languageRef: { current: 'en' as const },
    onError: vi.fn(),
    pendingDelivery: {
      deliveryId: 'delivery-1',
      targetCanvasItemId: 'canvas-item',
      command: {
        type: 'insert_image_artifact' as const,
        source: { kind: 'image_artifact' as const, artifactId: artifact.id },
        position: { x: 500, y: 400 },
      },
    },
    reconcileNodeController: vi.fn(),
    reconcileSelection: vi.fn(),
    replaceHistory: (history: typeof historyRef.current) => {
      historyRef.current = history
    },
    replaceNodeController: vi.fn(),
    selectCanvasNodes: vi.fn(),
    selectedNodeIdRef: { current: undefined },
    focusInsertedNode: vi.fn(async () => undefined),
  }
  const render = () => {
    hooks.index = 0
    hooks.effects = []
    useCanvasPendingDelivery(options)
    for (const effect of hooks.effects) effect()
  }
  return { options, render, api, repository, dataDirectory }
}

it('persists the formal delivery operation, focuses its Main identity and keeps reversible history', async () => {
  const { options, render, api, dataDirectory } = await harness()
  render()
  render()
  await vi.waitFor(() =>
    expect(options.acknowledgeDelivery).toHaveBeenCalledWith({ deliveryId: 'delivery-1', status: 'applied' }),
  )
  expect(api.applyCanvasCommand).toHaveBeenCalledTimes(1)
  const saved = options.autosave.getAcknowledgedWorkflow()
  const node = saved.nodes.find((candidate) => candidate.type === 'image_result')!
  expect(node).toMatchObject({
    data: { source: { artifactId: artifact.id }, snapshot: { outputId: 'output-2', width: 768, height: 1024 } },
  })
  expect(options.selectCanvasNodes).toHaveBeenLastCalledWith([node.id], node.id)
  expect(options.focusInsertedNode).toHaveBeenCalledWith(node)
  expect((await new WorkflowRepository({ dataDirectory }).getPrimaryWorkflow('delivery-canvas')).nodes).toEqual(
    saved.nodes,
  )
  const undone = undoHistory(options.historyRef.current)
  expect(undone.present.nodes.some((candidate) => candidate.id === node.id)).toBe(false)
  expect(redoHistory(undone).present.nodes).toEqual(saved.nodes)
})

it('does not destroy edits made while an insertion save fails', async () => {
  const { options, render, api } = await harness()
  let rejectSave: (error: Error) => void = () => undefined
  api.applyCanvasCommand.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectSave = reject
      }),
  )
  render()
  await vi.waitFor(() => expect(api.applyCanvasCommand).toHaveBeenCalledTimes(1))
  const current = options.historyRef.current.present
  const moved = {
    ...current,
    nodes: current.nodes.map((node, index) => (index === 0 ? { ...node, position: { x: 999, y: 888 } } : node)),
  }
  options.historyRef.current = commitHistory(options.historyRef.current, moved)
  rejectSave(new Error('isolated save failure'))
  await vi.waitFor(() => expect(options.acknowledgeDelivery).toHaveBeenCalled())
  expect(options.historyRef.current.present.nodes[0]?.position).toEqual({ x: 999, y: 888 })
})

it('retries a lost Main reply using the same delivery journal without inserting twice', async () => {
  const { options, render, api, repository } = await harness()
  api.applyCanvasCommand.mockImplementationOnce(async (command) => {
    await repository.applyCanvasCommand(command)
    throw new Error('isolated lost IPC reply')
  })
  render()
  await vi.waitFor(() =>
    expect(options.acknowledgeDelivery).toHaveBeenCalledWith({
      deliveryId: 'delivery-1',
      status: 'rejected',
      code: 'save_failed',
    }),
  )
  options.acknowledgeDelivery.mockClear()
  render()
  await vi.waitFor(() =>
    expect(options.acknowledgeDelivery).toHaveBeenCalledWith({ deliveryId: 'delivery-1', status: 'applied' }),
  )
  const document = await repository.getPrimaryWorkflow('delivery-canvas')
  expect(document.nodes.filter((node) => node.type === 'image_result')).toHaveLength(1)
  expect(api.applyCanvasCommand.mock.calls.map(([command]) => command.commandId)).toEqual(['delivery-1', 'delivery-1'])
})

it('recognizes a completed delivery after the canvas hooks remount', async () => {
  const { options, render, api } = await harness()
  render()
  await vi.waitFor(() =>
    expect(options.acknowledgeDelivery).toHaveBeenCalledWith({ deliveryId: 'delivery-1', status: 'applied' }),
  )
  hooks.refs = []
  options.acknowledgeDelivery.mockClear()
  render()
  await vi.waitFor(() =>
    expect(options.acknowledgeDelivery).toHaveBeenCalledWith({ deliveryId: 'delivery-1', status: 'applied' }),
  )
  expect(api.applyCanvasCommand).toHaveBeenCalledTimes(1)
  expect(options.historyRef.current.present.nodes.filter((node) => node.type === 'image_result')).toHaveLength(1)
})
