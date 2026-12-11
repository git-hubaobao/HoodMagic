import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import type { VideoToolApi } from '../../../../shared/video'
import type { BindAndAdoptCanvasAssetCommand } from '../../../../shared/ipc/canvasNodeGeneration'
import { createCanvasRunCommandId } from '../../workflow/canvasWorkflowLoader'

type Api = Pick<VideoToolApi, 'prepareDirectorCanvasAsset' | 'bindAndAdoptCanvasAsset' | 'getWorkflowForCanvasItem'>

/** A picker owns one captured destination. An unknown reply retains its original command identity. */
export function createDirectorNodeBodyImport(api: Api, workflow: WorkflowDocument, node: WorkflowNode, isCurrent: () => boolean, zh: boolean) {
  let pending: { exportId: string; command: BindAndAdoptCanvasAssetCommand } | undefined
  return async (exportId: string): Promise<boolean> => {
    if (!isCurrent()) return false
    if (pending && pending.exportId !== exportId)
      throw Error(zh ? '上次采用结果尚未确认，请重试同一素材。' : 'The previous import is unconfirmed. Retry the same source.')
    if (!pending) {
      const prepared = await api.prepareDirectorCanvasAsset(exportId)
      if (!isCurrent()) return false
      const existingAssetId = 'assetId' in node.data ? node.data.assetId : 'sourceAsset' in node.data ? node.data.sourceAsset?.assetId : undefined
      pending = { exportId, command: {
        commandId: `canvas-material:${createCanvasRunCommandId()}`, workflowId: workflow.id, nodeId: node.id,
        expectedWorkflowRevision: workflow.revision, assetId: prepared.assetId,
        ...(existingAssetId ? { expectedExistingAssetId: existingAssetId } : {}),
      } }
    }
    const operation = pending, command = operation.command
    const unknown = () => Error(zh ? '采用结果尚未确认，请重试同一素材查询原操作。' : 'Import is unconfirmed. Retry the same source to query the original operation.')
    const result = await api.bindAndAdoptCanvasAsset(command).catch(async () => {
      const recovered = await api.getWorkflowForCanvasItem(workflow.projectId).catch(() => undefined)
      const receipt = recovered?.id === workflow.id && recovered.appliedCanvasCommands?.find(item => item.commandId === command.commandId)
      const bound = recovered?.nodes.find(item => item.id === node.id)
      if (receipt && bound && 'assetId' in bound.data && bound.data.assetId === command.assetId)
        return { ok: true as const, workflowId: recovered!.id, workflowRevision: recovered!.revision, nodeId: node.id, assetId: command.assetId }
      throw unknown()
    })
    if (!result.ok) {
      pending = undefined
      throw Error(result.code === 'workflow_revision_conflict' || result.code === 'asset_binding_conflict'
        ? zh ? '节点或画板已变化，请重新打开上传菜单。' : 'The node or Canvas changed. Reopen the upload menu.'
        : zh ? '该素材无法填入当前节点，原正文已保留。' : 'This source cannot be adopted. Existing content was preserved.')
    }
    if (result.workflowId !== command.workflowId || result.nodeId !== command.nodeId || result.assetId !== command.assetId) throw unknown()
    pending = undefined
    return true
  }
}
