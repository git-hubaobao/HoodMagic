import type { GenerationModelCapabilities, GenerationQueryService, StartGenerationCommand } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, resolveWorkflowTextInputPolicy, type CanvasCatalogModelCapability } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { GenerationGraphSubmissionGuard } from '../GenerationGraphSubmissionGuard'

describe('Main text graph parameter contract', () => {
  it('recompiles legal saved preferences into the same bounded snapshot and keeps mismatch protection', async () => {
    const workflow = { ...createPrimaryWorkflow('bounded-text-graph'), nodes: [{
      id: 'target', type: 'text_generation' as const, position: { x: 0, y: 0 },
      data: { label: 'Saved preferences', prompt: 'Write the original target', providerId: 'profile', model: 'exact-text', maxTokens: 4096, temperature: 0.4 },
    }] }
    const capability: CanvasCatalogModelCapability = {
      providerId: 'profile', modelId: 'exact-text', outputMediaKind: 'text', acceptedInputMediaKinds: [],
      textInputPolicy: { ...resolveWorkflowTextInputPolicy(undefined), parameters: { maxOutputTokens: 1500, supportsTemperature: false } },
    }
    const executor: GenerationModelCapabilities = { mediaKind: 'text', asynchronous: false, supportsCancellation: true, supportsReconciliation: false, supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: [] }
    const guard = new GenerationGraphSubmissionGuard({ queries: {} as GenerationQueryService, capabilitiesFor: () => executor, resolveCatalogCapability: async () => capability, resolveCatalogCapabilityForIdentity: async () => capability })
    const command: StartGenerationCommand = { type: 'start_generation', commandId: 'bounded-text-command', workflowId: workflow.id, nodeId: 'target', mediaKind: 'text', inputSnapshot: { prompt: 'Write the original target' }, configurationSnapshot: { providerId: 'profile', model: 'exact-text', maxTokens: 1500 }, submittedBy: 'user', expectedNodeRevision: workflow.revision }
    const accepted = await guard.compileAcceptedCommand(command, workflow)
    expect(accepted.configurationSnapshot).toEqual(command.configurationSnapshot)
    expect(accepted.graphSnapshot?.configuration).toMatchObject({ maxTokens: 1500 })
    expect(accepted.graphSnapshot?.configuration).not.toHaveProperty('temperature')
    expect(workflow.nodes[0]?.data).toMatchObject({ maxTokens: 4096, temperature: 0.4 })
    for (const configurationSnapshot of [
      { ...command.configurationSnapshot, maxTokens: 4096 },
      { ...command.configurationSnapshot, maxTokens: 1499 },
      { ...command.configurationSnapshot, temperature: 0.4 },
    ]) {
      await expect(guard.compileAcceptedCommand({ ...command, configurationSnapshot }, workflow)).rejects.toMatchObject({ code: 'snapshot_mismatch' })
    }
  })
})
