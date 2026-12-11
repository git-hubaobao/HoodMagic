import type { ProviderRuntimeCatalogPublicDto } from '../providerConfigurationV5Contracts'
import type { StoryboardCellDraft } from './storyboardContracts'

/** Legacy book/column choices are materialized once by migration, never inherited by new tasks. */
export function resolveStoryboardCellModelId(
  draft: Pick<StoryboardCellDraft, 'modelConfigId' | 'mode'>,
  mediaKind: 'text' | 'image' | 'video' | 'audio' | undefined,
  defaults: ProviderRuntimeCatalogPublicDto['defaults'],
): string | undefined {
  if (draft.modelConfigId !== undefined) return draft.modelConfigId
  if (!mediaKind) return undefined
  const intent = mediaKind === 'audio' && (draft.mode === 'speech' || draft.mode === 'music' || draft.mode === 'video_to_sound' || draft.mode === 'text_to_sound')
    ? draft.mode : mediaKind
  return defaults[intent]
}
