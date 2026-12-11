/** Closed Main-owned codes. Raw upstream errors and messages never enter durable task diagnostics. */
export const TEXT_PROTOCOL_ERROR_CODES = Object.freeze([
  'text_protocol_mismatch',
  'text_protocol_unsupported',
  'text_binding_scope_missing',
  'text_binding_scope_changed',
  'native_text_provider_error',
  'native_text_incomplete',
  'native_text_output_unsupported',
  'native_text_no_visible_content',
  'native_text_payload_invalid',
  'chat_provider_error',
  'chat_finish_incomplete',
  'chat_finish_unsupported',
  'text_stream_trailing_data',
  'text_stream_invalid_frame',
  'text_stream_provider_error',
  'text_stream_incomplete',
  'text_output_media_mismatch',
  'responses_token_parameter_invalid',
  'responses_payload_invalid',
  'responses_provider_error',
  'responses_status_unknown',
  'responses_incomplete',
  'responses_output_unsupported',
  'responses_no_visible_content',
  'responses_stream_trailing_data',
  'responses_stream_invalid_frame',
  'responses_stream_content_mismatch',
  'responses_stream_incomplete',
  'responses_stream_provider_error',
  'responses_stream_unknown_event',
  'responses_stream_limit_exceeded',
] as const)

export type TextProtocolErrorCode = (typeof TEXT_PROTOCOL_ERROR_CODES)[number]

export const isTextProtocolErrorCode = (value: unknown): value is TextProtocolErrorCode =>
  typeof value === 'string' && (TEXT_PROTOCOL_ERROR_CODES as readonly string[]).includes(value)
