import { type JSX, useEffect, useId, useState } from 'react'
import { NotificationCard, NotificationHost } from '../../app/NotificationHost'

import { AssetReferenceDialog } from './AssetReferenceDialog'
import { GenerationComposerDock } from './GenerationComposerDock'
import { GenerationTimelinePane } from './GenerationTimelinePane'
import type { GenerateViewController } from './useGenerateViewController'

export function GenerateViewLayout({ controller }: Readonly<{ controller: GenerateViewController }>): JSX.Element {
  const { errorMessage, mediaKind, toastMessage } = controller

  return (
    <div className="dream-generate-shell">
      <GenerationTimelinePane controller={controller} />
      <GenerationFeedback toastMessage={toastMessage} errorMessage={errorMessage} language={controller.language}
        workspaceItemId={controller.workspaceItemId} onDismissError={controller.onDismissError} />
      <GenerationComposerDock controller={controller} />
      {mediaKind === 'video' ? <AssetReferenceDialog controller={controller} /> : null}
    </div>
  )
}

/** Legacy standalone Chat callers share the same visible lifetime and owner as
 * the App notification path. The App itself passes empty feedback props. */
export function GenerationFeedback({ toastMessage, errorMessage, language, workspaceItemId, onDismissError }: Readonly<{
  toastMessage?: string | undefined; errorMessage?: string | undefined; language: 'zh' | 'en'; workspaceItemId: string
  onDismissError?: (() => void) | undefined
}>) {
  const sessionId = useId()
  const [dismissedToast, setDismissedToast] = useState<string>()
  const [dismissedError, setDismissedError] = useState<string>()
  useEffect(() => { setDismissedToast(undefined) }, [toastMessage])
  useEffect(() => { setDismissedError(undefined) }, [errorMessage])
  if (!toastMessage && !errorMessage) return null
  const closeLabel = language === 'zh' ? '关闭提示' : 'Dismiss notification'
  return <div className="generate-feedback-region"><NotificationHost source={{ kind: 'workspace', itemId: workspaceItemId, sessionId }}>
    {toastMessage && dismissedToast !== toastMessage ? <NotificationCard message={toastMessage} kind="info" closeLabel={closeLabel}
      announcementId={`${sessionId}:toast:${toastMessage}`} onDismiss={() => setDismissedToast(toastMessage)} /> : null}
    {errorMessage && dismissedError !== errorMessage ? <NotificationCard message={errorMessage} kind="error" closeLabel={closeLabel}
      announcementId={`${sessionId}:error:${errorMessage}`} onDismiss={() => { setDismissedError(errorMessage); onDismissError?.() }} /> : null}
  </NotificationHost></div>
}
