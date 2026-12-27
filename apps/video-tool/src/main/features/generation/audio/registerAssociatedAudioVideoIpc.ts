import { ASSOCIATED_AUDIO_VIDEO_IPC, type AssociatedAudioVideoApi, type AssociatedAudioVideoReply } from '../../../../shared/ipc/associatedAudioVideo'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../../workflows/WorkflowRuntimeSenderTrust'
import type { AudioAssociatedVideoOutputService } from './AudioAssociatedVideoOutputService'

type TrustedEvent = Parameters<WorkflowRuntimeSenderTrustPolicy>[0]
type Event = Omit<TrustedEvent, 'senderFrame'> & { senderFrame?: TrustedEvent['senderFrame'] | null }
type AssociatedVideoIpcRegistrar = Readonly<{
  handle(channel: string, listener: (event: Event, value: unknown, ...extra: unknown[]) => Promise<unknown>): void
  removeHandler(channel: string): void
}>

const observableCodes = new Set([
  'associated_audio_video_invalid', 'associated_audio_video_unavailable', 'associated_audio_video_integrity_failed',
  'associated_audio_video_publication_failed', 'associated_audio_video_receipt_invalid', 'operation_conflict',
  'runtime_closing', 'folder_missing', 'folder_scope_mismatch', 'content_integrity_failed', 'unsafe_export_target',
  'export_target_changed', 'source_changed', 'chat_audio_owner_deleted', 'chat_audio_message_missing', 'chat_audio_artifact_unavailable',
])
export function registerAssociatedAudioVideoIpc(
  registrar: AssociatedVideoIpcRegistrar,
  service: () => AudioAssociatedVideoOutputService,
  trusted: WorkflowRuntimeSenderTrustPolicy,
): Readonly<{ dispose(): void }> {
  const actions: AssociatedAudioVideoApi = {
    exportAssociatedAudioVideo: (request) => service().export(request),
    revealAssociatedAudioVideo: (request) => service().reveal(request),
    saveAssociatedAudioVideoToLibrary: (request) => service().saveToLibrary(request),
  }
  for (const method of Object.keys(ASSOCIATED_AUDIO_VIDEO_IPC) as (keyof AssociatedAudioVideoApi)[]) {
    registrar.handle(ASSOCIATED_AUDIO_VIDEO_IPC[method], async (event, value, ...extra): Promise<AssociatedAudioVideoReply<unknown>> => {
      if (event.senderFrame === null || !trusted({ sender: event.sender, ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}) }))
        throw new Error('Untrusted associated-video sender.')
      try {
        if (value === undefined || extra.length) throw new TypeError('One result target required.')
        const action = actions[method] as (input: unknown) => Promise<unknown>
        return { ok: true, value: await action(value) }
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code
        return { ok: false, error: { code: typeof code === 'string' && observableCodes.has(code) ? code :
          error instanceof TypeError ? 'associated_audio_video_invalid' : 'associated_audio_video_operation_failed' } }
      }
    })
  }
  return { dispose() { for (const channel of Object.values(ASSOCIATED_AUDIO_VIDEO_IPC)) registrar.removeHandler(channel) } }
}
