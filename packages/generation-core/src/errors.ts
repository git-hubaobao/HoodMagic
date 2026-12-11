export type GenerationDomainErrorCode =
  | 'artifact_invariant'
  | 'capability_mismatch'
  | 'command_conflict'
  | 'event_conflict'
  | 'forbidden_snapshot_field'
  | 'illegal_transition'
  | 'invalid_output_summary'
  | 'invalid_progress'
  | 'invalid_snapshot'
  | 'legacy_projection_invalid'
  | 'provider_binding_conflict'
  | 'revision_conflict'
  | 'selection_invariant'
  | 'terminal_event_conflict'
  | 'terminal_regression'

export type GenerationDomainErrorDetails = Readonly<Record<string, string | number | boolean>>

export class GenerationDomainError extends Error {
  readonly code: GenerationDomainErrorCode
  readonly details?: GenerationDomainErrorDetails

  constructor(code: GenerationDomainErrorCode, message: string, details?: GenerationDomainErrorDetails) {
    super(message)
    this.name = 'GenerationDomainError'
    this.code = code
    if (details) this.details = details
  }
}

export function generationInvariant(
  condition: unknown,
  code: GenerationDomainErrorCode,
  message: string,
  details?: GenerationDomainErrorDetails,
): asserts condition {
  if (!condition) throw new GenerationDomainError(code, message, details)
}
