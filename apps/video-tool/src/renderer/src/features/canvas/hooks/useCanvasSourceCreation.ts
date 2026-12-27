import { useCallback, useRef } from 'react'
import { isCanvasCommandCapacityDisabled, type CanvasPoint } from '../../../workflow/canvasCommandModel'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import type { CanvasSurfaceFoundation } from './useCanvasSurfaceFoundation'

/** Create the original only. The board owns the undoable add_nodes command and its placement. */
export function useCanvasSourceCreation(plugin: 'director' | 'photocraft', props: CanvasSurfaceProps,
  foundation: CanvasSurfaceFoundation, commit: CommitCanvasDocument) {
  const photo = plugin === 'photocraft'
  const pending = useRef<{ workflowId: string; operationId: string; title: string; busy: boolean } | undefined>(undefined)
  return useCallback(async (position: CanvasPoint) => {
    const { historyRef, mountedRef, persistenceRef, reloadingRef, selectionInFlightRef } = foundation
    const { id: workflowId, projectId } = historyRef.current.present
    const current = () => mountedRef.current && historyRef.current.present.id === workflowId &&
      historyRef.current.present.projectId === projectId && !reloadingRef.current
    const writable = () => current() && !selectionInFlightRef.current && persistenceRef.current.status !== 'conflict' &&
      !isCanvasCommandCapacityDisabled(historyRef.current.present, { type: photo ? 'create-photocraft' : 'create-director', position })
    if (!writable()) return
    const zh = foundation.languageRef.current === 'zh'
    if (pending.current?.workflowId !== workflowId) {
      const title = photo ? (zh ? '新建图片' : 'New image') : (zh ? '新场景' : 'New scene')
      pending.current = { workflowId, operationId: crypto.randomUUID(), title, busy: false }
    }
    const request = pending.current
    if (request.busy) return
    request.busy = true
    try {
      // Canvas export uses the native shot and camera renderer, which requires a scene without a desk project.
      const input = { operationId: request.operationId, title: request.title }
      const original = photo ? await props.api.photoEditor.create(input) : await props.api.createDirectorScene(input)
      if (!current() || pending.current !== request) return
      const workflow = historyRef.current.present
      const node = {
        id: 'draft-' + plugin + '-' + request.operationId, type: photo ? 'photocraft_source' as const : 'director_stage' as const, position,
        data: { documentId: original.id, label: 'content' in original ? original.content.title : original.title, sourceRevision: original.revision },
      }
      if (!writable() || !commit({ ...workflow, nodes: [...workflow.nodes, node] }, [{ type: 'add_nodes', nodes: [node] }])) {
        props.onError(zh ? '原作已保存，请检查画板状态后再次添加。' : 'Original saved. Check the board and try adding it again.')
        return
      }
      pending.current = undefined
    } catch {
      if (current()) props.onError(photo
        ? zh ? '图片编辑节点创建未完成，请检查本地图片编辑器，再次添加可恢复原操作。' : 'Check the image editor and add again to resume.'
        : zh ? '导演台节点创建未完成，再次添加将恢复原操作。' : 'Director creation incomplete. Add again to resume.')
    } finally {
      request.busy = false
    }
  }, [props, foundation, commit, photo, plugin])
}
