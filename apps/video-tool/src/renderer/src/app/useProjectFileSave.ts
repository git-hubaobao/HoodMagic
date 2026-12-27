import { useEffect, useRef } from 'react'
import type { AppRuntimeState } from './AppRuntimeState'
import { navigateWorkspace } from './workspaceNavigation'
import { activeModalRoot } from '../hooks/modalBackground'

/** In file windows the leave barrier flushes each editor before the portable checkpoint. */
export function useProjectFileSave({ api, language, showToast, showError }: AppRuntimeState) {
  const saving = useRef(false)
  useEffect(() => {
    if (!api?.projectFileWindow) return
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's' || activeModalRoot(document)) return
      event.preventDefault()
      if (saving.current || event.repeat) return
      saving.current = true
      void navigateWorkspace(async () => {
        const { snapshot } = await api.creative({ type: 'snapshot' })
        const project = snapshot?.projects[0]
        if (!project || snapshot?.projects.length !== 1) throw new Error('Invalid project scope.')
        const operationId = crypto.randomUUID()
        const { result } = await api.creative({ type: 'saveProjectFile', projectId: project.id, operationId })
        if ((result as { operationId?: string } | undefined)?.operationId !== operationId) throw new Error('Checkpoint not confirmed.')
      }).then(() => showToast(language === 'zh' ? '工程文件已保存' : 'Project file saved'),
        failure => {
          const code = typeof failure?.code === 'string' && /^[a-z_]{3,80}$/.test(failure.code) ? failure.code : ''
          const message = language === 'zh' ? '未能确认工程文件已保存。请检查文件是否被占用或另存副本。' : 'Save not confirmed. Check the file or save a copy.'
          showError(code ? message + ' (' + code + ')' : message)
        })
        .finally(() => { saving.current = false })
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [api, language, showToast, showError])
}
