import { chatAudioIdentity } from '../../../shared/workbench/chatAudioValidation'
import { libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { ChatAudioService } from './ChatAudioService'

/** No arbitrary text or clipboard-read capability crosses this bridge. */
export async function readChatAudioCopyContent(audio: ChatAudioService, input: unknown): Promise<string> {
  if (!libraryRecord(input) || (input.kind !== 'prompt' && input.kind !== 'lyrics'))
    throw new TypeError('A Chat message copy target is required.')
  const keys =
    input.kind === 'lyrics'
      ? ['workspaceItemId', 'messageId', 'kind', 'runId']
      : ['workspaceItemId', 'messageId', 'kind']
  if (Object.keys(input).some((key) => !keys.includes(key))) throw new TypeError('Unsupported Chat message copy field.')
  const target = {
    workspaceItemId: chatAudioIdentity(input.workspaceItemId),
    messageId: chatAudioIdentity(input.messageId),
  }
  const runId = input.kind === 'lyrics' ? chatAudioIdentity(input.runId) : undefined
  // message() validates the Chat owner, message partition and exact attempt,
  // including an older attempt outside the most recent history page.
  const view = await audio.message({ ...target, ...(runId ? { runId } : {}) })
  if (input.kind === 'prompt') return view.message.prompt
  const run = view.generation.runs.find((candidate) => candidate.id === runId)
  if (!run) throw new WorkbenchInputError('chat_audio_message_missing', 'The selected audio attempt is unavailable.')
  const creation = libraryRecord(run.inputSnapshot.creation) ? run.inputSnapshot.creation : {}
  return typeof creation.lyrics === 'string' ? creation.lyrics : view.message.lyrics
}
