import type { ChatResultSource } from '../../../../shared/ipc/chatResultCanvasTransfer'

/** Presentation is never sent to Main or used to reconstruct a generation recipe. */
export type ChatResultCanvasTransferIntent = Readonly<{
  source: ChatResultSource
  mediaKind: 'image' | 'video' | 'audio' | 'speech' | 'music' | 'video_to_sound' | 'text_to_sound'
  title: string
  previewUrl?: string
}>

export type AddChatResultToCanvasHandler = (intent: ChatResultCanvasTransferIntent) => void
export type CanvasTransferFailure = Readonly<{ code: string; retryable: boolean }>

export function readCanvasTransferFailure(error: unknown): CanvasTransferFailure {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return { code: error.code, retryable: !('retryable' in error) || error.retryable !== false }
  }
  return { code: 'transfer_outcome_unknown', retryable: true }
}
