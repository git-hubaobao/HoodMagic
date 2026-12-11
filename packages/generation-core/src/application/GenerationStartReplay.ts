import {
  GenerationDomainError,
  type GenerationRun,
  generationCommandFingerprint,
  type StartGenerationCommand,
} from '../domain'
import type { GenerationApplicationServiceDependencies } from './GenerationApplicationContracts'
import { GenerationRunNotFoundError } from './GenerationQueryService'

export const replayClaimedGenerationStart = (
  dependencies: GenerationApplicationServiceDependencies,
  command: StartGenerationCommand,
): Promise<GenerationRun | undefined> => {
  const fingerprint = generationCommandFingerprint(command)
  return dependencies.unitOfWork.transact(command.workflowId, async (unitOfWork) => {
    const existing = await unitOfWork.getCommandClaim(command.commandId)
    if (!existing) return undefined
    const decision = await unitOfWork.claimCommand({
      commandId: command.commandId,
      fingerprint,
      runId: existing.runId,
      claimedAt: dependencies.clock.now(),
    })
    if (decision.kind === 'conflict') throw decision.error
    if (decision.kind === 'claim') {
      throw new GenerationDomainError(
        'command_conflict',
        'A persisted command claim disappeared during replay preflight.',
      )
    }
    const run = await unitOfWork.getRun(decision.runId)
    if (!run) throw new GenerationRunNotFoundError(decision.runId)
    return run
  })
}
