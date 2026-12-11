import type { CanvasSurfaceScopes } from './canvasSurfaceScopes'
import type { CanvasSurfaceProps } from './canvasSurfaceTypes'
import type { CanvasSurfaceAssetActions } from './hooks/useCanvasSurfaceAssetActions'

export type CanvasSurfaceRunActionsOptions = Readonly<{
  assetActions: CanvasSurfaceAssetActions
  props: CanvasSurfaceProps
  scopes: CanvasSurfaceScopes
}>
