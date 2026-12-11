import type { ModelSupportDescriptor } from './discovery/ModelSupportRegistry'

/** Minimal admission seam for text protocol overrides; all advanced capability evidence stays exact. */
export const matchesModelSupportCapabilityContract = (
  descriptor: ModelSupportDescriptor,
  values: Readonly<Record<string, unknown>>,
): boolean => {
  const expected = descriptor.capabilityValues
  if (descriptor.mediaKind !== 'text' || descriptor.adapterId !== 'openai.chat-completions') {
    return (
      Object.keys(values).length === Object.keys(expected).length &&
      Object.entries(expected).every(([key, value]) => JSON.stringify(values[key]) === JSON.stringify(value))
    )
  }
  const protocol = values.protocol
  if (protocol !== undefined && protocol !== 'chat-completions' && protocol !== 'responses') return false
  const generic = descriptor.evidence.sourceKind === 'protocol_template'
  const token = values.tokenParameter
  const canOverrideToken = generic
    ? (protocol === 'responses'
        ? ['max_output_tokens', 'max_tokens', 'max_completion_tokens']
        : ['max_tokens', 'max_completion_tokens']
      ).includes(token as string)
    : protocol === 'responses' && token === 'max_output_tokens'
  const ignored = new Set(['protocol', ...(canOverrideToken ? ['tokenParameter'] : [])])
  const actualKeys = Object.keys(values)
    .filter((key) => !ignored.has(key))
    .sort()
  const expectedKeys = Object.keys(expected)
    .filter((key) => !ignored.has(key))
    .sort()
  return (
    JSON.stringify(actualKeys) === JSON.stringify(expectedKeys) &&
    expectedKeys.every((key) => JSON.stringify(values[key]) === JSON.stringify(expected[key]))
  )
}
