import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasGenerationPreflight } from './CanvasGenerationPreflightService'
import { CanvasGenerationApplicationService } from './CanvasGenerationApplicationService'

const workflow = { id: 'workflow-1', revision: 3 } as WorkflowDocument
const node = { id: 'node-1', type: 'text_generation', data: {} } as never
const snapshot = {
  workflowId: 'workflow-1',
  workflowRevision: 3,
  targetNodeId: 'node-1',
  outputMediaKind: 'text',
  model: { providerId: 'provider-1', modelId: 'model-1' },
  prompt: { sourceNodeId: 'node-1', contentIdentity: 'inline:1', text: 'durable prompt' },
  references: [],
  invocationInputs: [],
  configuration: { providerId: 'provider-1', model: 'model-1', temperature: 1, maxTokens: 32 },
} as never
const preflightResult = {
  ok: true,
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  workflowRevision: 3,
  mediaKind: 'text',
  fingerprint: 'fingerprint-1',
  diagnostics: [],
  workflow,
  node,
  snapshot,
  capability: {
    providerId: 'provider-1',
    modelId: 'model-1',
    outputMediaKind: 'text',
    acceptedInputMediaKinds: [],
  },
} as unknown as CanvasGenerationPreflight

const run = { id: 'run-1', commandId: 'command-1', status: 'accepted' } as unknown as GenerationRun

describe('CanvasGenerationApplicationService', () => {
  it('revalidates the exact effective snapshot after a live Storyboard changes without advancing the Canvas revision', async () => {
    const accept = vi.fn(async () => {})
    const host = { startCanvas: vi.fn(async () => run) }
    let compiled: CanvasGenerationPreflight = { ...preflightResult, acceptStoryboardSnapshot: accept }
    const preflight = { preflight: vi.fn(async () => compiled) }
    const service = new CanvasGenerationApplicationService({ preflight: preflight as never, generationHost: host as never })
    const identity = { workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 3 }
    await service.preflight(identity)
    compiled = { ...compiled, node: { ...preflightResult.node!, data: { ...preflightResult.node!.data, modelConfigId: 'old-draft-model' } } as never,
      snapshot: { ...preflightResult.snapshot!, outputMediaKind: 'video', model: { ...preflightResult.snapshot!.model, modelConfigId: 'native-effective-model' }, references: [{ mediaKind: 'video' }] as never } }
    const authorize = vi.fn(async () => { throw Error('The current project cloud grant was revoked.') })
    await expect(service.start({ ...identity, commandId: 'effective-shot-once' }, authorize)).rejects.toThrow('cloud grant was revoked')
    expect(authorize).toHaveBeenCalledExactlyOnceWith({ kind: 'video', modelConfigId: 'native-effective-model', hasReferences: true, hasVideoReferences: true })
    expect(preflight.preflight).toHaveBeenCalledTimes(2)
    expect(accept).not.toHaveBeenCalled()
    expect(host.startCanvas).not.toHaveBeenCalled()
  })

  it('authorizes retained invocation inputs before accepting or submitting and never turns a failed preflight into permission', async () => {
    const accept = vi.fn(async () => {})
    const order: string[] = []
    const host = { startCanvas: vi.fn(async () => { order.push('submit'); return run }) }
    let compiled: CanvasGenerationPreflight = { ...preflightResult, node: { ...preflightResult.node!, type: 'image_generation' } as never,
      snapshot: { ...preflightResult.snapshot!, outputMediaKind: 'image', invocationInputs: [{ kind: 'managed_input' }] as never },
      acceptStoryboardSnapshot: async () => { accept(); order.push('accept') } }
    const preflight = { preflight: vi.fn(async () => compiled) }
    const service = new CanvasGenerationApplicationService({ preflight: preflight as never, generationHost: host as never, commandFactory: { create: () => ({ type: 'start_generation' }) } as never })
    const authorize = vi.fn(async () => { order.push('authorize') })
    const identity = { workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 3 }
    await service.start({ ...identity, commandId: 'retained-source' }, authorize)
    expect(authorize).toHaveBeenCalledExactlyOnceWith({ kind: 'image', modelConfigId: undefined, hasReferences: true, hasVideoReferences: false })
    expect(order).toEqual(['authorize', 'accept', 'submit'])
    compiled = { ...compiled, ok: false, diagnostics: [{ code: 'upstream_artifact_missing', message: 'The exact original is missing.', nodeId: 'node-1', portId: 'referenceImages', retryable: false }] }
    await expect(service.start({ ...identity, commandId: 'invalid-source' }, authorize)).rejects.toMatchObject({ code: 'upstream_artifact_missing' })
    expect(authorize).toHaveBeenCalledTimes(1)
    expect(accept).toHaveBeenCalledTimes(1)
    expect(host.startCanvas).toHaveBeenCalledTimes(1)
  })

  it('recompiles from Main preflight and makes command ids idempotent', async () => {
    const preflight = { preflight: vi.fn(async () => preflightResult) }
    const create = vi.fn(() => ({ type: 'start_generation' }))
    const host = { startCanvas: vi.fn(async () => run) }
    const service = new CanvasGenerationApplicationService({
      preflight: preflight as never,
      commandFactory: { create } as never,
      generationHost: host as never,
    })
    const request = { commandId: 'command-1', workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 3 }
    await expect(service.start(request)).resolves.toBe(run)
    await expect(service.start(request)).resolves.toBe(run)
    expect(preflight.preflight).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledOnce()
    expect(host.startCanvas).toHaveBeenCalledOnce()
  })

  it('rejects reuse of a command id for another graph identity', async () => {
    const preflight = { preflight: vi.fn(async () => preflightResult) }
    const service = new CanvasGenerationApplicationService({
      preflight: preflight as never,
      commandFactory: { create: vi.fn(() => ({ type: 'start_generation' })) } as never,
      generationHost: { startCanvas: vi.fn(async () => run) } as never,
    })
    await service.start({
      commandId: 'command-1',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      expectedWorkflowRevision: 3,
    })
    await expect(
      service.start({
        commandId: 'command-1',
        workflowId: 'workflow-2',
        nodeId: 'node-1',
        expectedWorkflowRevision: 3,
      }),
    ).rejects.toMatchObject({ code: 'command_conflict' })
  })
})
