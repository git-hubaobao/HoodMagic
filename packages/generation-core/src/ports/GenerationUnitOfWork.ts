import type { ArtifactRepository } from './ArtifactRepository'
import type { EventRepository } from './EventRepository'
import type { ExecutionLeaseRepository } from './ExecutionLeaseRepository'
import type { IdempotencyRepository } from './IdempotencyRepository'
import type { ProviderTaskRoutingSnapshotRepository } from './ProviderTaskRoutingSnapshotRepository'
import type { RunRepository } from './RunRepository'
import type { SelectionRepository } from './SelectionRepository'

export interface GenerationUnitOfWork
  extends RunRepository,
    ArtifactRepository,
    EventRepository,
    ExecutionLeaseRepository,
    IdempotencyRepository,
    SelectionRepository,
    ProviderTaskRoutingSnapshotRepository {}

export interface GenerationUnitOfWorkFactory {
  transact<T>(workflowId: string, operation: (unitOfWork: GenerationUnitOfWork) => Promise<T>): Promise<T>
}
