export type WorkspaceLeaveReason = 'workspace' | 'navigation' | 'window-close' | 'settings-close'
export type WorkspaceLeaveParticipant = Readonly<{
  id: string
  prepare(reason: WorkspaceLeaveReason): Promise<void>
}>

/** The registered owner remains mounted until every required write has settled. */
export class WorkspaceLeaveBarrier {
  private readonly participants = new Map<string, WorkspaceLeaveParticipant>()
  private inFlight: Promise<void> | undefined
  register(participant: WorkspaceLeaveParticipant): () => void {
    this.participants.set(participant.id, participant)
    return () => {
      if (this.participants.get(participant.id) === participant) this.participants.delete(participant.id)
    }
  }
  prepare(reason: WorkspaceLeaveReason): Promise<void> {
    if (this.inFlight) return this.inFlight.then(() => this.prepare(reason))
    const operation = (async () => {
      for (const participant of [...this.participants.values()]) await participant.prepare(reason)
    })()
    this.inFlight = operation
    void operation.finally(() => { if (this.inFlight === operation) this.inFlight = undefined }).catch(() => {})
    return operation
  }
}
export const workspaceLeaveBarrier = new WorkspaceLeaveBarrier()
