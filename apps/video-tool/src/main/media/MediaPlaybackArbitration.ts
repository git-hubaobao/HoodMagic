import { BrowserWindow } from 'electron'
import { CANVAS_MEDIA_WINDOW_CHANNELS as Canvas } from '../../shared/ipc/canvasMediaWindow'
import { isDirectorRenderWebContents } from '../workbench/director/DirectorFrameProtocol'

/**
 * Display-only arbitration after each surface's own sender/intent checks.
 * No session, source, draft, task or generation state crosses this boundary.
 */
export function broadcastMediaPlayback(event: Readonly<{ playerId: string; webContentsId: number }>): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || window.webContents.isDestroyed() || isDirectorRenderWebContents(window.webContents.id)) continue
    window.webContents.send(Canvas.playbackChanged, event)
  }
}
