import { sanitizeGenerationTextDiagnostic, type GenerationMaterializationJournal, type GenerationRunError } from '@hoodmagic/generation-core'
import { AUDIO_PREPARATION_ERROR_CODES } from './audio/AudioGenerationError'
import type { GenerationStore } from './GenerationStore'
import { safeVideoReferencePreparationError } from '../../videos/VideoReferencePreparationError'
import {
  IMAGE_GENERATION_PREPARATION_ERROR_CODES,
  type ImageGenerationPreparationErrorCode,
  imageGenerationPreparationMessage,
} from './image/ImageGenerationPreparationError'

export { assertCanvasStartCommand, nodeTypeForMediaKind } from './GenerationCanvasStartValidation'
export {
  adoptCanvasAssetOutput,
  type CanvasAssetAdoptionInput,
  type CanvasAssetAdoptionResult,
} from './GenerationRuntimeHostAssetAdoption'

export const materializationJournalFor = (store: GenerationStore): GenerationMaterializationJournal | undefined => {
  const recordMaterializationStart = store.recordMaterializationStart?.bind(store)
  const transitionMaterialization = store.transitionMaterialization?.bind(store)
  const listIncompleteMaterializations = store.listIncompleteMaterializations?.bind(store)
  if (!recordMaterializationStart || !transitionMaterialization || !listIncompleteMaterializations) return undefined
  return Object.freeze({ recordMaterializationStart, transitionMaterialization, listIncompleteMaterializations })
}

export const leaseExpiry = (now: string, durationMs: number): string => {
  const instant = Date.parse(now)
  if (!Number.isFinite(instant) || new Date(instant).toISOString() !== now) {
    throw new Error('Generation runtime clock must return a canonical ISO timestamp.')
  }
  return new Date(instant + durationMs).toISOString()
}

export const toSafeRunError = (error: unknown, phase: 'prepare' | 'reconcile'): GenerationRunError => {
  const videoReferenceError = phase === 'prepare' ? safeVideoReferencePreparationError(error) : undefined
  if (videoReferenceError) return videoReferenceError
  const textRunError = (error as { textRunError?: GenerationRunError })?.textRunError
  const textDiagnostic = sanitizeGenerationTextDiagnostic(textRunError?.textDiagnostic ?? (error as { textDiagnostic?: unknown })?.textDiagnostic)
  const textMessages: Readonly<Record<string, string>> = {
    text_preparation_failed: 'Text input preparation failed before provider submission.',
    text_preparation_timeout: 'Text input preparation exceeded its local time limit.',
    text_output_save_timeout: 'Saving the completed text output exceeded its local time limit.',
    text_output_checkpoint_invalid: 'The local text output checkpoint is invalid or unavailable.',
    text_transcription_no_speech: 'No usable spoken words were found. Use native audio understanding to analyze music, timbre or environmental sounds.',
    text_transcription_outcome_unknown: 'The transcription outcome is unknown. Check the original dependency before retrying.',
    text_transcription_binding_missing: 'The selected transcription service has no valid frozen binding.',
    text_transcription_model_unavailable: 'The selected transcription model does not admit this audio original.',
    text_audio_transcription_required: 'Select a model supporting this audio original or configure an explicit transcription model.',
    text_audio_understanding_required: 'Transcription handles spoken words only. Select native audio understanding for sound analysis.',
    text_material_identity_mismatch: 'The original text input no longer matches its accepted identity.',
    text_parameter_invalid: 'Text generation parameters exceed the selected model or connection limits.',
  }
  const textCode = textRunError && Object.hasOwn(textMessages, textRunError.code) ? textRunError.code : undefined
  if (textCode || textDiagnostic) return Object.freeze({
    code: textCode ?? (phase === 'prepare' ? 'text_preparation_failed' : 'text_execution_failed'),
    message: textCode ? textMessages[textCode]! : phase === 'prepare' ? textMessages.text_preparation_failed! : 'Text generation could not be completed.', retryable: false,
    ...(textDiagnostic ? { textDiagnostic } : {}),
  })
  const audioRunError = (error as { audioRunError?: GenerationRunError })?.audioRunError
  if (audioRunError && /^audio_[a-z_]+$/u.test(audioRunError.code)) return audioRunError
  const candidate = error as { code?: unknown; message?: unknown; status?: unknown }
  if (
    phase === 'prepare' &&
    typeof candidate.code === 'string' &&
    (AUDIO_PREPARATION_ERROR_CODES as readonly string[]).includes(candidate.code)
  ) {
    return Object.freeze({ code: candidate.code, message: candidate.code, retryable: false })
  }
  const safePreparationCode =
    phase === 'prepare' &&
    typeof candidate.code === 'string' &&
    (IMAGE_GENERATION_PREPARATION_ERROR_CODES as readonly string[]).includes(candidate.code)
      ? (candidate.code as ImageGenerationPreparationErrorCode)
      : undefined
  if (safePreparationCode) {
    return Object.freeze({
      code: safePreparationCode,
      message: imageGenerationPreparationMessage(safePreparationCode),
      retryable: false,
    })
  }
  const providerCode = typeof candidate.code === 'string' ? candidate.code.slice(0, 128) : undefined
  const timeout = providerCode === 'timeout'
  const cancelled = providerCode === 'aborted'
  const httpStatus = typeof candidate.status === 'number' ? candidate.status : undefined
  return Object.freeze({
    code: cancelled ? 'cancelled' : timeout ? 'timeout' : phase === 'prepare' ? 'invalid_request' : 'provider_error',
    message:
      typeof candidate.message === 'string' && candidate.message.trim()
        ? candidate.message.trim().slice(0, 1_024)
        : 'Generation failed.',
    retryable: timeout || providerCode === 'network' || httpStatus === 408 || httpStatus === 429 || httpStatus === 503,
    ...(providerCode ? { providerCode } : {}),
  })
}
