import type { IpcMain, IpcMainInvokeEvent } from 'electron'

// IPC handlers are security boundaries. Install this once, before any
// application handler is registered, so every existing and future handler
// gets the same main-frame/origin authorization check.
export const installTrustedRendererIpcHandlers = (
  ipcMain: Pick<IpcMain, 'handle'>,
  isTrustedSender: (event: IpcMainInvokeEvent, channel: string) => boolean,
): void => {
  const registerHandler = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) =>
    registerHandler(channel, (event, ...args) => {
      if (!isTrustedSender(event, channel)) {
        throw new Error('IPC invocation was denied for an untrusted Renderer.')
      }
      return listener(event, ...args)
    })
}
