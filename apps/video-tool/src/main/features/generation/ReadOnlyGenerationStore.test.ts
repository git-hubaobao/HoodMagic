import { describe, expect, it, vi } from 'vitest'
import type { GenerationStore } from './GenerationStore'
import { GenerationStoreReadOnlyError, ReadOnlyGenerationStore } from './ReadOnlyGenerationStore'

const delegate = (): GenerationStore => {
  const unitOfWork = {
    getRun: vi.fn(async () => undefined),
    insertRun: vi.fn(async () => undefined),
    transitionRun: vi.fn(),
    listNodeRuns: vi.fn(async () => ({ items: [] })),
    findByProviderBinding: vi.fn(async () => undefined),
    getProviderTaskRoutingSnapshot: vi.fn(async () => undefined),
    putProviderTaskRoutingSnapshot: vi.fn(async () => undefined),
    getArtifact: vi.fn(async () => undefined),
    getArtifacts: vi.fn(async () => []),
    putArtifacts: vi.fn(async () => undefined),
    replaceArtifactMetadata: vi.fn(async () => ({}) as never),
    upsertRemoteAssetLink: vi.fn(),
    appendEvents: vi.fn(async () => []),
    readEvents: vi.fn(async () => []),
    getEventWatermark: vi.fn(async () => 0),
    claimCommand: vi.fn(),
    getCommandClaim: vi.fn(async () => undefined),
    getExecutionLease: vi.fn(async () => undefined),
    acquireExecutionLease: vi.fn(),
    renewExecutionLease: vi.fn(),
    releaseExecutionLease: vi.fn(),
    getSelection: vi.fn(async () => undefined),
    insertSelection: vi.fn(async () => undefined),
    updateSelection: vi.fn(),
  }
  return {
    transact: async (_workflowId, operation) => operation(unitOfWork),
    findWorkflowId: async () => undefined,
    listActiveRunReferences: async () => [],
    getArtifact: async () => undefined,
    adoptReadOnlyProjection: async () => [],
    findRemoteAssetLink: async () => undefined,
    listRecoverableRemoteAssetLinks: async () => [],
    upsertRemoteAssetLink: vi.fn(),
  } as GenerationStore
}

describe('ReadOnlyGenerationStore', () => {
  it('allows repository reads while rejecting every mutation before reaching the delegate', async () => {
    const writable = delegate()
    const readOnly = new ReadOnlyGenerationStore(writable)

    await expect(
      readOnly.transact('workflow-1', async (unitOfWork) => {
        await expect(unitOfWork.getRun('run-1')).resolves.toBeUndefined()
        await expect(unitOfWork.insertRun({} as never)).rejects.toBeInstanceOf(GenerationStoreReadOnlyError)
        await expect(
          unitOfWork.replaceArtifactMetadata('artifact-1', 'sha256:hash', {} as never),
        ).rejects.toBeInstanceOf(GenerationStoreReadOnlyError)
        await expect(unitOfWork.appendEvents([])).rejects.toBeInstanceOf(GenerationStoreReadOnlyError)
        await expect(unitOfWork.acquireExecutionLease({} as never)).rejects.toBeInstanceOf(GenerationStoreReadOnlyError)
      }),
    ).resolves.toBeUndefined()
    await expect(readOnly.adoptReadOnlyProjection({} as never, [])).rejects.toBeInstanceOf(GenerationStoreReadOnlyError)
    await expect(
      readOnly.upsertRemoteAssetLink('workflow-1', 'run-1', 'artifact-1', 'hash', undefined, {} as never),
    ).rejects.toBeInstanceOf(GenerationStoreReadOnlyError)
  })
})
