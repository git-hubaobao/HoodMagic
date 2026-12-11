import type { GenerationStorePointer } from './migration/LegacyGenerationMigration'

export type GenerationStorageBootstrapWorkerData = Readonly<{
  dataDirectory: string
  operation: 'activate' | 'rollback'
}>

export type GenerationStorageBootstrapWorkerResponse =
  | Readonly<{ kind: 'ready'; pointer: GenerationStorePointer }>
  | Readonly<{ kind: 'failed'; error: Readonly<{ name: string; message: string; stack?: string }> }>
