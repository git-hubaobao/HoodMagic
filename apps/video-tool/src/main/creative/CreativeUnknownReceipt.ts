/** Discover the original Main submission identities in authoritative run views.
 * A read/list operation is not a second unknown submission. */
export function unknownSubmissionCommands(value: unknown, depth = 0): readonly string[] {
  if (depth > 20 || !value || typeof value !== 'object') return []
  if (Array.isArray(value)) return [...new Set(value.slice(0, 1000).flatMap(item => unknownSubmissionCommands(item, depth + 1)))]
  const record = value as Record<string, unknown>
  const unknown = record.unknown === true || ['submission_unknown', 'cancel_unknown', 'cancel_outcome_unknown', 'interrupted'].includes(String(record.status ?? record.state))
  return [...new Set([
    ...(unknown && typeof record.commandId === 'string' ? [record.commandId] : []),
    ...Object.values(record).flatMap(item => unknownSubmissionCommands(item, depth + 1)),
  ])]
}
