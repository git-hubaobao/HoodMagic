/** Main-owned observations, never inferred from a supplier/runtime error string. */
export type AgentModelInputObservation = Readonly<{
  sessionId: string
  inputId: string
  modelAdmissions: number
  toolInvocations: number
  localRejections: readonly string[]
}>

/** A terminal runtime input with a persisted, exact local rejection and no
 * admitted model request or invoked tool. It is safe to preserve as a draft;
 * it does not authorize retrying/reusing the original runtime input. */
export class AgentInputRejectedBeforeSubmitError extends Error {
  constructor(readonly observation: AgentModelInputObservation) {
    super(observation.localRejections.at(-1) ?? 'agent_input_rejected_before_submit')
    this.name = 'AgentInputRejectedBeforeSubmitError'
  }
}
