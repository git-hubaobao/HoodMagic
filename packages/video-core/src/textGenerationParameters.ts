/** Product budget; separate from any provider's context window. */
export const TEXT_OUTPUT_TOKEN_LIMIT = 32768
export type TextGenerationParameterContract = Readonly<{
  maxOutputTokens: number
  defaultMaxTokens?: number
  defaultTemperature?: number
  supportsTemperature?: boolean
  temperatureMaxExclusive?: number
  includesReasoningTokens?: boolean
  limitSource?: 'application' | 'model' | 'connection' | 'conservative'
}>

export const effectiveTextParameters = (
  value: Readonly<{ maxTokens?: number | undefined; temperature?: number | undefined }>,
  contract?: TextGenerationParameterContract,
  strict = false,
): Readonly<{ maxTokens: number; temperature?: number }> => {
  const maximum = Math.min(TEXT_OUTPUT_TOKEN_LIMIT, contract?.maxOutputTokens ?? TEXT_OUTPUT_TOKEN_LIMIT)
  const fallback = Math.min(maximum, contract?.defaultMaxTokens ?? 4096)
  const maxTokens = value.maxTokens ?? fallback
  const temperature = value.temperature ?? contract?.defaultTemperature ?? 0.7
  const temperatureMax = contract?.temperatureMaxExclusive === undefined ? 2 : contract.temperatureMaxExclusive - 0.1
  if (strict && (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > maximum ||
    value.temperature !== undefined && (!Number.isFinite(value.temperature) || value.temperature < 0 || value.temperature > temperatureMax))) {
    throw Object.assign(new Error(`Text output must be an integer between 1 and ${maximum} tokens; sampling must fit the selected model.`), { code: 'text_parameter_invalid' })
  }
  return { maxTokens: Number.isFinite(maxTokens) ? Math.max(1, Math.min(maximum, Math.trunc(maxTokens))) : fallback,
    ...(contract?.supportsTemperature === false ? {} : { temperature: Number.isFinite(temperature) ? Math.max(0, Math.min(temperatureMax, temperature)) : 0.7 }) }
}

/**
 * A saved preference is validated against the application contract first. Its
 * execution snapshot then follows the current model/connection ceiling without
 * rewriting that preference. Gateways still strictly validate the final snapshot.
 */
export const resolveTextExecutionParameters = (
  value: Readonly<{ maxTokens?: unknown; temperature?: unknown }>,
  contract?: TextGenerationParameterContract,
): Readonly<{ maxTokens: number; temperature?: number }> => {
  if (value.maxTokens !== undefined && typeof value.maxTokens !== 'number' ||
    value.temperature !== undefined && typeof value.temperature !== 'number') {
    throw Object.assign(new Error('Text output and sampling preferences must be numeric.'), { code: 'text_parameter_invalid' })
  }
  const preference = {
    ...(typeof value.maxTokens === 'number' ? { maxTokens: value.maxTokens } : {}),
    ...(typeof value.temperature === 'number' ? { temperature: value.temperature } : {}),
  }
  effectiveTextParameters(preference, undefined, true)
  return effectiveTextParameters(preference, contract)
}
