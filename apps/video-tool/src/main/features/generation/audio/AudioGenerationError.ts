export const AUDIO_PREPARATION_ERROR_CODES = [
  'audio_configuration_invalid',
  'audio_parameters_invalid',
  'audio_preparation_failed',
] as const

export type AudioPreparationErrorCode = (typeof AUDIO_PREPARATION_ERROR_CODES)[number]

export const audioPreparationError = (code: AudioPreparationErrorCode, cause: unknown): Error =>
  Object.assign(new Error(code, { cause }), { code })
