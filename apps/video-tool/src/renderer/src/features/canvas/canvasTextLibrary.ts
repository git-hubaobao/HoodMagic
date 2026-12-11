import type { AssetItem } from '@hoodmagic/video-core'

import type { TextLibraryItemSummary } from '../../../../shared/video'
import type { CanvasAssetFilter } from '../../workflow/canvasModel'

export type CanvasLibraryFilter = CanvasAssetFilter | 'Text'

export type CanvasLibraryItem =
  | Readonly<{ kind: 'asset'; asset: AssetItem }>
  | Readonly<{ kind: 'text'; text: TextLibraryItemSummary }>
  | Readonly<{ kind: 'library'; item: import('../library/librarySelectionCatalog').LibrarySelectionItem; cachedAsset?: AssetItem | undefined }>

export const CANVAS_LIBRARY_FILTERS = [
  'All',
  'Image',
  'Video',
  'Audio',
  'Text',
] as const satisfies readonly CanvasLibraryFilter[]
