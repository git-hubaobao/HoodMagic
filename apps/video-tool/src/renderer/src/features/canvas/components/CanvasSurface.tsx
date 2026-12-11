import { CanvasStoryboardProvider } from '../storyboard/CanvasStoryboardContext'
import type { JSX } from 'react'
import { useCanvasGenerationSourceFocus } from '../../usage/useCanvasGenerationSourceFocus'

import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import { useCanvasEditProjectReturn } from '../hooks/useCanvasEditProjectReturn'
import { useCanvasSurfaceAssetActions } from '../hooks/useCanvasSurfaceAssetActions'
import { useCanvasSurfaceDocumentView } from '../hooks/useCanvasSurfaceDocumentView'
import { useCanvasSurfaceFoundation } from '../hooks/useCanvasSurfaceFoundation'
import { useCanvasSurfaceGraphActions } from '../hooks/useCanvasSurfaceGraphActions'
import { useCanvasSurfacePresentation } from '../hooks/useCanvasSurfacePresentation'
import { useCanvasSurfaceRunActions } from '../hooks/useCanvasSurfaceRunActions'
import { useCanvasSurfaceRuntimeModel } from '../hooks/useCanvasSurfaceRuntimeModel'
import { CanvasSurfaceView } from './CanvasSurfaceView'

export const CanvasSurface = (props: CanvasSurfaceProps): JSX.Element => {
  const foundation = useCanvasSurfaceFoundation(props)
  useCanvasGenerationSourceFocus(props, foundation)
  useCanvasEditProjectReturn(props, foundation)
  const documentView = useCanvasSurfaceDocumentView({ foundation, onError: props.onError })
  const runtimeModel = useCanvasSurfaceRuntimeModel({ documentView, foundation, props })
  const assetActions = useCanvasSurfaceAssetActions({
    props,
    scopes: { documentView, foundation, runtimeModel },
  })
  const runActions = useCanvasSurfaceRunActions({
    assetActions,
    props,
    scopes: { documentView, foundation, runtimeModel },
  })
  const graphActions = useCanvasSurfaceGraphActions({
    assetActions,
    props,
    runActions,
    scopes: { documentView, foundation, runtimeModel },
  })
  const presentation = useCanvasSurfacePresentation({
    assetActions,
    graphActions,
    props,
    runActions,
    scopes: { documentView, foundation, runtimeModel },
  })

  return (
    <CanvasStoryboardProvider props={props} foundation={foundation} commit={documentView.commitDocument} disabled={runtimeModel.mutationsDisabled}>
    <CanvasSurfaceView
      controller={{
        assetActions,
        documentView,
        foundation,
        graphActions,
        presentation,
        runActions,
        runtimeModel,
      }}
      props={props}
    />
    </CanvasStoryboardProvider>
  )
}
