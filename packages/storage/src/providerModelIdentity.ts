/** Literal model IDs are JSON values, never URL paths. Preserve case and Unicode. */
export const MAX_PROVIDER_UPSTREAM_MODEL_LENGTH = 200
export const isValidProviderUpstreamModel = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= MAX_PROVIDER_UPSTREAM_MODEL_LENGTH &&
  value.trim() === value &&
  ![...value].some((character) => {
    const code = character.codePointAt(0) ?? 0
    return code < 32 || (code >= 127 && code <= 159)
  })
