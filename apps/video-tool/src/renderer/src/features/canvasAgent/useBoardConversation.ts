import { useEffect, useState } from 'react'
import type { CreativeApi, CreativeTask } from '../../../../shared/creative/contracts'
import { request } from './canvasAgentScope'

/** Private home conversations are intentionally absent from the project sidebar. */
export function useBoardConversation(api: CreativeApi | undefined, boardId: string | undefined) {
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ boardId: string; task?: CreativeTask }>()
  useEffect(() => {
    setResult(undefined)
    if (!api || !boardId) return
    let current = true
    void request(api, { type: 'openCanvasAgent', boardId }).then(value => {
      const task = value as CreativeTask
      if (task?.kind !== 'task' || task.value?.workspaceItemId !== boardId || task.value.taskKind !== 'canvas' ||
        task.value.phase !== 'committed' || !task.projectId || !task.value.sessionId) throw new Error('Invalid board owner.')
      if (current) setResult({ boardId, task })
    }).catch(() => { if (current) setResult({ boardId }) })
    return () => { current = false }
  }, [api, boardId, attempt])
  const match = result && result.boardId === boardId ? result : undefined
  return { task: match?.task, state: match ? 'error' as const : 'loading' as const, retry: () => retry(n => n + 1) }
}
