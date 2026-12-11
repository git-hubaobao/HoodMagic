import { dialog, ipcMain } from 'electron'
import type { CanvasLocalMediaReceipt } from '../../shared/ipc/canvasLocalMedia'
import { exportWorkbenchOriginal } from '../workbench/library/WorkbenchOriginalExport'
import { readPublishedSequenceInstance } from '../workbench/templates/readPublishedSequenceInstance'
import type { CanvasLocalMediaService } from '../workflows/CanvasLocalMediaService'
import { registerWorkflowInstanceIpc } from '../workflows/registerWorkflowInstanceIpc'
import { canvasLocalMediaGateway } from '../workflows/CanvasLocalMediaGateway'
import { WorkflowInstanceRunner } from '../workflows/WorkflowInstanceRunner'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import { resolveNativeSequenceMediaSource } from '../videos/NativeSequenceVideoProbe'
import type { MainCoreRuntime } from './MainCoreRuntime'

export function registerMainWorkflowInstance(core: MainCoreRuntime, repository: WorkflowRepository, media: CanvasLocalMediaService,
  trusted: WorkflowRuntimeSenderTrustPolicy) {
  const store = core.getGenerationStorageRuntime().workbenchStore
  if (!store) throw new Error('workflow_instance_storage_unavailable')
  const dataDirectory = core.getVideoToolDataDir()
  const readData = () => core.getVideoToolDataStore().readStrict()
  const runner = new WorkflowInstanceRunner({ dataDirectory, media, avMedia: media,
    readWorkflow: id => repository.getWorkflow(id),
    applyCanvasCommand: command => repository.applyCanvasCommand(command),
    resolveTemplateMedia: async (workflow, nodeId) => {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      const data = await readData()
      return resolveNativeSequenceMediaSource(workflow, { workflowId: workflow.id, nodeId }, {
        managed: library.managed, findAsset: async id => data.assetCache.items.find(asset => asset.id === id),
      })
    },
    resolveInstance: id => readPublishedSequenceInstance({ dataDirectory, store, readData }, id),
    assertOwner: async instance => {
      const data = await readData()
      if (!data.workspaceItems.some(item => item.id === instance.workspaceItemId && item.kind === 'canvas' && item.workflowOwnerId === instance.workspaceItemId) ||
          !data.workspaceImportReceipts?.some(receipt => receipt.operationId === instance.instanceId && receipt.workflowId === instance.workflowId && receipt.workspaceItemId === instance.workspaceItemId))
        throw new Error('workflow_instance_owner_unavailable')
    },
  })
  const exportFilm = async (run: { name: string; receipt?: CanvasLocalMediaReceipt }, authorize: () => Promise<void>) => {
    const artifact = run.receipt?.artifacts?.find(item => item.role === 'video')
    if (!artifact || !/^[0-9a-f]{64}\.mp4$/u.test(artifact.contentId)) throw new Error('workflow_instance_render_unavailable')
    const library = core.getWorkbenchLibraryService()
    await library.initialize()
    const { content, filePath } = await library.managed.resolve(artifact.contentId)
    const stem = run.name.replace(/[<>:"/\\|?*]/gu, '_').replace(/\.mp4$/iu, '').replace(/[ .]+$/u, '').slice(0, 160)
    const name = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(stem) ? `_${stem}` : stem || 'film'
    await authorize()
    const selected = await dialog.showSaveDialog({ title: '导出成片 / Export film', defaultPath: `${name}.mp4`,
      filters: [{ name: 'MP4', extensions: ['mp4'] }], properties: ['showOverwriteConfirmation', 'createDirectory'] })
    if (selected.canceled || !selected.filePath) return { cancelled: true }
    await authorize()
    await exportWorkbenchOriginal({ dataDirectory, targetPath: selected.filePath,
      source: { filePath, expectedBytes: content.sizeBytes, expectedHash: content.sha256 },
      fetchImpl: async () => { throw new Error('workflow_instance_export_local_only') } })
    return { cancelled: false }
  }
  const registration = registerWorkflowInstanceIpc(ipcMain, runner, trusted, exportFilm)
  return { ...registration, canvasLocalMedia: canvasLocalMediaGateway(dataDirectory, media, runner, exportFilm) }
}
