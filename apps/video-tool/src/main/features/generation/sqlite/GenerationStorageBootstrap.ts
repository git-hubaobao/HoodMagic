/// <reference types="electron-vite/node" />

import type { Worker } from 'node:worker_threads'
import type { GenerationStorageBootstrapWorkerResponse } from './GenerationStorageBootstrapProtocol'
import createGenerationStorageBootstrapWorker from './GenerationStorageBootstrapWorker?nodeWorker'
import type {
  GenerationStoreCutoverPointer,
  GenerationStorePointer,
  GenerationStoreRollbackPointer,
} from './migration/LegacyGenerationMigration'

const BOOTSTRAP_TIMEOUT_MS = 5 * 60_000

const runGenerationStorageBootstrap = (
  dataDirectory: string,
  operation: 'activate' | 'rollback',
  timeoutMs = BOOTSTRAP_TIMEOUT_MS,
): Promise<GenerationStorePointer> =>
  new Promise((resolvePromise, rejectPromise) => {
    let settled = false
    const worker: Worker = createGenerationStorageBootstrapWorker({
      workerData: { dataDirectory, operation },
    })
    const finish = (operation: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      operation()
      void worker.terminate()
    }
    const timeout = setTimeout(
      () => finish(() => rejectPromise(new Error('Generation storage bootstrap timed out.'))),
      timeoutMs,
    )
    worker.once('message', (response: GenerationStorageBootstrapWorkerResponse) => {
      if (response.kind === 'ready') finish(() => resolvePromise(response.pointer))
      else {
        const error = new Error(response.error.message)
        error.name = response.error.name
        if (response.error.stack) error.stack = response.error.stack
        finish(() => rejectPromise(error))
      }
    })
    worker.once('error', (error) => finish(() => rejectPromise(error)))
    worker.once('exit', (code) => {
      if (code !== 0) finish(() => rejectPromise(new Error(`Generation storage bootstrap exited with code ${code}.`)))
    })
  })

export const bootstrapSqliteGenerationStorage = async (
  dataDirectory: string,
  timeoutMs = BOOTSTRAP_TIMEOUT_MS,
): Promise<GenerationStoreCutoverPointer> => {
  const pointer = await runGenerationStorageBootstrap(dataDirectory, 'activate', timeoutMs)
  if (pointer.store !== 'sqlite') throw new Error('Generation storage activation returned a rollback pointer.')
  return pointer
}

export const rollbackSqliteGenerationStorage = async (
  dataDirectory: string,
  timeoutMs = BOOTSTRAP_TIMEOUT_MS,
): Promise<GenerationStoreRollbackPointer> => {
  const pointer = await runGenerationStorageBootstrap(dataDirectory, 'rollback', timeoutMs)
  if (pointer.store !== 'legacy_with_sqlite_projection') {
    throw new Error('Generation storage rollback returned an active SQLite pointer.')
  }
  return pointer
}
