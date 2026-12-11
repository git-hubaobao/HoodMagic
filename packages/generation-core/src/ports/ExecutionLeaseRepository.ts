import type {
  AcquireGenerationExecutionLeaseInput,
  GenerationExecutionLease,
  GenerationExecutionLeaseAcquireDecision,
  ReleaseGenerationExecutionLeaseInput,
  RenewGenerationExecutionLeaseInput,
} from '../executionLease'

export interface ExecutionLeaseRepository {
  getExecutionLease(runId: string): Promise<GenerationExecutionLease | undefined>
  acquireExecutionLease(input: AcquireGenerationExecutionLeaseInput): Promise<GenerationExecutionLeaseAcquireDecision>
  renewExecutionLease(input: RenewGenerationExecutionLeaseInput): Promise<GenerationExecutionLease | undefined>
  releaseExecutionLease(input: ReleaseGenerationExecutionLeaseInput): Promise<GenerationExecutionLease | undefined>
}
