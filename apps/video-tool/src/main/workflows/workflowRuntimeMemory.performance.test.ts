import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { WorkflowRunnerInFlightRegistry } from './workflowRunnerInFlightRegistry'

const enforceBudget = process.env.HOODMAGIC_ENFORCE_RUNTIME_MEMORY_BUDGET === '1'
const evidencePath = process.env.HOODMAGIC_RUNTIME_MEMORY_EVIDENCE_PATH
const terminalRunCount = 1_000
const warmupRunCount = 250
const rssGrowthBudget = 0.15

const terminalRun = (index: number): WorkflowNodeRun => ({
  mediaKind: 'video',
  id: `memory-run-${index}`,
  commandId: `memory-command-${index}`,
  workflowId: 'workflow-runtime-memory-budget',
  nodeId: 'video-node',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-node',
    prompt: 'Bound runtime registry memory.',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'fake-profile',
    model: 'fake-video',
    generationMode: 'text_only',
    resolution: '720p',
    ratio: 'adaptive',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    tokenEstimateSnapshot: { draftMode: 'off', minimumFloorRequired: false },
  },
  inputFingerprint: `memory-input-${index}`,
  request: {
    provider: 'hoodmagic',
    model: 'fake-video',
    prompt: 'Bound runtime registry memory.',
    mode: 'text_only',
    content: [{ type: 'text', text: 'Bound runtime registry memory.' }],
    resolution: '720p',
    ratio: 'adaptive',
    duration: 5,
    generateAudio: false,
  },
  output: {
    availability: 'available',
    videoUrl: `https://example.invalid/memory-${index}.mp4`,
    createdAt: '2026-07-31T00:00:00.000Z',
  },
  createdAt: '2026-07-31T00:00:00.000Z',
  updatedAt: '2026-07-31T00:00:01.000Z',
  completedAt: '2026-07-31T00:00:01.000Z',
})

const exerciseTerminalRuns = async (
  registry: WorkflowRunnerInFlightRegistry,
  count: number,
  offset: number,
): Promise<void> => {
  for (let index = 0; index < count; index += 1) {
    const identity = offset + index
    const taskId = `memory-task-${identity}`
    const run = terminalRun(identity)
    registry.bindTask(taskId, { workflowId: run.workflowId, runId: run.id })
    await registry.deliver(run.commandId, run.inputFingerprint, async () => run)
    registry.releaseTask(taskId)
  }
}

const createForcedGc = (): (() => void) => {
  if (typeof globalThis.gc === 'function') return globalThis.gc
  setFlagsFromString('--expose-gc')
  const forcedGc = runInNewContext('gc') as () => void
  setFlagsFromString('--no-expose-gc')
  return forcedGc
}

const stableRss = async (forceGc: () => void): Promise<number> => {
  const samples: number[] = []
  for (let index = 0; index < 5; index += 1) {
    forceGc()
    await new Promise<void>((resolve) => setImmediate(resolve))
    samples.push(process.memoryUsage().rss)
  }
  return samples.sort((left, right) => left - right)[Math.floor(samples.length / 2)] ?? 0
}

describe('workflow runtime memory budget', () => {
  it.skipIf(!enforceBudget)('@perf keeps 1,000 fake terminal runs within the stable RSS +15% budget', async () => {
    const forceGc = createForcedGc()
    const registry = new WorkflowRunnerInFlightRegistry()
    await exerciseTerminalRuns(registry, warmupRunCount, 0)
    const baselineRssBytes = await stableRss(forceGc)

    await exerciseTerminalRuns(registry, terminalRunCount, warmupRunCount)
    await registry.dispose([])
    const finalRssBytes = await stableRss(forceGc)
    const growthBytes = Math.max(0, finalRssBytes - baselineRssBytes)
    const growthRatio = baselineRssBytes === 0 ? Number.POSITIVE_INFINITY : growthBytes / baselineRssBytes
    const result = {
      format: 'hoodmagic-runtime-memory-budget-v1',
      measuredAt: new Date().toISOString(),
      warmupRunCount,
      terminalRunCount,
      baselineRssBytes,
      finalRssBytes,
      growthBytes,
      growthRatio,
      budgetRatio: rssGrowthBudget,
      diagnostics: registry.diagnostics(),
      passed: growthRatio <= rssGrowthBudget,
    } as const

    if (evidencePath) {
      await mkdir(dirname(evidencePath), { recursive: true })
      await writeFile(evidencePath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
    }

    expect(result.diagnostics).toEqual({ activeCommandCount: 0, taskBindingCount: 0, reconciliationCount: 0 })
    expect(growthRatio).toBeLessThanOrEqual(rssGrowthBudget)
  })
})
