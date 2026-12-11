import type { CanvasVideoMaterialMentionFailureCode } from '../../shared/ipc/canvasMaterialMention'

export class CanvasVideoMaterialMentionError extends Error {
  constructor(readonly code: CanvasVideoMaterialMentionFailureCode) {
    super(code)
    this.name = 'CanvasVideoMaterialMentionError'
  }
}
