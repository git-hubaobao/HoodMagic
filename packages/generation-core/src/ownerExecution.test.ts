import { describe, expect, it } from 'vitest'
import { generationCommandFingerprint, validateGenerationCommand, type StartGenerationCommand } from './commands'
import { generationOwnerForExecution } from './owner'
import { createAcceptedGenerationRun } from './run'
import { compileRetryStartCommand } from './retry'

const command: StartGenerationCommand = { type: 'start_generation', commandId: 'command-A', workflowId: 'partition-A', nodeId: 'message-A', mediaKind: 'audio', owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: 'message-A' }, inputSnapshot: { prompt: 'Original', references: [] }, configurationSnapshot: { modelConfigId: 'model-A' }, submittedBy: 'user', expectedNodeRevision: 2 }
const clock = { now: () => '2026-09-30T00:00:00.000Z' }, ids = { nextId: () => 'run-A' }
describe('first-class source ownership independent from execution partitions', () => {
  it('freezes an accepted Chat owner without manufacturing a Canvas graph', () => {
    validateGenerationCommand(command)
    const run = createAcceptedGenerationRun(command, 1, { clock, ids })
    expect(run.owner).toEqual({ kind: 'chat', workspaceItemId: 'chat-A', messageId: 'message-A' })
    expect(Object.isFrozen(run.owner)).toBe(true)
    expect(run.graphSnapshot).toBeUndefined()
  })
  it('includes source ownership in command conflict detection, but preserves legacy fingerprints without owner', () => {
    const { owner: _owner, ...legacy } = command
    expect(generationCommandFingerprint(legacy)).not.toContain('owner')
    expect(generationCommandFingerprint(command)).not.toBe(generationCommandFingerprint({ ...command, owner: { kind: 'chat', workspaceItemId: 'chat-B', messageId: 'message-A' } }))
  })
  it('rejects a Chat invocation that disguises itself as a Canvas snapshot', () => {
    expect(() => validateGenerationCommand({ ...command, graphSnapshot: { workflowId: 'fake-canvas' } })).toThrow('fabricated Canvas')
    expect(() => generationOwnerForExecution(command.owner, { workflowId: 'partition-A', nodeId: 'different-message' })).toThrow('message execution slot')
  })
  it('requires a Canvas owner to match its actual workflow and node', () => {
    const owner = { kind: 'canvas', workspaceItemId: 'canvas-A', workflowId: 'workflow-A', nodeId: 'node-A' }
    expect(generationOwnerForExecution(owner, { workflowId: 'workflow-A', nodeId: 'node-A' })).toEqual(owner)
    expect(() => generationOwnerForExecution(owner, { workflowId: 'workflow-B', nodeId: 'node-A' })).toThrow('execution slot')
  })
  it('retries the immutable Chat invocation and preserves owner without a graph', () => {
    const accepted = createAcceptedGenerationRun(command, 1, { clock, ids })
    const source = { ...accepted, status: 'failed' as const, completedAt: clock.now(), error: { code: 'provider_failure', message: 'Fixture failure', retryable: true } }
    const retry = compileRetryStartCommand({ type: 'retry_generation', commandId: 'retry-A', sourceRunId: source.id, mode: 'same_snapshot' }, source)
    expect(retry.owner).toEqual(command.owner)
    expect(retry.inputSnapshot).toEqual(command.inputSnapshot)
    expect(retry.graphSnapshot).toBeUndefined()
    const { owner: _owner, ...legacy } = source
    expect(() => compileRetryStartCommand({ type: 'retry_generation', commandId: 'retry-B', sourceRunId: source.id, mode: 'same_snapshot' }, legacy)).toThrow('accepted graph snapshot')
  })
  it('does not accept secret-bearing or extra ownership fields', () => {
    expect(() => generationOwnerForExecution({ ...command.owner, accessToken: 'fixture-not-real' }, command)).toThrow('A Chat owner cannot contain')
    expect(() => generationOwnerForExecution({ ...command.owner, workspaceItemId: 'other\nchat' }, command)).toThrow()
  })
})
