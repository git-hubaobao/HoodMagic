import { BrowserWindow, dialog } from 'electron'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import { registerWindowCloseGuard } from '../../security/ElectronWindowCloseBarrier'

/** Native dialogs remain owner-bound; media editing never owns a BrowserWindow. */
export function createMediaSessionOwnerHost(options: {
  isTrustedMain: WorkflowRuntimeSenderTrustPolicy
  hasUnsavedEdits(owner: number): boolean
  closeOwner(owner: number): void
  readLanguage(): Promise<'zh' | 'en'>
  unavailable(): never
}) {
  const observed = new Map<number, { window: BrowserWindow; closed: () => void; unguard: () => void }>()
  const windowFor = (id: number): BrowserWindow => {
    const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === id)
    if (!window || window.isDestroyed() || window.webContents.isDestroyed() ||
      !options.isTrustedMain({ sender: window.webContents, senderFrame: window.webContents.mainFrame })) return options.unavailable()
    if (!observed.has(id)) {
      const unguard = registerWindowCloseGuard(id, async () => {
        if (!options.hasUnsavedEdits(id)) return true
        const chinese = await options.readLanguage() === 'zh'
        // Recheck after preferences load: a pending save may have completed.
        if (!options.hasUnsavedEdits(id)) return true
        const decision = await dialog.showMessageBox(window, {
          type: 'question', title: 'HoodMagic',
          buttons: chinese ? ['继续编辑', '放弃未保存更改'] : ['Keep editing', 'Discard unsaved changes'],
          defaultId: 0, cancelId: 0,
          message: chinese
            ? '媒体编辑尚未保存。已保存草稿和已受理任务会保留，请先保存或明确放弃本次更改。'
            : 'Media edits are not saved. Saved drafts and accepted tasks are retained. Save or explicitly discard these edits.',
        })
        return decision.response === 1
      })
      const closed = () => { unguard(); observed.delete(id); options.closeOwner(id) }
      observed.set(id, { window, closed, unguard })
      window.once('closed', closed)
    }
    return window
  }
  return {
    windowFor,
    publish(id: number, channel: string, value: unknown): void {
      // A closed owner receives no late receipts. Do not attach them to another window.
      const window = observed.get(id)?.window
      if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
      if (!options.isTrustedMain({ sender: window.webContents, senderFrame: window.webContents.mainFrame })) return
      window.webContents.send(channel, value)
    },
    dispose(): void {
      for (const { window, closed, unguard } of observed.values()) {
        window.removeListener('closed', closed); unguard()
      }
      observed.clear()
    },
  }
}
