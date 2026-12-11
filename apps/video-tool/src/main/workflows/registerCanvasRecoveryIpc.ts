import { BrowserWindow, dialog, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { atomicWriteJson } from '../persistence/atomicJson'
import { withWindowCloseDecision } from '../security/ElectronWindowCloseBarrier'
import { CanvasLeaveService } from './CanvasLeaveService'
import type { CanvasRecoveryCheckpoint, CanvasRecoveryConfirmation, CanvasRecoveryReceipt } from '../../shared/ipc/canvasRecovery'
import { CanvasRecoveryRepository, validateCanvasRecoveryCheckpoint } from './CanvasRecoveryRepository'

export function registerCanvasRecoveryIpc(repository: CanvasRecoveryRepository): void {
  const owningWindow = (event: Electron.IpcMainInvokeEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || event.senderFrame !== event.sender.mainFrame) throw new Error('Recovery requires the owning main frame.')
    return window
  }
  ipcMain.handle('video-tool:canvas-recovery:prepare-leave', (event, value: CanvasRecoveryCheckpoint) => {
    const window = owningWindow(event)
    return withWindowCloseDecision(window, () => new CanvasLeaveService(repository, {
      prompt: async (retained) => {
        const choices = retained ? ['stay', 'retain', 'export', 'discard'] as const : ['stay', 'export', 'discard'] as const
        const result = await dialog.showMessageBox(window, {
          type: 'warning', title: 'HoodMagic', defaultId: 0, cancelId: 0,
          message: retained ? '画板尚未保存，恢复副本已保留。\nCanvas is unsaved; a recovery copy is available.' : '画板和恢复副本均未能保存。\nNeither the Canvas nor its recovery copy could be saved.',
          detail: '重新进入时默认使用当前已保存的画板，保留的副本不会自动恢复。导出仅包含画板草稿和素材引用，不是包含媒体的可移植工程。放弃只移除此编辑会话的恢复副本，不改变已保存画板或素材。\nReopening uses the saved Canvas; retained copies are not automatically restored. Export contains the draft and references, not media. Discard affects only this editing session.',
          buttons: retained ? ['继续编辑 / Stay', '保留副本并离开 / Keep copy and leave', '导出副本并离开 / Export and leave', '放弃本次修改 / Discard edits'] : ['继续编辑 / Stay', '导出副本并离开 / Export and leave', '放弃本次修改 / Discard edits'],
        })
        return choices[result.response] ?? 'stay'
      },
      exportDraft: async (request) => {
        const target = await dialog.showSaveDialog(window, { title: '导出画板恢复副本 / Export recovery copy', defaultPath: 'HoodMagic-canvas-recovery.json', filters: [{ name: 'Canvas recovery', extensions: ['json'] }] })
        if (target.canceled || !target.filePath) return false
        await atomicWriteJson(target.filePath, { format: 'hoodmagic-canvas-recovery-v1', checkpoint: request })
        return true
      },
    }).prepare(value))
  })
  ipcMain.handle('video-tool:canvas-recovery:import', async (event, workflowId: string) => {
    const window = owningWindow(event)
    if (typeof workflowId !== 'string' || workflowId.length > 512) throw new TypeError('Invalid workflow identity.')
    return withWindowCloseDecision(window, async () => {
      const selected = await dialog.showOpenDialog(window, { title: '导入此画板的恢复副本 / Import recovery copy', properties: ['openFile'], filters: [{ name: 'Canvas recovery', extensions: ['json'] }] })
      const path = selected.filePaths[0]
      if (selected.canceled || !path) return false
      const info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024) throw new Error('Invalid recovery file.')
      const value = JSON.parse(await readFile(path, 'utf8')) as { format?: unknown; checkpoint?: CanvasRecoveryCheckpoint }
      if (value?.format !== 'hoodmagic-canvas-recovery-v1' || !value.checkpoint) throw new Error('Invalid recovery format.')
      validateCanvasRecoveryCheckpoint(value.checkpoint)
      if (value.checkpoint.workflow.id !== workflowId) throw new Error('This recovery copy belongs to another Canvas.')
      await repository.checkpoint({ ...value.checkpoint, sessionId: `import:${randomUUID()}`, draftRevision: 1 })
      return true
    })
  })
  ipcMain.handle('video-tool:canvas-recovery:checkpoint', (_event, value: CanvasRecoveryCheckpoint) => repository.checkpoint(value))
  ipcMain.handle('video-tool:canvas-recovery:list', (_event, workflowId: string) => {
    if (typeof workflowId !== 'string' || workflowId.length > 512) throw new TypeError('Invalid workflow identity.')
    return repository.list(workflowId)
  })
  ipcMain.handle('video-tool:canvas-recovery:confirm', (_event, value: CanvasRecoveryConfirmation) => repository.confirm(value))
  ipcMain.handle('video-tool:canvas-recovery:discard', (_event, value: CanvasRecoveryReceipt & { confirmation: 'discard-recovery-copy' }) => repository.discard(value))
  ipcMain.handle('video-tool:canvas-recovery:prepare-restore', (_event, value: CanvasRecoveryReceipt) => repository.prepareRestore(value))
}
