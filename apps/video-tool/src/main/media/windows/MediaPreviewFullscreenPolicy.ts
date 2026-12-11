import type { ElectronFullscreenPermissionOwner } from '../../security/ElectronWindowSecurityPolicy'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'

type PreviewSessions = Readonly<{
  hasOwnedSession(owner: number): boolean
  hasActiveVideoPreview(owner: number): boolean
}>

/** Main-only, read-only query over the independently owned Chat/Canvas services. */
export function createMediaPreviewFullscreenPolicy(dependencies: {
  isTrustedMain: WorkflowRuntimeSenderTrustPolicy
  chatSessions(): PreviewSessions | undefined
  canvasSessions(): PreviewSessions | undefined
}): (owner: ElectronFullscreenPermissionOwner) => boolean {
  return owner => {
    try {
      if (!dependencies.isTrustedMain({ sender: owner, senderFrame: owner.mainFrame })) return false
      const chat = dependencies.chatSessions(), canvas = dependencies.canvasSessions()
      // A retained session in another scope cannot authorize the current surface.
      return Boolean(chat?.hasActiveVideoPreview(owner.id) && !canvas?.hasOwnedSession(owner.id) ||
        canvas?.hasActiveVideoPreview(owner.id) && !chat?.hasOwnedSession(owner.id))
    } catch {
      return false
    }
  }
}
