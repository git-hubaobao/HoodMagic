export const RETIRED_AUDIO_PROTOCOLS = Object.freeze([
  'openai-speech',
  'hoodmagic-speech',
  'hoodmagic-openai-video',
  'moyu.seed-audio',
  'moyu.mureka',
] as const)

export type RetiredAudioProtocol = (typeof RETIRED_AUDIO_PROTOCOLS)[number]

export type RetiredAudioSnapshotResult = Readonly<{
  reasonCode: 'model_protocol_retired'
}>

const retiredProtocols = new Set<string>(RETIRED_AUDIO_PROTOCOLS)

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

/**
 * Read-only classifier for persisted V4 audio snapshots. It has no model
 * lookup, adapter registration, request construction, retry, or network
 * capability. Callers must return its stable reason without executing.
 */
export const classifyRetiredAudioSnapshot = (
  inputSnapshot: unknown,
  configurationSnapshot: unknown,
): RetiredAudioSnapshotResult | undefined => {
  const input = record(inputSnapshot)
  const configuration = record(configurationSnapshot)
  const inputProtocol = input?.protocol
  const configurationProtocol = configuration?.protocol
  if (
    (typeof input?.adapterId === 'string' && retiredProtocols.has(input.adapterId)) ||
    (typeof configuration?.adapterId === 'string' && retiredProtocols.has(configuration.adapterId)) ||
    (typeof inputProtocol === 'string' && retiredProtocols.has(inputProtocol)) ||
    (typeof configurationProtocol === 'string' && retiredProtocols.has(configurationProtocol))
  ) {
    return Object.freeze({ reasonCode: 'model_protocol_retired' })
  }
  return undefined
}

export const retiredAudioProtocolError = (): never => {
  const error = Object.assign(new Error('The selected model protocol has been retired.'), {
    code: 'model_protocol_retired',
  })
  throw error
}

export const rejectRetiredAudioSnapshot = (inputSnapshot: unknown, configurationSnapshot: unknown): void => {
  if (classifyRetiredAudioSnapshot(inputSnapshot, configurationSnapshot)) retiredAudioProtocolError()
}
