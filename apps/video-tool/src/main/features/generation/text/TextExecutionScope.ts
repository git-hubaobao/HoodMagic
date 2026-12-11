export type TextExecutionScope = Readonly<{
  version: 1
  protocol: 'chat-completions' | 'responses' | 'anthropic-messages' | 'gemini-generate-content' | 'dashscope-generation'
  tokenParameter: 'max_tokens' | 'max_completion_tokens' | 'max_output_tokens'
  endpointRevision: string
  accountRevision: string
  evidenceScope: string
}>

function fail(code: 'text_binding_scope_missing' | 'text_binding_scope_changed'): never {
  throw Object.assign(new Error('The immutable text execution binding is unavailable or changed.'), { code })
}

export const assertTextExecutionScope = (
  expected: TextExecutionScope | undefined,
  actual: TextExecutionScope | undefined,
): void => {
  if (!expected || !actual) fail('text_binding_scope_missing')
  if (
    expected.version !== actual.version ||
    expected.protocol !== actual.protocol ||
    expected.tokenParameter !== actual.tokenParameter ||
    expected.endpointRevision !== actual.endpointRevision ||
    expected.accountRevision !== actual.accountRevision ||
    expected.evidenceScope !== actual.evidenceScope
  )
    fail('text_binding_scope_changed')
}

/** Historical snapshots remain readable, but Main refuses to execute one without a frozen scope. */
export const parseTextExecutionScope = (value: unknown): TextExecutionScope | undefined => {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('text_binding_scope_missing')
  const item = value as Record<string, unknown>
  if (
    Object.keys(item).sort().join(',') !==
      'accountRevision,endpointRevision,evidenceScope,protocol,tokenParameter,version' ||
    item.version !== 1 ||
    !['chat-completions', 'responses', 'anthropic-messages', 'gemini-generate-content', 'dashscope-generation'].includes(item.protocol as string) ||
    !(item.protocol === 'responses' ? ['max_output_tokens'] : ['max_tokens', 'max_completion_tokens']).includes(
      item.tokenParameter as string,
    ) ||
    ['endpointRevision', 'accountRevision', 'evidenceScope'].some(
      (key) => typeof item[key] !== 'string' || !/^[a-f0-9]{64}$/u.test(item[key] as string),
    )
  )
    return fail('text_binding_scope_missing')
  return Object.freeze({ ...item }) as TextExecutionScope
}
