import type { ChatAudioMode } from '../../../../shared/workbench/chatAudio'

export type AudioReferenceSelectionSession = Readonly<{
  workspaceItemId: string
  mode: ChatAudioMode
  editRevision: number
  selectionToken: string
  replaceEntryId?: string
}>

/** A read/import acknowledgement belongs to the exact editor state that opened it. */
export function isCurrentAudioReferenceSelection(
  captured: AudioReferenceSelectionSession,
  current: AudioReferenceSelectionSession | undefined,
): boolean {
  return Boolean(current && captured.workspaceItemId === current.workspaceItemId &&
    captured.mode === current.mode && captured.editRevision === current.editRevision &&
    captured.selectionToken === current.selectionToken && captured.replaceEntryId === current.replaceEntryId)
}
