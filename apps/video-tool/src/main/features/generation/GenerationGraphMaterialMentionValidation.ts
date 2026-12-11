import type { GenerationInputSnapshot } from '@hoodmagic/video-core'

/**
 * Revalidates compiled, URL-free material mention identities against the full
 * graph snapshot kept on the run. Provider commands contain only compiled
 * prompt text and canonical media transport identities.
 */
export const materialMentionsMatchGraphSnapshot = (snapshot: GenerationInputSnapshot): boolean => {
  const mentions = snapshot.prompt.mentions ?? []
  if (mentions.length === 0) return snapshot.prompt.dialect === undefined
  const audio = snapshot.outputMediaKind === 'audio'
  if ((!audio && snapshot.outputMediaKind !== 'video') || snapshot.prompt.dialect === undefined) return false
  if (
    audio &&
    (snapshot.prompt.dialect !== 'ordered_audio_mentions' ||
      !['volcengine.seed-audio', 'bailian.qwen-audio'].includes(String(snapshot.configuration.adapterId)) ||
      snapshot.references.some((reference) => reference.mediaKind !== 'audio'))
  )
    return false
  const bindingIds = new Set<string>()
  return mentions.every((mention) => {
    if (bindingIds.has(mention.bindingId)) return false
    bindingIds.add(mention.bindingId)
    return snapshot.references.some(
      (reference, index) =>
        reference.bindingId === mention.bindingId &&
        reference.bindingMode === mention.bindingMode &&
        reference.sourceNodeId === mention.sourceNodeId &&
        reference.mediaKind === mention.mediaKind &&
        reference.contentIdentity === mention.contentIdentity &&
        reference.contentHash === mention.contentHash &&
        (!audio ||
          (mention.ordinal === index + 1 &&
            new RegExp(
              `@${snapshot.configuration.adapterId === 'bailian.qwen-audio' ? 'voice' : '音频'}${mention.ordinal}(?![0-9])`,
              'u',
            ).test(snapshot.prompt.text))),
    )
  })
}
