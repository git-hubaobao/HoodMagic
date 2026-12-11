import type { CreativeSession } from '../../../../shared/creative/contracts'

/** UI ownership is narrower than a business receipt. An admitted operation
 * still belongs to its original project/session after the human changes view. */
export type CreativeUiStamp = Readonly<{ projectId?: string | undefined; sessionId?: string | undefined; draft: string; selectionEpoch: number; draftEpoch: number }>
export function creativeUiCanAdopt(captured: CreativeUiStamp, current: CreativeUiStamp): boolean {
  return captured.projectId === current.projectId && captured.sessionId === current.sessionId &&
    captured.selectionEpoch === current.selectionEpoch && captured.draftEpoch === current.draftEpoch && captured.draft === current.draft
}

/** Rebase only a non-generating draft write over a message-only revision bump.
 * A different remote draft, changed local input, or changed selection requires
 * explicit human reconciliation; no send request is retried here. */
export function creativeDraftCanRebase(input: Readonly<{
  captured: CreativeUiStamp; current: CreativeUiStamp; base: CreativeSession; refreshed?: CreativeSession | undefined
}>): boolean {
  const { captured, current, base, refreshed } = input
  return creativeUiCanAdopt(captured, current) && !!refreshed && refreshed.id === base.id && refreshed.projectId === base.projectId &&
    refreshed.revision > base.revision && refreshed.value.draft === base.value.draft
}
