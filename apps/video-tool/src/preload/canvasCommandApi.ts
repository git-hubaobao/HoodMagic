import type { CanvasCommandEnvelope } from '@hoodmagic/video-core'
import { CANVAS_COMMAND_IPC_CHANNEL, type CanvasCommandIpcResponse } from '../shared/ipc/canvasCommands'

/** IPC interruption never establishes that a graph was rejected. */
export async function invokeCanvasCommand(
  invoke: (channel: string, command: CanvasCommandEnvelope) => Promise<unknown>,
  command: CanvasCommandEnvelope,
): Promise<CanvasCommandIpcResponse> {
  try {
    const response = await invoke(CANVAS_COMMAND_IPC_CHANNEL, command)
    if (!response || typeof response !== 'object' || !('ok' in response))
      return { ok: false, unknown: { code: 'canvas_outcome_unknown' } }
    return response as CanvasCommandIpcResponse
  } catch {
    return { ok: false, unknown: { code: 'canvas_outcome_unknown' } }
  }
}
