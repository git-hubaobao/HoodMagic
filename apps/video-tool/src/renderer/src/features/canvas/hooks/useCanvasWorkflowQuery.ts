import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ProviderRuntimeCatalogPublicDto, VideoToolApi } from '../../../../../shared/video'
import { getCopy, rendererErrorMessage } from '../../../i18n'
import { CanvasQueryClient, loadCanvasWorkflow } from '../../../workflow/canvasWorkflowLoader'

type LoadedCanvasWorkflow = Readonly<{
  attempt: number
  itemId: string
  workflow: WorkflowDocument
}>

type CanvasLoadingError = Readonly<{
  attempt: number
  itemId: string
  error: unknown
}>

type UseCanvasWorkflowQueryOptions = Readonly<{
  api: VideoToolApi
  itemId: string
  language: InterfaceLanguage
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  onError: (message: string) => void
  captureErrorDismissal?: (resolvedMessages?: readonly string[]) => () => void
}>

export const useCanvasWorkflowQuery = ({
  api,
  itemId,
  language,
  providerRuntimeCatalog,
  onError,
  captureErrorDismissal,
}: UseCanvasWorkflowQueryOptions) => {
  const [loadedWorkflow, setLoadedWorkflow] = useState<LoadedCanvasWorkflow>()
  const [canvasLoadingError, setCanvasLoadingError] = useState<CanvasLoadingError>()
  const [loadAttempt, setLoadAttempt] = useState(0)
  const feedback = useRef({ language, onError, captureErrorDismissal })
  feedback.current = { language, onError, captureErrorDismissal }
  const catalog = useRef(providerRuntimeCatalog)
  catalog.current = providerRuntimeCatalog
  const queryClient = useMemo(() => new CanvasQueryClient(api), [api])
  const workflow =
    loadedWorkflow?.itemId === itemId && loadedWorkflow.attempt === loadAttempt ? loadedWorkflow.workflow : undefined
  const loadingError =
    canvasLoadingError?.itemId === itemId && canvasLoadingError.attempt === loadAttempt
      ? rendererErrorMessage(canvasLoadingError.error, language, 'canvas.load')
      : undefined

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const dismissResolvedError = feedback.current.captureErrorDismissal?.(
      (['zh', 'en'] as const).map((currentLanguage) => getCopy(currentLanguage).canvas.unavailable),
    )
    setLoadedWorkflow(undefined)
    setCanvasLoadingError(undefined)
    void loadCanvasWorkflow({
      api,
      itemId,
      providerRuntimeCatalog: catalog.current,
      isCurrent: () => !cancelled,
      queryClient,
      signal: controller.signal,
    })
      .then((loaded) => {
        if (!cancelled && loaded) {
          setLoadedWorkflow({ attempt: loadAttempt, itemId, workflow: loaded })
          dismissResolvedError?.()
        }
      })
      .catch((error) => {
        if (cancelled) return
        console.warn('[magic-canvas] load failed', error)
        const message = rendererErrorMessage(error, feedback.current.language, 'canvas.load')
        setCanvasLoadingError({ attempt: loadAttempt, itemId, error })
        feedback.current.onError(message)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
    // Document identity and explicit retries own loading. Locale, feedback and
    // model catalog updates must not tear down a live Canvas editor.
  }, [api, itemId, loadAttempt, queryClient])

  const retry = useCallback((): void => setLoadAttempt((attempt) => attempt + 1), [])

  return {
    loadingError,
    queryClient,
    retry,
    workflow,
  }
}
