import type { CanvasSurfaceScopes } from './canvasSurfaceScopes'
import type { CanvasSurfaceAssetActions } from './hooks/useCanvasSurfaceAssetActions'
import type { CanvasSurfaceGraphActions } from './hooks/useCanvasSurfaceGraphActions'
import type { CanvasSurfacePresentation } from './hooks/useCanvasSurfacePresentation'
import type { CanvasSurfaceRunActions } from './hooks/useCanvasSurfaceRunActions'

export type CanvasSurfaceViewController = CanvasSurfaceScopes &
  Readonly<{
    assetActions: CanvasSurfaceAssetActions
    graphActions: CanvasSurfaceGraphActions
    presentation: CanvasSurfacePresentation
    runActions: CanvasSurfaceRunActions
  }>
