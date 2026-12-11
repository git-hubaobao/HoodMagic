/** Safe wire failures survive Electron serialization without transporting exception details. */
export const CANVAS_GENERATION_FAILURE_CODES = [
  'video_annotation_unsaved',
  'model_unconfigured',
  'model_protocol_retired',
  'generation_unavailable',
  'model_runtime_unavailable',
  'prompt_too_long',
  'missing_input',
  'cycle',
  'invalid_graph',
  'incompatible_media',
  'missing_artifact',
  'stale_artifact',
  'upstream_selection_missing',
  'upstream_artifact_missing',
  'upstream_artifact_invalid',
  'material_hash_missing',
  'material_identity_invalid',
  'material_origin_unsupported',
  'material_source_missing',
  'material_selection_missing',
  'material_transport_unavailable',
  'material_media_incompatible',
  'material_asset_stale',
  'material_artifact_stale',
  'material_mention_invalid',
  'material_mention_unbound',
  'material_mention_cross_target',
  'material_mention_media_mismatch',
  'material_mention_model_unsupported',
  'material_mention_reference_limit',
  'material_mention_mode_conflict',
  'material_mention_selection_missing',
  'text_material_original_missing',
  'text_material_download_failed',
  'text_material_identity_changed',
  'text_context_limit_exceeded',
  'text_audio_transcription_required',
  'text_audio_understanding_required',
  'text_transcription_binding_missing',
  'text_transcription_model_unavailable',
  'text_transcription_no_speech',
  'text_transcription_outcome_unknown',
  'text_material_identity_mismatch',
  'text_parameter_invalid',
  'text_binding_scope_missing',
  'text_binding_scope_changed',
  'text_protocol_unsupported',
  'managed_image_input_invalid',
  'managed_image_input_descriptor_shape_invalid',
  'managed_image_input_descriptor_identity_invalid',
  'managed_image_input_descriptor_metadata_invalid',
  'managed_image_input_missing',
  'managed_image_input_tampered',
  'managed_image_input_write_failed',
  'managed_markdown_input_invalid',
  'managed_markdown_input_missing',
  'managed_markdown_input_tampered',
  'managed_text_media_input_invalid',
  'managed_text_media_input_limit',
  'managed_text_media_input_missing',
  'managed_text_media_input_tampered',
  'managed_text_media_input_write_failed',
  'audio_parameter_schema_mismatch',
  'audio_reference_media_unsupported',
  'audio_reference_media_mixed',
  'audio_configuration_invalid',
  'audio_parameters_invalid',
  'audio_preparation_failed',
  'audio_provider_auth_invalid',
  'audio_provider_rate_limited',
  'audio_provider_balance_insufficient',
  'audio_provider_rejected',
  'audio_music_access_restricted',
  'audio_result_invalid',
  'audio_result_save_failed',
  'revision_conflict',
  'workflow_revision_conflict',
  'command_conflict',
  'snapshot_mismatch',
  'canvas_generation_failed',
  'submission_unknown',
] as const

export type CanvasGenerationFailureCode = (typeof CANVAS_GENERATION_FAILURE_CODES)[number]
export type CanvasGenerationWireFailure = Readonly<{
  ok: false
  error: Readonly<{ code: CanvasGenerationFailureCode; retryable: false }>
}>

export const canvasGenerationFailureCode = (value: unknown): CanvasGenerationFailureCode | undefined =>
  typeof value === 'string' && (CANVAS_GENERATION_FAILURE_CODES as readonly string[]).includes(value)
    ? (value as CanvasGenerationFailureCode)
    : undefined

/** Error.message is the only Error field guaranteed across contextBridge. It contains only an allowlisted code. */
export const canvasGenerationBridgeError = (code: CanvasGenerationFailureCode): Error =>
  Object.assign(new Error(`canvas_generation_error:${code}`), { code })

export const readCanvasGenerationFailureCode = (error: unknown): CanvasGenerationFailureCode | undefined => {
  if (!error || typeof error !== 'object') return undefined
  const candidate = error as { code?: unknown; message?: unknown }
  return (
    canvasGenerationFailureCode(candidate.code) ??
    (typeof candidate.message === 'string' && candidate.message.startsWith('canvas_generation_error:')
      ? canvasGenerationFailureCode(candidate.message.slice('canvas_generation_error:'.length))
      : undefined)
  )
}
