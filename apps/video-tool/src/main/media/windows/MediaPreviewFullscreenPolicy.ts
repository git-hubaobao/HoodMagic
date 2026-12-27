import type { ElectronFullscreenPermissionOwner } from '../../security/ElectronWindowSecurityPolicy'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'

type PreviewSessions = Readonly<{
  hasActiveVideoPreview(owner: number): boolean
}>

/** Main-only, read-only query over the current Canvas preview sessions. */
export function createMediaPreviewFullscreenPolicy(dependencies: {
  isTrustedMain: WorkflowRuntimeSenderTrustPolicy
  canvasSessions(): PreviewSessions | undefined
}): (owner: ElectronFullscreenPermissionOwner) => boolean {
  return owner => {
    try {
      if (!dependencies.isTrustedMain({ sender: owner, senderFrame: owner.mainFrame })) return false
      return dependencies.canvasSessions()?.hasActiveVideoPreview(owner.id) === true
    } catch {
      return false
    }
  }
}
