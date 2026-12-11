import type { TextModelExecutionPublicDto } from '../../../../shared/textModelExecution'
import { sanitizeGenerationTextDiagnostic, type GenerationTextDiagnostic } from '@hoodmagic/generation-core'

export type TextExecutionDiagnostic = GenerationTextDiagnostic

export const textExecutionDiagnosticFromError = (error: unknown): TextExecutionDiagnostic | undefined =>
  sanitizeGenerationTextDiagnostic((error as { textDiagnostic?: unknown } | undefined)?.textDiagnostic)

type ExecutionState = NonNullable<TextModelExecutionPublicDto['lastExecution']>['state']

/** Called only after dispatch. A missing result is never proof of remote failure. */
export const classifySubmittedTextExecution = (
  error: unknown,
  aborted = false,
): Exclude<ExecutionState, 'succeeded'> => {
  const candidate = error as { code?: unknown; status?: unknown } | undefined
  if (aborted || ['CANCELED', 'aborted', 'network_cancelled'].includes(String(candidate?.code))) return 'cancelled'
  if (
    candidate?.code === 'http' &&
    typeof candidate.status === 'number' &&
    candidate.status >= 400 &&
    candidate.status < 500 &&
    candidate.status !== 408
  )
    return 'failed'
  if (
    [
      'responses_provider_error',
      'responses_stream_provider_error',
      'text_stream_provider_error',
      'chat_provider_error',
      'chat_finish_incomplete',
      'chat_finish_unsupported',
      'text_output_media_mismatch',
      'responses_incomplete',
      'responses_output_unsupported',
      'responses_no_visible_content',
      'native_text_provider_error',
      'native_text_incomplete',
      'native_text_output_unsupported',
      'native_text_no_visible_content',
    ].includes(String(candidate?.code))
  )
    return 'failed'
  if (candidate?.code === 'text_stream_incomplete' && textExecutionDiagnosticFromError(error)?.terminal) return 'failed'
  // Includes Main NetworkTransportError (PROVIDER_PROTOCOL_ERROR), lost
  // connections, timeouts, invalid/partial bodies and absent terminal events.
  return 'unknown'
}
