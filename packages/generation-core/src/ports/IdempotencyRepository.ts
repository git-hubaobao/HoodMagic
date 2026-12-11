import type { CommandClaimDecision, PersistedCommandClaim } from '../commands'

export interface IdempotencyRepository {
  claimCommand(claim: PersistedCommandClaim): Promise<CommandClaimDecision>
  getCommandClaim(commandId: string): Promise<PersistedCommandClaim | undefined>
}
