import type { GenerationInputReferenceSnapshot, GenerationPromptSnapshot } from './canvasGraphCompilerTypes'

/** Rejects prompt mention snapshots that cannot be bound to one compiled material reference. */
export const hasValidPromptMentionReferences = (
  prompt: GenerationPromptSnapshot,
  references: readonly GenerationInputReferenceSnapshot[],
): boolean => {
  if (prompt.mentions === undefined) return prompt.dialect === undefined
  if (prompt.dialect === 'unsupported') return false
  const mentionedBindings = new Set<string>()
  for (const mention of prompt.mentions) {
    if (mentionedBindings.has(mention.bindingId)) return false
    mentionedBindings.add(mention.bindingId)
    const matches = references.filter((reference) => reference.bindingId === mention.bindingId)
    if (matches.length !== 1) return false
    const reference = matches[0]
    if (!reference) return false
    if (
      reference.mediaKind !== mention.mediaKind ||
      reference.sourceNodeId !== mention.sourceNodeId ||
      reference.contentIdentity !== mention.contentIdentity ||
      reference.contentHash !== mention.contentHash ||
      reference.bindingMode !== mention.bindingMode
    ) {
      return false
    }
    const mediaReferences = references
      .filter((candidate) => candidate.mediaKind === mention.mediaKind)
      .sort((left, right) => left.order - right.order || (left.bindingId ?? '').localeCompare(right.bindingId ?? ''))
    if (mediaReferences.indexOf(reference) + 1 !== mention.ordinal) return false
  }
  return true
}
