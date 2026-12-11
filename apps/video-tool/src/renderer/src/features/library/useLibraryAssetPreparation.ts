import { useEffect, useRef } from 'react'
import type { AssetItem } from '@hoodmagic/video-core'
import type { VideoToolApi } from '../../../../shared/video'
import type { LibrarySelectionItem } from './librarySelectionCatalog'

/** Captures editor ownership before Main resolves an original; a newer choice cancels adoption. */
export function useLibraryAssetPreparation(options: Readonly<{
  api: Pick<VideoToolApi, 'prepareWorkbenchLibraryAsset'>
  capture(): Readonly<{ canSubmit(): boolean; ownsResult(): boolean }> | undefined
  onPrepared(asset: AssetItem, stillOwned: () => boolean): Promise<void>
  onError(error: unknown): void
}>) {
  const lifetime = useRef({ live: true, sequence: 0 })
  useEffect(() => { lifetime.current.live = true; return () => { lifetime.current.live = false; lifetime.current.sequence++ } }, [])
  return async (item: LibrarySelectionItem): Promise<void> => {
    const ownership = options.capture()
    if (!ownership) return
    const sequence = ++lifetime.current.sequence
    const current = () => lifetime.current.live && lifetime.current.sequence === sequence && ownership.ownsResult()
    try {
      const asset = await options.api.prepareWorkbenchLibraryAsset({ entryId: item.entry.id, placementId: item.placement.id, expectedEntryRevision: item.entry.revision, expectedPlacementRevision: item.placement.revision })
      if (current() && ownership.canSubmit()) await options.onPrepared(asset, current)
    } catch (error) { if (current()) options.onError(error) }
  }
}
