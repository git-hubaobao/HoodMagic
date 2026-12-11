import {
  CHAT_RESULT_CANVAS_FAILURE_CODES,
  type ChatResultCanvasTransferredEvent,
  CHAT_RESULT_CANVAS_TRANSFER_CHANNELS as channels,
} from '../../../shared/ipc/chatResultCanvasTransfer'
import { transferIdentity } from '../../../shared/ipc/chatResultCanvasTransferValidation'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import type { ChatResultCanvasTransferService } from './ChatResultCanvasTransferService'

type Event = Omit<Parameters<WorkflowRuntimeSenderTrustPolicy>[0], 'senderFrame'> & {
  senderFrame?: Parameters<WorkflowRuntimeSenderTrustPolicy>[0]['senderFrame'] | null
}
type Sender = Event['sender'] & {
  send(channel: string, event: ChatResultCanvasTransferredEvent): void
  isDestroyed(): boolean
}
export type TransferIpcRegistrar = Readonly<{
  handle(channel: string, listener: (event: Event, value: unknown, ...extra: unknown[]) => Promise<unknown>): void
  removeHandler(channel: string): void
}>

const sourceCodes: Readonly<Record<string, string>> = {
  chat_result_source_invalid: 'transfer_source_invalid',
  chat_result_owner_missing: 'transfer_source_owner_missing',
  chat_result_owner_invalid: 'transfer_source_invalid',
  chat_result_source_ambiguous: 'transfer_source_ambiguous',
  chat_result_artifact_unavailable: 'transfer_source_missing',
  chat_result_original_missing: 'transfer_original_missing',
  chat_result_original_mismatch: 'transfer_original_changed',
  chat_result_media_invalid: 'transfer_source_invalid',
  chat_result_recipe_invalid: 'transfer_recipe_unavailable',
  chat_result_dependency_mismatch: 'transfer_original_changed',
}

/** The main-window trust policy deliberately excludes preview/editor windows and subframes. */
export function registerChatResultCanvasTransferIpc(
  registrar: TransferIpcRegistrar,
  service: ChatResultCanvasTransferService | (() => ChatResultCanvasTransferService),
  trusted: WorkflowRuntimeSenderTrustPolicy,
) {
  const senders = new Map<number, Sender>()
  const getService = () => (typeof service === 'function' ? service() : service)
  const assertTrusted = (event: Event) => {
    if (
      event.senderFrame === null ||
      !trusted({ sender: event.sender, ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}) })
    )
      throw new Error('Untrusted Canvas transfer sender.')
  }
  const actions: Record<string, (value: unknown) => Promise<unknown>> = {
    [channels.targets]: (value) => {
      if (value !== null) throw new TypeError('No arguments expected.')
      return getService().targets()
    },
    [channels.add]: (value) => getService().add(value as Parameters<ChatResultCanvasTransferService['add']>[0]),
    [channels.receipt]: (value) => getService().receipt(transferIdentity(value)),
    [channels.legacySource]: (value) =>
      getService().legacySource(value as Parameters<ChatResultCanvasTransferService['legacySource']>[0]),
    [channels.convert]: (value) =>
      getService().convert(value as Parameters<ChatResultCanvasTransferService['convert']>[0]),
  }
  for (const [channel, action] of Object.entries(actions)) {
    registrar.handle(channel, async (event, value, ...extra) => {
      assertTrusted(event)
      if (extra.length) return { ok: false, error: { code: 'transfer_request_invalid', retryable: false } }
      senders.set(event.sender.id, event.sender as Sender)
      try {
        return { ok: true, value: await action(value) }
      } catch (error) {
        const raw = (error as { code?: unknown })?.code
        const candidate = typeof raw === 'string' ? (sourceCodes[raw] ?? raw) : undefined
        const code =
          typeof candidate === 'string' && CHAT_RESULT_CANVAS_FAILURE_CODES.has(candidate)
            ? candidate
            : error instanceof TypeError
              ? 'transfer_request_invalid'
              : 'transfer_operation_unknown'
        const retryable = (error as { retryable?: unknown })?.retryable !== false && code !== 'transfer_request_invalid'
        // Never serialize an underlying Error: paths, locators, credentials and
        // vendor diagnostics are not part of the public transfer contract.
        return { ok: false, error: { code, retryable } }
      }
    })
  }
  return {
    publish(event: ChatResultCanvasTransferredEvent) {
      for (const [id, sender] of senders) {
        if (sender.isDestroyed()) {
          senders.delete(id)
          continue
        }
        try {
          sender.send(channels.transferred, event)
        } catch {
          senders.delete(id)
        }
      }
    },
    dispose() {
      for (const channel of Object.keys(actions)) registrar.removeHandler(channel)
      senders.clear()
    },
  }
}
