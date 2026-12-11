/** Authoritative ownership fields; never infer ownership from arbitrary text. */
export function creativeSessionOwners(value: Record<string, unknown>): readonly string[] {
  const scope = value.scope as Record<string, unknown> | undefined
  const authority = value.kind === 'template_save_preparation' ? value.authority as Record<string, unknown> | undefined : undefined
  return [value.sessionId, value.ownerSessionId, scope?.sessionId, authority?.sessionId].filter((id): id is string => typeof id === 'string')
}
