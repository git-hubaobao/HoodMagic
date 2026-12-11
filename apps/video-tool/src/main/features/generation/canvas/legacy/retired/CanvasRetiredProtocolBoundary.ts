export const CANVAS_RETIRED_PROTOCOLS = Object.freeze([
  'hoodmagic-openai-video',
  'openai-speech',
  'hoodmagic-speech',
] as const)

const retiredProtocols = new Set<string>(CANVAS_RETIRED_PROTOCOLS)

/**
 * Read-only legacy classifier. It deliberately has no model lookup, command
 * creation, executor registration, retry, or provider transport capability.
 */
export const isCanvasRetiredProtocol = (value: unknown): boolean =>
  typeof value === 'string' && retiredProtocols.has(value)

export const modelProtocolRetiredError = (): never => {
  throw Object.assign(new Error('The selected model protocol has been retired.'), {
    code: 'model_protocol_retired',
  })
}
