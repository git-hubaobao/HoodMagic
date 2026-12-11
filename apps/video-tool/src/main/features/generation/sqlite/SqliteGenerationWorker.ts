import type { AnyWorkbenchStoreRequest } from '../../../workbench/WorkbenchStoreContracts'
import { parentPort, workerData, type MessagePort } from 'node:worker_threads'

import type { GenerationUnitOfWork } from '@hoodmagic/generation-core'

import { SqliteGenerationRepository } from './SqliteGenerationRepository'
import {
  type GenerationTransactionPortRequest,
  type GenerationTransactionPortResponse,
  type GenerationWorkerRequest,
  type GenerationWorkerResponse,
  type SqliteGenerationWorkerData,
  serializeGenerationStorageError,
} from './SqliteGenerationWorkerProtocol'

// Rolldown may place shared protocol exports in this entry chunk. Importing those
// exports in Main (or from a different worker) must not open the repository.
if (parentPort && typeof workerData?.databasePath === 'string') {
  startRepository(parentPort, workerData as SqliteGenerationWorkerData)
}

function startRepository(workerParentPort: MessagePort, data: SqliteGenerationWorkerData): void {
  const { transactionTimeoutMs: _transactionTimeoutMs, ...repositoryOptions } = data.options ?? {}
  const repository = new SqliteGenerationRepository(data.databasePath, repositoryOptions)

  const send = (response: GenerationWorkerResponse): void => workerParentPort.postMessage(response)

  const invokeUnitOfWork = async (
    unitOfWork: GenerationUnitOfWork,
    request: Extract<GenerationTransactionPortRequest, { kind: 'operation' }>,
  ): Promise<unknown> => {
    const method = unitOfWork[request.method] as (...args: readonly unknown[]) => Promise<unknown>
    return method(...request.args)
  }

  const runTransaction = (request: Extract<GenerationWorkerRequest, { kind: 'transaction' }>): void => {
    const { port, workflowId } = request
    void repository
      .transactWithCommittedEvents(
        workflowId,
        (unitOfWork) =>
          new Promise<void>((resolvePromise, rejectPromise) => {
            let operations = Promise.resolve()
            let finished = false
            const rejectDisconnected = (error: unknown): void => {
              if (finished) return
              finished = true
              rejectPromise(error)
            }
            port.on('message', (message: GenerationTransactionPortRequest) => {
              if (finished) return
              if (message.kind === 'finish') {
                finished = true
                operations.then(() => {
                  if (message.outcome === 'commit') resolvePromise()
                  else rejectPromise(new Error('Generation transaction rolled back by its owner.'))
                }, rejectPromise)
                return
              }
              operations = operations.then(async () => {
                try {
                  const value = await invokeUnitOfWork(unitOfWork, message)
                  port.postMessage({
                    kind: 'operation_result',
                    requestId: message.requestId,
                    value,
                  } satisfies GenerationTransactionPortResponse)
                } catch (error) {
                  port.postMessage({
                    kind: 'operation_error',
                    requestId: message.requestId,
                    error: serializeGenerationStorageError(error),
                  } satisfies GenerationTransactionPortResponse)
                }
              })
            })
            port.once('close', () => rejectDisconnected(new Error('Generation transaction owner disconnected.')))
            port.on('messageerror', rejectDisconnected)
            port.start()
            port.postMessage({ kind: 'ready' } satisfies GenerationTransactionPortResponse)
          }),
      )
      .then(
        ({ events }) =>
          port.postMessage({
            kind: 'done',
            outcome: 'committed',
            events,
          } satisfies GenerationTransactionPortResponse),
        (error: unknown) => {
          if (error instanceof Error && error.message === 'Generation transaction rolled back by its owner.') {
            port.postMessage({ kind: 'done', outcome: 'rolled_back' } satisfies GenerationTransactionPortResponse)
          } else {
            port.postMessage({
              kind: 'transaction_error',
              error: serializeGenerationStorageError(error),
            } satisfies GenerationTransactionPortResponse)
          }
        },
      )
      .finally(() => port.close())
  }

  const callRepository = async (request: Extract<GenerationWorkerRequest, { kind: 'call' }>): Promise<unknown> => {
    switch (request.method) {
      case 'canonicalUsage':
        return repository.canonicalUsage(request.args[0] as Parameters<typeof repository.canonicalUsage>[0])
      case 'workbench':
        return repository.workbench(request.args[0] as AnyWorkbenchStoreRequest)
      case 'findWorkflowId':
        return repository.findWorkflowId(String(request.args[0]))
      case 'listProviderConfigurationTaskReferences':
        return repository.listProviderConfigurationTaskReferences(request.args[0] as readonly string[])
      case 'listActiveRunReferences':
        return repository.listActiveRunReferences()
      case 'listControlledArtifacts':
        return repository.listControlledArtifacts()
      case 'findRemoteAssetLink':
        return repository.findRemoteAssetLink(request.args[0] as Parameters<typeof repository.findRemoteAssetLink>[0])
      case 'listRecoverableRemoteAssetLinks':
        return repository.listRecoverableRemoteAssetLinks()
      case 'readAtomicProjection':
        return repository.readAtomicProjection(String(request.args[0]))
      case 'readAtomicEventSlice':
        return repository.readAtomicEventSlice(String(request.args[0]), Number(request.args[1]), Number(request.args[2]))
      case 'recordMaterializationStart':
        return repository.recordMaterializationStart(
          request.args[0] as Parameters<typeof repository.recordMaterializationStart>[0],
        )
      case 'transitionMaterialization':
        return repository.transitionMaterialization(
          request.args[0] as Parameters<typeof repository.transitionMaterialization>[0],
        )
      case 'listIncompleteMaterializations':
        return repository.listIncompleteMaterializations(Number(request.args[0]))
      case 'readMaintenanceSnapshot':
        return repository.readMaintenanceSnapshot()
      case 'readRetentionPolicy':
        return repository.readRetentionPolicy()
      case 'createBackup':
        return repository.createBackup(String(request.args[0]), String(request.args[1]))
      case 'verifyDatabaseFile':
        if (request.args[0] === undefined) return repository.verifyDatabaseFile(undefined, String(request.args[1]))
        return repository.verifyDatabaseFile(
          String(request.args[0]),
          String(request.args[1]),
          request.args[2] === undefined ? undefined : String(request.args[2]),
        )
      case 'importBackup':
        return repository.importBackup(
          String(request.args[0]),
          String(request.args[1]),
          String(request.args[2]),
          Number(request.args[3]),
          String(request.args[4]),
        )
      case 'markArtifactOrphans':
        return repository.markArtifactOrphans(request.args[0] as Parameters<typeof repository.markArtifactOrphans>[0])
      case 'sweepArtifactOrphans':
        return repository.sweepArtifactOrphans(request.args[0] as Parameters<typeof repository.sweepArtifactOrphans>[0])
      case 'purgeCompletedMaterializations':
        return repository.purgeCompletedMaterializations(
          request.args[0] as Parameters<typeof repository.purgeCompletedMaterializations>[0],
        )
      case 'planEventCompaction':
        return repository.planEventCompaction(request.args[0] as Parameters<typeof repository.planEventCompaction>[0])
      case 'executeEventCompaction':
        return repository.executeEventCompaction(
          request.args[0] as Parameters<typeof repository.executeEventCompaction>[0],
        )
      case 'planRunRetention':
        return repository.planRunRetention(request.args[0] as Parameters<typeof repository.planRunRetention>[0])
      case 'updateRetentionPolicy':
        return repository.updateRetentionPolicy(request.args[0] as Parameters<typeof repository.updateRetentionPolicy>[0])
      case 'checkpoint':
        return repository.checkpoint(request.args[0] as Parameters<typeof repository.checkpoint>[0])
      case 'assertIntegrity':
        return repository.assertIntegrity()
      case 'close':
        return repository.close()
    }
  }

  workerParentPort.on('message', (request: GenerationWorkerRequest) => {
    if (request.kind === 'transaction') {
      runTransaction(request)
      return
    }
    void callRepository(request).then(
      (value) => send({ kind: 'call_result', requestId: request.requestId, value }),
      (error: unknown) =>
        send({
          kind: 'call_error',
          requestId: request.requestId,
          error: serializeGenerationStorageError(error),
        }),
    )
  })

  send({ kind: 'ready' })
}
