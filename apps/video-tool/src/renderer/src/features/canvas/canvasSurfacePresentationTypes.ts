import type { CanvasSurfaceScopes } from './canvasSurfaceScopes'
import type { CanvasSurfaceProps } from './canvasSurfaceTypes'
import type { CanvasSurfaceAssetActions } from './hooks/useCanvasSurfaceAssetActions'
import type { CanvasSurfaceGraphActions } from './hooks/useCanvasSurfaceGraphActions'
import type { CanvasSurfaceRunActions } from './hooks/useCanvasSurfaceRunActions'

export type CanvasSurfacePresentationOptions = Readonly<{
  assetActions: CanvasSurfaceAssetActions
  graphActions: CanvasSurfaceGraphActions
  props: CanvasSurfaceProps
  runActions: CanvasSurfaceRunActions
  scopes: CanvasSurfaceScopes
}>
