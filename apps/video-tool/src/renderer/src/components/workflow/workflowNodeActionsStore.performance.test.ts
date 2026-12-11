import { performance } from 'node:perf_hooks'
import type { WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { createWorkflowNodeActionsStore } from './workflowNodeActionsStore'
import type { WorkflowNodeActions } from './workflowNodeActionTypes'

const NODE_COUNT = 500
const EDGE_COUNT = 700
const TARGET_NODE_INDEX = 317
const WARMUP_UPDATES = 40
const MEASURED_UPDATES = 200
const UPDATE_P95_BUDGET_MS = 250

const percentile = (values: readonly number[], fraction: number): number => {
  const ordered = [...values].sort((left, right) => left - right)
  const index = Math.min(ordered.length - 1, Math.ceil(ordered.length * fraction) - 1)
  const value = ordered[index]
  if (value === undefined) throw new Error('Cannot calculate a percentile from an empty sample.')
  return value
}

const workflow = (): WorkflowDocument =>
  ({
    id: 'workflow-node-actions-performance',
    projectId: 'project-node-actions-performance',
    name: '500 node / 700 edge runtime benchmark',
    version: 1,
    revision: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: Array.from({ length: NODE_COUNT }, (_, index) => ({
      id: `node-${index}`,
      type: 'prompt' as const,
      position: { x: (index % 25) * 240, y: Math.floor(index / 25) * 160 },
      data: { label: `Prompt ${index}`, text: `Prompt ${index}` },
    })),
    edges: Array.from({ length: EDGE_COUNT }, (_, index) => ({
      id: `edge-${index}`,
      sourceNodeId: `node-${index % 100}`,
      sourceHandle: 'text' as const,
      targetNodeId: `node-${100 + (index % 350)}`,
      targetHandle: 'prompt' as const,
      order: Math.floor(index / 350),
    })),
    createdAt: '2026-07-29T00:00:00.000Z',
    updatedAt: '2026-07-29T00:00:00.000Z',
  }) as WorkflowDocument

const actions = (
  document: WorkflowDocument,
  runsByNodeId: ReadonlyMap<string, readonly WorkflowNodeRun[]>,
): WorkflowNodeActions => ({
  language: 'en',
  workflow: document,
  mutationsDisabled: false,
  runsByNodeId,
  runningNodeIds: new Set([`node-${TARGET_NODE_INDEX}`]),
  modifiedNodeIds: new Set(),
  getMentionCandidates: () => [],
  hasMentionConsumers: () => false,
  onPromptChange: () => undefined,
  onPromptMentionSelect: () => false,
  onRunNode: () => undefined,
  getRunDisabledReason: () => undefined,
})

const run = (revision: number): WorkflowNodeRun =>
  ({
    id: `target-run-${revision}`,
    nodeId: `node-${TARGET_NODE_INDEX}`,
    status: 'running',
  }) as unknown as WorkflowNodeRun

it('@perf keeps a 500-node/700-edge single-node runtime update below the B12 p95 budget', () => {
  const document = workflow()
  const stableRuns = Array.from({ length: NODE_COUNT }, (_, index) =>
    Object.freeze([{ id: `run-${index}`, nodeId: `node-${index}`, status: 'succeeded' }]),
  ) as unknown as readonly (readonly WorkflowNodeRun[])[]
  const state = (revision: number): WorkflowNodeActions => {
    const runsByNodeId = new Map(stableRuns.map((runs, index) => [`node-${index}`, runs] as const))
    runsByNodeId.set(`node-${TARGET_NODE_INDEX}`, Object.freeze([run(revision)]))
    return actions(document, runsByNodeId)
  }
  const states = Array.from({ length: WARMUP_UPDATES + MEASURED_UPDATES + 1 }, (_, index) => state(index))
  const store = createWorkflowNodeActionsStore(states[0] as WorkflowNodeActions)
  const notifications = new Uint32Array(NODE_COUNT)

  for (let index = 0; index < NODE_COUNT; index += 1) {
    const nodeId = `node-${index}`
    store.getSnapshot(nodeId)
    store.subscribe(nodeId, () => {
      notifications[index] = (notifications[index] ?? 0) + 1
    })
  }

  for (let index = 1; index <= WARMUP_UPDATES; index += 1) {
    store.update(states[index] as WorkflowNodeActions)
  }

  const samples: number[] = []
  for (let index = WARMUP_UPDATES + 1; index < states.length; index += 1) {
    const startedAt = performance.now()
    store.update(states[index] as WorkflowNodeActions)
    samples.push(performance.now() - startedAt)
  }

  const p50Ms = percentile(samples, 0.5)
  const p95Ms = percentile(samples, 0.95)
  const totalNotifications = notifications.reduce((total, count) => total + count, 0)
  const expectedNotifications = WARMUP_UPDATES + MEASURED_UPDATES

  console.info(
    JSON.stringify({
      benchmark: 'workflow-node-actions-single-node-update',
      fixture: { nodes: NODE_COUNT, edges: EDGE_COUNT },
      samples: samples.length,
      p50Ms,
      p95Ms,
      budgetP95Ms: UPDATE_P95_BUDGET_MS,
      totalNotifications,
      targetNotifications: notifications[TARGET_NODE_INDEX],
    }),
  )

  expect(samples).toHaveLength(MEASURED_UPDATES)
  expect(p95Ms).toBeLessThan(UPDATE_P95_BUDGET_MS)
  expect(notifications[TARGET_NODE_INDEX]).toBe(expectedNotifications)
  expect(totalNotifications).toBe(expectedNotifications)
})
