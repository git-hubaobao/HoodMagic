import type { WorkbenchStoreMethod, WorkbenchStoreRequest, WorkbenchStoreResult } from '../../../workbench/WorkbenchStoreContracts'
import type { CanonicalUsageStoreMethod, CanonicalUsageStoreRequest, CanonicalUsageStoreResult } from '../../../usage/CanonicalUsageStoreContracts'
import type { ProviderConfigurationTaskReference } from '../../../media/ProviderConfigurationTaskReference'
/// <reference types="electron-vite/node" />

import { isDeepStrictEqual } from 'node:util'
import { MessageChannel, type MessagePort, type Worker } from 'node:worker_threads'

import type {
  GenerationArtifact,
  GenerationRunReference,
  GenerationUnitOfWork,
  RemoteAssetLink,
} from '@hoodmagic/generation-core'
import type {
  AtomicGenerationRuntimeEventSlice,
  AtomicGenerationRuntimeProjection,
  GenerationRuntimeReadModel,
} from '../GenerationRuntimeReadModel'
import type { GenerationStore, PersistedRemoteAssetLinkMatch, PersistedRemoteAssetLinkQuery } from '../GenerationStore'
import { publishPersistedGenerationEvents } from '../GenerationStoreEvents'
import { SqliteGenerationRepositoryClosedError } from './SqliteGenerationRepository'
import createGenerationSqliteWorker from './SqliteGenerationWorker?nodeWorker'
import {
  deserializeGenerationStorageError,
  type GenerationTransactionPortRequest,
  type GenerationTransactionPortResponse,
  type GenerationWorkerDirectMethod,
  type GenerationWorkerRequest,
  type GenerationWorkerResponse,
  type SqliteGenerationWorkerOptions,
} from './SqliteGenerationWorkerProtocol'
import { SqliteGenerationWorkerStoreMaintenance } from './SqliteGenerationWorkerStoreMaintenance'

type PendingCall = Readonly<{
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}>

type TransactionChannel = Readonly<{
  ready: Promise<void>
  complete: Promise<'committed' | 'rolled_back'>
  unitOfWork: GenerationUnitOfWork
  close: () => void
}>

export class SqliteGenerationWorkerStore
  extends SqliteGenerationWorkerStoreMaintenance
  implements GenerationRuntimeReadModel, GenerationStore
{
  private readonly worker: Worker
  private readonly pendingCalls = new Map<number, PendingCall>()
  private readonly transactionFailures = new Set<(error: unknown) => void>()
  private readonly ready: Promise<void>
  private readonly transactionTimeoutMs: number
  private nextRequestId = 1
  private lifecycle: 'closed' | 'closing' | 'failed' | 'open' = 'open'
  private terminalError: unknown
  private closePromise: Promise<void> | undefined

  constructor(databasePath: string, options: SqliteGenerationWorkerOptions = {}) {
    super()
    this.transactionTimeoutMs = options.transactionTimeoutMs ?? 60_000
    if (
      !Number.isSafeInteger(this.transactionTimeoutMs) ||
      this.transactionTimeoutMs < 100 ||
      this.transactionTimeoutMs > 10 * 60_000
    ) {
      throw new RangeError(
        'SQLite worker transaction timeout must be a safe integer between 100 and 600000 milliseconds.',
      )
    }
    this.worker = createGenerationSqliteWorker({
      workerData: { databasePath, options },
    })
    this.ready = new Promise<void>((resolvePromise, rejectPromise) => {
      const rejectBeforeReady = (error: unknown): void => {
        this.worker.off('message', onReady)
        rejectPromise(error)
      }
      const onReady = (response: GenerationWorkerResponse): void => {
        if (response.kind !== 'ready') return
        this.worker.off('message', onReady)
        this.worker.off('error', rejectBeforeReady)
        this.worker.off('exit', rejectExitedBeforeReady)
        resolvePromise()
      }
      const rejectExitedBeforeReady = (code: number): void =>
        rejectBeforeReady(new Error(`Generation database worker exited before ready with code ${code}.`))
      this.worker.on('message', onReady)
      this.worker.once('error', rejectBeforeReady)
      this.worker.once('exit', rejectExitedBeforeReady)
    })
    void this.ready.catch(() => undefined)
    this.worker.on('message', (response: GenerationWorkerResponse) => this.receiveWorkerResponse(response))
    this.worker.on('error', (error) => this.markFailed(error))
    this.worker.on('exit', (code) => {
      const error =
        this.lifecycle === 'closing' || this.lifecycle === 'closed'
          ? new SqliteGenerationRepositoryClosedError()
          : new Error(`Generation database worker exited with code ${code}.`)
      if (this.lifecycle === 'closing') this.lifecycle = 'closed'
      else if (this.lifecycle !== 'closed') this.lifecycle = 'failed'
      this.terminalError = error
      this.failAll(error)
    })
  }

  canonicalUsage<K extends CanonicalUsageStoreMethod>(request: CanonicalUsageStoreRequest<K>): Promise<CanonicalUsageStoreResult<K>> {
    return this.call('canonicalUsage', [request]) as Promise<CanonicalUsageStoreResult<K>>
  }

  workbench<K extends WorkbenchStoreMethod>(request: WorkbenchStoreRequest<K>): Promise<WorkbenchStoreResult<K>> {
    return this.call('workbench', [request]) as Promise<WorkbenchStoreResult<K>>
  }

  async transact<T>(workflowId: string, operation: (unitOfWork: GenerationUnitOfWork) => Promise<T>): Promise<T> {
    this.ensureOpen()
    await this.ready
    this.ensureOpen()
    const { port1, port2 } = new MessageChannel()
    const channel = this.transactionChannel(port1, this.transactionTimeoutMs)
    let transactionStarted = false
    try {
      this.worker.postMessage({ kind: 'transaction', workflowId, port: port2 } satisfies GenerationWorkerRequest, [
        port2,
      ])
      transactionStarted = true
      await channel.ready
      const operationPromise = Promise.resolve().then(() => operation(channel.unitOfWork))
      const result = await Promise.race([
        operationPromise,
        channel.complete.then<never>(() => {
          throw new Error('Generation database transaction completed before its owner requested completion.')
        }),
      ])
      port1.postMessage({ kind: 'finish', outcome: 'commit' } satisfies GenerationTransactionPortRequest)
      const outcome = await channel.complete
      if (outcome !== 'committed') throw new Error('Generation database transaction was rolled back.')
      return result
    } catch (error) {
      if (transactionStarted) {
        try {
          port1.postMessage({ kind: 'finish', outcome: 'rollback' } satisfies GenerationTransactionPortRequest)
          await channel.complete
        } catch {
          // Preserve the application failure that requested rollback.
        }
      }
      throw error
    } finally {
      channel.close()
    }
  }

  findWorkflowId(runId: string): Promise<string | undefined> {
    return this.call('findWorkflowId', [runId]) as Promise<string | undefined>
  }

  listProviderConfigurationTaskReferences(includeRunIds: readonly string[] = []): Promise<readonly ProviderConfigurationTaskReference[]> {
    return this.call('listProviderConfigurationTaskReferences', [includeRunIds]) as Promise<readonly ProviderConfigurationTaskReference[]>
  }

  listActiveRunReferences(): Promise<readonly GenerationRunReference[]> {
    return this.call('listActiveRunReferences', []) as Promise<readonly GenerationRunReference[]>
  }

  /** Main-process maintenance only. This must never cross the Renderer IPC boundary. */
  listControlledArtifacts(): Promise<readonly GenerationArtifact[]> {
    return this.call('listControlledArtifacts', []) as Promise<readonly GenerationArtifact[]>
  }

  getArtifact(
    workflowId: string,
    runId: string,
    artifactId: string,
  ): Promise<Awaited<ReturnType<GenerationUnitOfWork['getArtifact']>>> {
    return this.transact(workflowId, async (unitOfWork) => {
      const artifact = await unitOfWork.getArtifact(artifactId)
      return artifact?.workflowId === workflowId && artifact.runId === runId ? artifact : undefined
    })
  }

  adoptReadOnlyProjection(
    run: Parameters<GenerationStore['adoptReadOnlyProjection']>[0],
    artifacts: Parameters<GenerationStore['adoptReadOnlyProjection']>[1],
  ): ReturnType<GenerationStore['adoptReadOnlyProjection']> {
    return this.transact(run.workflowId, async (unitOfWork) => {
      const existingRun = await unitOfWork.getRun(run.id)
      if (existingRun && !isDeepStrictEqual(existingRun, run)) {
        throw new Error(`Generation run projection conflicts: ${run.id}`)
      }
      if (!existingRun) await unitOfWork.insertRun(run)
      for (const artifact of artifacts) {
        const existing = await unitOfWork.getArtifact(artifact.id)
        if (existing) {
          const { remoteAssetLinks: _existingLinks, ...existingBase } = existing
          const { remoteAssetLinks: _projectedLinks, ...projectedBase } = artifact
          if (!isDeepStrictEqual(existingBase, projectedBase)) {
            throw new Error(`Generation artifact projection conflicts: ${artifact.id}`)
          }
        } else {
          await unitOfWork.putArtifacts([artifact])
        }
      }
      return Object.freeze(
        await Promise.all(
          artifacts.map(async (artifact) => {
            const persisted = await unitOfWork.getArtifact(artifact.id)
            if (!persisted) throw new Error(`Generation artifact projection is missing: ${artifact.id}`)
            return persisted
          }),
        ),
      )
    })
  }

  upsertRemoteAssetLink(
    workflowId: string,
    runId: string,
    artifactId: string,
    expectedContentIdentity: string,
    expectedLinkRevision: number | undefined,
    link: RemoteAssetLink,
  ): Promise<Awaited<ReturnType<GenerationUnitOfWork['upsertRemoteAssetLink']>>> {
    return this.transact(workflowId, async (unitOfWork) => {
      const artifact = await unitOfWork.getArtifact(artifactId)
      if (!artifact || artifact.workflowId !== workflowId || artifact.runId !== runId) {
        throw new Error('Generation artifact identity does not match the persisted owner.')
      }
      return unitOfWork.upsertRemoteAssetLink(artifactId, expectedContentIdentity, expectedLinkRevision, link)
    })
  }

  findRemoteAssetLink(query: PersistedRemoteAssetLinkQuery): Promise<PersistedRemoteAssetLinkMatch | undefined> {
    return this.call('findRemoteAssetLink', [query]) as Promise<PersistedRemoteAssetLinkMatch | undefined>
  }

  listRecoverableRemoteAssetLinks(): Promise<readonly PersistedRemoteAssetLinkMatch[]> {
    return this.call('listRecoverableRemoteAssetLinks', []) as Promise<readonly PersistedRemoteAssetLinkMatch[]>
  }

  readAtomicProjection(workflowId: string): Promise<AtomicGenerationRuntimeProjection> {
    return this.call('readAtomicProjection', [workflowId]) as Promise<AtomicGenerationRuntimeProjection>
  }

  readAtomicEventSlice(
    workflowId: string,
    afterSequence: number,
    limit: number,
  ): Promise<AtomicGenerationRuntimeEventSlice> {
    return this.call('readAtomicEventSlice', [
      workflowId,
      afterSequence,
      limit,
    ]) as Promise<AtomicGenerationRuntimeEventSlice>
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    if (this.lifecycle === 'closed') return
    const workerFailed = this.lifecycle === 'failed'
    this.lifecycle = 'closing'
    this.closePromise = (async () => {
      try {
        if (!workerFailed) await this.call('close', [], true)
      } finally {
        try {
          await this.worker.terminate()
        } finally {
          this.lifecycle = 'closed'
          const error = new SqliteGenerationRepositoryClosedError()
          this.terminalError = error
          this.failAll(error)
        }
      }
    })()
    return this.closePromise
  }

  private transactionChannel(port: MessagePort, timeoutMs: number): TransactionChannel {
    let nextOperationId = 1
    const pending = new Map<number, PendingCall>()
    let resolveReady: (() => void) | undefined
    let rejectReady: ((error: unknown) => void) | undefined
    let resolveComplete: ((outcome: 'committed' | 'rolled_back') => void) | undefined
    let rejectComplete: ((error: unknown) => void) | undefined
    let terminal = false
    const ready = new Promise<void>((resolvePromise, rejectPromise) => {
      resolveReady = resolvePromise
      rejectReady = rejectPromise
    })
    const complete = new Promise<'committed' | 'rolled_back'>((resolvePromise, rejectPromise) => {
      resolveComplete = resolvePromise
      rejectComplete = rejectPromise
    })
    void ready.catch(() => undefined)
    void complete.catch(() => undefined)
    const fail = (error: unknown): void => {
      if (terminal) return
      terminal = true
      clearTimeout(timeout)
      rejectReady?.(error)
      rejectComplete?.(error)
      for (const request of pending.values()) request.reject(error)
      pending.clear()
    }
    const timeout = setTimeout(() => {
      fail(new Error(`Generation database transaction exceeded ${timeoutMs} milliseconds.`))
      port.close()
    }, timeoutMs)
    this.transactionFailures.add(fail)
    port.on('message', (response: GenerationTransactionPortResponse) => {
      if (response.kind === 'ready') {
        resolveReady?.()
        return
      }
      if (response.kind === 'done') {
        if (terminal) return
        terminal = true
        clearTimeout(timeout)
        if (response.outcome === 'committed') publishPersistedGenerationEvents(response.events ?? [])
        for (const request of pending.values()) {
          request.reject(new Error('Generation database transaction completed with an operation still pending.'))
        }
        pending.clear()
        resolveComplete?.(response.outcome)
        return
      }
      if (response.kind === 'transaction_error') {
        fail(deserializeGenerationStorageError(response.error))
        return
      }
      const request = pending.get(response.requestId)
      if (!request) return
      pending.delete(response.requestId)
      if (response.kind === 'operation_result') request.resolve(response.value)
      else request.reject(deserializeGenerationStorageError(response.error))
    })
    port.on('messageerror', fail)
    port.on('close', () => {
      if (!terminal) fail(new Error('Generation database transaction port closed before completion.'))
    })
    port.start()

    const invoke = <T>(method: keyof GenerationUnitOfWork, args: readonly unknown[]): Promise<T> => {
      const requestId = nextOperationId
      nextOperationId += 1
      return new Promise<T>((resolvePromise, rejectPromise) => {
        if (terminal) {
          rejectPromise(new Error('Generation database transaction is no longer active.'))
          return
        }
        pending.set(requestId, {
          resolve: (value) => resolvePromise(value as T),
          reject: rejectPromise,
        })
        port.postMessage({ kind: 'operation', requestId, method, args } satisfies GenerationTransactionPortRequest)
      })
    }
    const unitOfWork: GenerationUnitOfWork = {
      getRun: (runId) => invoke('getRun', [runId]),
      insertRun: (run) => invoke('insertRun', [run]),
      transitionRun: (runId, expectedRevision, transition) =>
        invoke('transitionRun', [runId, expectedRevision, transition]),
      listNodeRuns: (workflowId, nodeId, cursor) => invoke('listNodeRuns', [workflowId, nodeId, cursor]),
      findByProviderBinding: (binding) => invoke('findByProviderBinding', [binding]),
      getProviderTaskRoutingSnapshot: (runId) => invoke('getProviderTaskRoutingSnapshot', [runId]),
      putProviderTaskRoutingSnapshot: (runId, snapshot) => invoke('putProviderTaskRoutingSnapshot', [runId, snapshot]),
      getArtifact: (artifactId) => invoke('getArtifact', [artifactId]),
      getArtifacts: (runId) => invoke('getArtifacts', [runId]),
      putArtifacts: (artifacts) => invoke('putArtifacts', [artifacts]),
      replaceArtifactMetadata: (artifactId, expectedContentIdentity, input) =>
        invoke('replaceArtifactMetadata', [artifactId, expectedContentIdentity, input]),
      upsertRemoteAssetLink: (artifactId, expectedContentIdentity, expectedLinkRevision, link) =>
        invoke('upsertRemoteAssetLink', [artifactId, expectedContentIdentity, expectedLinkRevision, link]),
      appendEvents: (events) => invoke('appendEvents', [events]),
      readEvents: (workflowId, afterWorkflowSequence, limit) =>
        invoke('readEvents', [workflowId, afterWorkflowSequence, limit]),
      getEventWatermark: (workflowId) => invoke('getEventWatermark', [workflowId]),
      claimCommand: (claim) => invoke('claimCommand', [claim]),
      getCommandClaim: (commandId) => invoke('getCommandClaim', [commandId]),
      getExecutionLease: (runId) => invoke('getExecutionLease', [runId]),
      acquireExecutionLease: (input) => invoke('acquireExecutionLease', [input]),
      renewExecutionLease: (input) => invoke('renewExecutionLease', [input]),
      releaseExecutionLease: (input) => invoke('releaseExecutionLease', [input]),
      getSelection: (workflowId, nodeId) => invoke('getSelection', [workflowId, nodeId]),
      insertSelection: (selection) => invoke('insertSelection', [selection]),
      updateSelection: (selectionId, expectedRevision, command) =>
        invoke('updateSelection', [selectionId, expectedRevision, command]),
    }
    return {
      ready,
      complete,
      unitOfWork,
      close: () => {
        this.transactionFailures.delete(fail)
        clearTimeout(timeout)
        terminal = true
        port.close()
      },
    }
  }

  protected async call(
    method: GenerationWorkerDirectMethod,
    args: readonly unknown[],
    allowClosing = false,
  ): Promise<unknown> {
    if (!allowClosing) this.ensureOpen()
    await this.ready
    if (!allowClosing) this.ensureOpen()
    const requestId = this.nextRequestId
    this.nextRequestId += 1
    return new Promise((resolvePromise, rejectPromise) => {
      this.pendingCalls.set(requestId, { resolve: resolvePromise, reject: rejectPromise })
      try {
        this.worker.postMessage({ kind: 'call', requestId, method, args } satisfies GenerationWorkerRequest)
      } catch (error) {
        this.pendingCalls.delete(requestId)
        rejectPromise(error)
      }
    })
  }

  private receiveWorkerResponse(response: GenerationWorkerResponse): void {
    if (response.kind === 'ready') return
    const pending = this.pendingCalls.get(response.requestId)
    if (!pending) return
    this.pendingCalls.delete(response.requestId)
    if (response.kind === 'call_result') pending.resolve(response.value)
    else pending.reject(deserializeGenerationStorageError(response.error))
  }

  private failAll(error: unknown): void {
    for (const pending of this.pendingCalls.values()) pending.reject(error)
    this.pendingCalls.clear()
    for (const fail of this.transactionFailures) fail(error)
    this.transactionFailures.clear()
  }

  private markFailed(error: unknown): void {
    if (this.lifecycle === 'closed' || this.lifecycle === 'failed') return
    this.lifecycle = 'failed'
    this.terminalError = error
    this.failAll(error)
  }

  private ensureOpen(): void {
    if (this.lifecycle === 'open') return
    if (this.lifecycle === 'failed' && this.terminalError) throw this.terminalError
    throw new SqliteGenerationRepositoryClosedError()
  }
}
