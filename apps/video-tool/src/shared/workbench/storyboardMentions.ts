import { encodeWorkflowMaterialMention, parseWorkflowMaterialMentions } from '@hoodmagic/video-core'

const PREFIX = 'direct:storyboard-'
/** Stable slot identity, never a displayed column name or reference ordinal. */
export const storyboardMentionBindingId = (slotId: string): string => PREFIX + slotId
export const storyboardMentionMarker = (slotId: string): string =>
  encodeWorkflowMaterialMention(storyboardMentionBindingId(slotId))
export function remapStoryboardMentionBindingId(
  bindingId: string,
  slots: Readonly<Record<string, string>>,
  preserveUnmapped = false,
): string {
  if (!bindingId.startsWith(PREFIX)) return bindingId
  const mapped = slots[bindingId.slice(PREFIX.length)]
  if (!mapped && preserveUnmapped) return bindingId
  if (!mapped) throw new Error('Missing storyboard mention slot identity.')
  return storyboardMentionBindingId(mapped)
}
export function remapStoryboardMentions(text: string, slots: Readonly<Record<string, string>>, preserveUnmapped = false): string {
  return parseWorkflowMaterialMentions(text).map((segment) =>
    segment.type === 'text' ? segment.text :
      encodeWorkflowMaterialMention(remapStoryboardMentionBindingId(segment.bindingId, slots, preserveUnmapped)),
  ).join('')
}
