import type { LocaleShape } from '../localeSchema'
import { enCanvasCopy as enCanvasCatalogCopy, zhCanvasCopy as zhCanvasCatalogCopy } from './canvas/catalog'
import { enCanvasInspectorCopy, zhCanvasInspectorCopy } from './canvas/inspector'

export const zhCanvasCopy = {
  ...zhCanvasCatalogCopy,
  ...zhCanvasInspectorCopy,
} as const

export const enCanvasCopy = {
  ...enCanvasCatalogCopy,
  ...enCanvasInspectorCopy,
} satisfies LocaleShape<typeof zhCanvasCopy>
