import type { GenerationUnitOfWork } from '@hoodmagic/generation-core'

import type { GenerationStore, PersistedRemoteAssetLinkMatch, PersistedRemoteAssetLinkQuery } from './GenerationStore'

export class GenerationStoreReadOnlyError extends Error {
  readonly code = 'generation_store_read_only'

  constructor() {
    super('Generation storage is in read-only rollback mode.')
    this.name = 'GenerationStoreReadOnlyError'
  }
}

const rejectWrite = async (): Promise<never> => {
  throw new GenerationStoreReadOnlyError()
}

const readOnlyUnitOfWork = (delegate: GenerationUnitOfWork): GenerationUnitOfWork =>
  Object.freeze<GenerationUnitOfWork>({
    getRun: (runId) => delegate.getRun(runId),
    insertRun: rejectWrite,
    transitionRun: rejectWrite,
    listNodeRuns: (workflowId, nodeId, cursor) => delegate.listNodeRuns(workflowId, nodeId, cursor),
    findByProviderBinding: (binding) => delegate.findByProviderBinding(binding),
    getProviderTaskRoutingSnapshot: (runId) => delegate.getProviderTaskRoutingSnapshot(runId),
    putProviderTaskRoutingSnapshot: rejectWrite,
    getArtifact: (artifactId) => delegate.getArtifact(artifactId),
    getArtifacts: (runId) => delegate.getArtifacts(runId),
    putArtifacts: rejectWrite,
    replaceArtifactMetadata: rejectWrite,
    upsertRemoteAssetLink: rejectWrite,
    appendEvents: rejectWrite,
    readEvents: (workflowId, afterWorkflowSequence, limit) =>
      delegate.readEvents(workflowId, afterWorkflowSequence, limit),
    getEventWatermark: (workflowId) => delegate.getEventWatermark(workflowId),
    claimCommand: rejectWrite,
    getCommandClaim: (commandId) => delegate.getCommandClaim(commandId),
    getExecutionLease: (runId) => delegate.getExecutionLease(runId),
    acquireExecutionLease: rejectWrite,
    renewExecutionLease: rejectWrite,
    releaseExecutionLease: rejectWrite,
    getSelection: (workflowId, nodeId) => delegate.getSelection(workflowId, nodeId),
    insertSelection: rejectWrite,
    updateSelection: rejectWrite,
  })

export class ReadOnlyGenerationStore implements GenerationStore {
  constructor(private readonly delegate: GenerationStore) {}

  transact<T>(workflowId: string, operation: (unitOfWork: GenerationUnitOfWork) => Promise<T>): Promise<T> {
    return this.delegate.transact(workflowId, (unitOfWork) => operation(readOnlyUnitOfWork(unitOfWork)))
  }

  findWorkflowId(runId: string): Promise<string | undefined> {
    return this.delegate.findWorkflowId(runId)
  }

  listProviderConfigurationTaskReferences(includeRunIds: readonly string[] = []) {
    if (!this.delegate.listProviderConfigurationTaskReferences) return Promise.reject(new GenerationStoreReadOnlyError())
    return this.delegate.listProviderConfigurationTaskReferences(includeRunIds)
  }

  listActiveRunReferences(): Promise<readonly { workflowId: string; runId: string }[]> {
    return this.delegate.listActiveRunReferences()
  }

  getArtifact(
    workflowId: string,
    runId: string,
    artifactId: string,
  ): Promise<Awaited<ReturnType<GenerationStore['getArtifact']>>> {
    return this.delegate.getArtifact(workflowId, runId, artifactId)
  }

  adoptReadOnlyProjection(
    ..._arguments: Parameters<GenerationStore['adoptReadOnlyProjection']>
  ): Promise<readonly never[]> {
    return rejectWrite()
  }

  findRemoteAssetLink(query: PersistedRemoteAssetLinkQuery): Promise<PersistedRemoteAssetLinkMatch | undefined> {
    return this.delegate.findRemoteAssetLink(query)
  }

  listRecoverableRemoteAssetLinks(): Promise<readonly PersistedRemoteAssetLinkMatch[]> {
    return this.delegate.listRecoverableRemoteAssetLinks()
  }

  upsertRemoteAssetLink(..._arguments: Parameters<GenerationStore['upsertRemoteAssetLink']>): Promise<never> {
    return rejectWrite()
  }

  close(): Promise<void> {
    return this.delegate.close?.() ?? Promise.resolve()
  }
}
