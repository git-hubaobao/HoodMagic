import {
  CHAT_RESULT_CANVAS_FAILURE_CODES,
  type ChatResultCanvasTransferApi,
  ChatResultCanvasTransferError,
  type ChatResultCanvasTransferReply,
  type ChatResultCanvasTransferredEvent,
  CHAT_RESULT_CANVAS_TRANSFER_CHANNELS as channels,
} from '../shared/ipc/chatResultCanvasTransfer'
import {
  parseAddChatResultToCanvasRequest,
  parseConvertChatResultCanvasNodeRequest,
  parseLegacyChatResultTarget,
  transferIdentity,
} from '../shared/ipc/chatResultCanvasTransferValidation'

type Ipc = Readonly<{
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: (...args: unknown[]) => void): unknown
  removeListener(channel: string, listener: (...args: unknown[]) => void): unknown
}>

export function createChatResultCanvasTransferApi(ipc: Ipc): ChatResultCanvasTransferApi {
  const invoke = async <T>(channel: string, value: unknown): Promise<T> => {
    const result = (await ipc.invoke(channel, value)) as ChatResultCanvasTransferReply<T>
    if (!result || typeof result !== 'object' || typeof result.ok !== 'boolean')
      throw new ChatResultCanvasTransferError('transfer_reply_invalid')
    if (!result.ok) {
      if (
        !result.error ||
        typeof result.error.code !== 'string' ||
        !CHAT_RESULT_CANVAS_FAILURE_CODES.has(result.error.code) ||
        typeof result.error.retryable !== 'boolean'
      )
        throw new ChatResultCanvasTransferError('transfer_reply_invalid')
      throw new ChatResultCanvasTransferError(result.error.code, result.error.retryable)
    }
    return result.value
  }
  const api: ChatResultCanvasTransferApi = {
    listChatResultCanvasTargets: () => invoke(channels.targets, null),
    addChatResultToCanvas: (request) => invoke(channels.add, parseAddChatResultToCanvasRequest(request)),
    getChatResultCanvasTransferReceipt: (operationId) => invoke(channels.receipt, transferIdentity(operationId)),
    getChatResultCanvasLegacySource: (request) => invoke(channels.legacySource, parseLegacyChatResultTarget(request)),
    convertChatResultCanvasNode: (request) =>
      invoke(channels.convert, parseConvertChatResultCanvasNodeRequest(request)),
    onChatResultCanvasTransferred: (callback) => {
      if (typeof callback !== 'function') throw new TypeError('A transfer listener is required.')
      let live = true
      const listener = (_event: unknown, value: unknown) => {
        if (
          live &&
          value &&
          typeof value === 'object' &&
          'receipt' in value &&
          'workflow' in value &&
          'beforeWorkflow' in value
        )
          callback(value as ChatResultCanvasTransferredEvent)
      }
      ipc.on(channels.transferred, listener)
      return () => {
        if (!live) return
        live = false
        ipc.removeListener(channels.transferred, listener)
      }
    },
  }
  return Object.freeze(api)
}
