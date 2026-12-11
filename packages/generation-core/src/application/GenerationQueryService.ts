import type { GenerationArtifact } from '../artifact'
import { GenerationDomainError } from '../errors'
import type { PersistedGenerationRunEvent } from '../event'
import type { GenerationRunDirectory } from '../ports/GenerationRunDirectory'
import type { GenerationUnitOfWork, GenerationUnitOfWorkFactory } from '../ports/GenerationUnitOfWork'
import type { NodeRunCursor, NodeRunPage } from '../ports/RunRepository'
import type { GenerationRun } from '../run'
import type { GenerationSelection } from '../selection'

export type GenerationQueryServiceDependencies = Readonly<{
  unitOfWork: GenerationUnitOfWorkFactory
  runDirectory: GenerationRunDirectory
}>

export class GenerationRunNotFoundError extends Error {
  readonly runId: string

  constructor(runId: string) {
    super(`Generation run not found: ${runId}`)
    this.name = 'GenerationRunNotFoundError'
    this.runId = runId
  }
}

/**
 * Ensures an external effect is committed only against the run revision it
 * observed. Keeping the guard beside the query boundary lets application
 * workflows share its conflict semantics without duplicating the invariant.
 */
export const requireExpectedGenerationRun = async (
  unitOfWork: GenerationUnitOfWork,
  runId: string,
  expectedRevision: number,
): Promise<GenerationRun> => {
  const current = await unitOfWork.getRun(runId)
  if (!current) throw new GenerationRunNotFoundError(runId)
  if (current.revision !== expectedRevision) {
    throw new GenerationDomainError('revision_conflict', 'Generation run revision does not match.', {
      actualRevision: current.revision,
      expectedRevision,
    })
  }
  return current
}

export class GenerationQueryService {
  private readonly unitOfWork: GenerationUnitOfWorkFactory
  private readonly runDirectory: GenerationRunDirectory

  constructor(dependencies: GenerationQueryServiceDependencies) {
    this.unitOfWork = dependencies.unitOfWork
    this.runDirectory = dependencies.runDirectory
  }

  async getRun(runId: string): Promise<GenerationRun | undefined> {
    const workflowId = await this.runDirectory.findWorkflowId(runId)
    if (!workflowId) return undefined
    return this.unitOfWork.transact(workflowId, (unitOfWork) => unitOfWork.getRun(runId))
  }

  /** Read the durable admission fact without scheduling or replaying a command. */
  getCommandRun(workflowId: string, commandId: string): Promise<GenerationRun | undefined> {
    return this.unitOfWork.transact(workflowId, async (unitOfWork) => {
      const claim = await unitOfWork.getCommandClaim(commandId)
      if (!claim) return undefined
      const run = await unitOfWork.getRun(claim.runId)
      if (!run) throw new GenerationRunNotFoundError(claim.runId)
      if (run.workflowId !== workflowId || run.commandId !== commandId) {
        throw new GenerationDomainError('revision_conflict', 'The command admission identity does not match.')
      }
      return run
    })
  }

  async requireRun(runId: string): Promise<GenerationRun> {
    const run = await this.getRun(runId)
    if (!run) throw new GenerationRunNotFoundError(runId)
    return run
  }

  listNodeRuns(workflowId: string, nodeId: string, cursor?: NodeRunCursor): Promise<NodeRunPage> {
    return this.unitOfWork.transact(workflowId, (unitOfWork) => unitOfWork.listNodeRuns(workflowId, nodeId, cursor))
  }

  async getArtifacts(runId: string): Promise<readonly GenerationArtifact[]> {
    const workflowId = await this.runDirectory.findWorkflowId(runId)
    if (!workflowId) return Object.freeze([])
    return this.unitOfWork.transact(workflowId, (unitOfWork) => unitOfWork.getArtifacts(runId))
  }

  getSelection(workflowId: string, nodeId: string): Promise<GenerationSelection | undefined> {
    return this.unitOfWork.transact(workflowId, (unitOfWork) => unitOfWork.getSelection(workflowId, nodeId))
  }

  readEvents(
    workflowId: string,
    afterWorkflowSequence: number,
    limit: number,
  ): Promise<readonly PersistedGenerationRunEvent[]> {
    if (!Number.isSafeInteger(afterWorkflowSequence) || afterWorkflowSequence < 0) {
      throw new RangeError('afterWorkflowSequence must be a non-negative safe integer.')
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
      throw new RangeError('limit must be a safe integer between 1 and 1000.')
    }
    return this.unitOfWork.transact(workflowId, (unitOfWork) =>
      unitOfWork.readEvents(workflowId, afterWorkflowSequence, limit),
    )
  }

  getEventWatermark(workflowId: string): Promise<number> {
    return this.unitOfWork.transact(workflowId, (unitOfWork) => unitOfWork.getEventWatermark(workflowId))
  }
}
