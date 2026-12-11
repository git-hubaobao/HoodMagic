import { ReactFlowProvider } from '@xyflow/react'
import { RefreshCw } from 'lucide-react'
import type { JSX } from 'react'
import type { CanvasWorkbenchProps } from '../features/canvas/canvasSurfaceTypes'
import { CanvasSurface } from '../features/canvas/components/CanvasSurface'
import { useCanvasWorkflowQuery } from '../features/canvas/hooks/useCanvasWorkflowQuery'
import { getCopy } from '../i18n'

export type { CanvasWorkbenchProps } from '../features/canvas/canvasSurfaceTypes'
export type { CanvasAssetInsertion } from '../workflow/canvasWorkflowLoader'
export {
  bindCanvasAssetByStableId,
  canvasAssetTypeFromFile,
  createCanvasAssetInsertionCoordinator,
  insertCanvasAssetByStableId,
} from '../workflow/canvasWorkflowLoader'

export const CanvasWorkbench = (props: CanvasWorkbenchProps): JSX.Element => {
  const { api, itemId, settings, providerRuntimeCatalog, onError, captureErrorDismissal } = props
  const language = settings.interfaceLanguage
  const t = getCopy(language).canvas
  const { loadingError, queryClient, retry, workflow } = useCanvasWorkflowQuery({
    api,
    itemId,
    language,
    providerRuntimeCatalog,
    onError,
    ...(captureErrorDismissal ? { captureErrorDismissal } : {}),
  })

  return (
    <ReactFlowProvider>
      {workflow ? (
        <CanvasSurface {...props} key={workflow.id} initialWorkflow={workflow} queryClient={queryClient} />
      ) : loadingError ? (
        <div className="canvas-load-state" role="alert">
          <strong>{t.unavailable}</strong>
          <span>{loadingError}</span>
          <button onClick={retry} type="button">
            <RefreshCw aria-hidden="true" size={14} />
            <span>{t.retryLoad}</span>
          </button>
        </div>
      ) : (
        <div aria-busy="true" className="canvas-load-state">
          <RefreshCw aria-hidden="true" size={18} />
          <span>{t.loading}</span>
        </div>
      )}
    </ReactFlowProvider>
  )
}
