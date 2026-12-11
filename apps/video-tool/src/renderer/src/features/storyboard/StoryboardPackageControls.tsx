import { useEffect, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { type StoryboardLanguage, storyboardError, storyboardText } from './storyboardUi'
export function StoryboardPackageControls({
  api,
  language,
  onImported,
}: Readonly<{
  api: VideoToolApi
  language: StoryboardLanguage
  onImported?: ((bookIds: readonly string[]) => Promise<void>) | undefined
}>) {
  const t = storyboardText(language),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string>()
  const pending = useRef<(() => Promise<{ bookIds: readonly string[] } | undefined>) | undefined>(
      undefined,
    ),
    completedImport = useRef<readonly string[] | undefined>(undefined),
    gate = useRef(false),
    live = useRef(true)
  useEffect(() => {
    live.current = true
    const unregister = workspaceLeaveBarrier.register({
      id: 'storyboard-package:catalog',
      prepare: async () => {
        if (pending.current) throw new Error('storyboard_package_unconfirmed')
      },
    })
    return () => {
      live.current = false
      unregister()
    }
  }, [])
  const run = async () => {
    if (gate.current) return
    gate.current = true
    setBusy(true)
    setError(undefined)
    try {
      if (completedImport.current) {
        await onImported?.(completedImport.current)
        completedImport.current = undefined
        return
      }
      if (!pending.current) {
        const request = { commandId: crypto.randomUUID() }
        pending.current = () => api.importStoryboardPackage(request)
      }
      const receipt = await pending.current()
      pending.current = undefined
      if (receipt && 'bookIds' in receipt) {
        completedImport.current = receipt.bookIds
        await onImported?.(receipt.bookIds)
        completedImport.current = undefined
      }
    } catch (failure) {
      if (live.current) setError(storyboardError(failure, language))
    } finally {
      gate.current = false
      if (live.current) setBusy(false)
    }
  }
  return (
    <div className="storyboard-package-controls">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void run()
        }}
      >
        {completedImport.current
          ? t('打开已导入分镜本', 'Open imported storyboard')
          : pending.current
            ? t('恢复原文件操作', 'Recover file operation')
            : t('导入分镜本', 'Import storyboard')}
      </button>
      {error ? <span role="alert">{error}</span> : null}
    </div>
  )
}
