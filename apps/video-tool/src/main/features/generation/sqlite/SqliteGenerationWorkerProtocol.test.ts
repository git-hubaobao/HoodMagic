import { GenerationDomainError } from '@hoodmagic/generation-core'
import { describe, expect, it } from 'vitest'
import { WorkbenchInputError } from '../../../../shared/workbench/libraryValidation'

import {
  SqliteGenerationBusyError,
  SqliteGenerationQueueFullError,
  SqliteGenerationRepositoryClosedError,
} from './SqliteGenerationRepository'
import { deserializeGenerationStorageError, serializeGenerationStorageError } from './SqliteGenerationWorkerProtocol'

describe('generation SQLite worker error protocol', () => {
  it('restores explicitly typed workbench errors but not generic errors spoofing name and code', () => {
    const restored = deserializeGenerationStorageError(serializeGenerationStorageError(new WorkbenchInputError('template_operation_in_progress', 'Finish the accepted operation.')))
    expect(restored).toBeInstanceOf(WorkbenchInputError)
    expect(restored).toMatchObject({ code: 'template_operation_in_progress' })
    const ordinary = Object.assign(new Error('PRIVATE'), { name: 'WorkbenchInputError', code: 'template_operation_in_progress' })
    expect(deserializeGenerationStorageError(serializeGenerationStorageError(ordinary))).not.toBeInstanceOf(WorkbenchInputError)
    expect(deserializeGenerationStorageError({ kind: 'workbench_input', name: 'WorkbenchInputError', code: 'PRIVATE://key', message: 'PRIVATE' })).not.toBeInstanceOf(WorkbenchInputError)
  })
  it('preserves domain error identity, code and conflict details across the worker boundary', () => {
    const reconstructed = deserializeGenerationStorageError(
      serializeGenerationStorageError(
        new GenerationDomainError('revision_conflict', 'Revision mismatch.', {
          expectedRevision: 2,
          actualRevision: 3,
        }),
      ),
    )

    expect(reconstructed).toBeInstanceOf(GenerationDomainError)
    expect(reconstructed).toMatchObject({
      code: 'revision_conflict',
      details: { expectedRevision: 2, actualRevision: 3 },
    })
  })

  it('preserves bounded busy and queue diagnostics as typed storage errors', () => {
    const busy = deserializeGenerationStorageError(
      serializeGenerationStorageError(new SqliteGenerationBusyError('C:/data/generation.db', 3, 'locked')),
    )
    expect(busy).toBeInstanceOf(SqliteGenerationBusyError)
    expect(busy).toMatchObject({
      code: 'generation_database_busy',
      databasePath: 'C:/data/generation.db',
      attempts: 3,
    })

    const queue = deserializeGenerationStorageError(
      serializeGenerationStorageError(new SqliteGenerationQueueFullError(128)),
    )
    expect(queue).toBeInstanceOf(SqliteGenerationQueueFullError)
    expect(queue).toMatchObject({
      code: 'generation_database_queue_full',
      maxQueueDepth: 128,
    })

    const closed = deserializeGenerationStorageError(
      serializeGenerationStorageError(new SqliteGenerationRepositoryClosedError()),
    )
    expect(closed).toBeInstanceOf(SqliteGenerationRepositoryClosedError)
  })
})
