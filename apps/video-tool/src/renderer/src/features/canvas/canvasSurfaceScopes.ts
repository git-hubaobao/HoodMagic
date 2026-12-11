import type { CanvasSurfaceDocumentView } from './hooks/useCanvasSurfaceDocumentView'
import type { CanvasSurfaceFoundation } from './hooks/useCanvasSurfaceFoundation'
import type { CanvasSurfaceRuntimeModel } from './hooks/useCanvasSurfaceRuntimeModel'

export type CanvasSurfaceScopes = Readonly<{
  documentView: CanvasSurfaceDocumentView
  foundation: CanvasSurfaceFoundation
  runtimeModel: CanvasSurfaceRuntimeModel
}>
