import type { CanonicalUsageSource } from '../../shared/usage/canonicalUsageTypes'
import type { CanonicalUsageStorePort } from '../usage/CanonicalUsageStoreContracts'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'

/** Read-only source check. A usage receipt survives recycling its original message. */
export function createUsageSourceAvailability(usage: CanonicalUsageStorePort, workbench: WorkbenchStorePort | undefined) {
  return async (source: CanonicalUsageSource): Promise<boolean> => {
    if (!source.available) return false
    if (source.owner.kind === 'storyboard') {
      if (!workbench) return false
      const { bookId, rowId, columnId, cellId } = source.owner
      try { await workbench.workbench({ type: 'getStoryboardCell', input: { target: { bookId, rowId, columnId, cellId } } }); return true }
      catch (error) {
        const code = (error as { code?: string }).code
        if (code === 'storyboard_missing' || code === 'storyboard_deleted' || code === 'storyboard_owner_invalid') return false
        throw error
      }
    }
    if (source.owner.kind !== 'chat' || !source.runId) return true
    const run = await usage.canonicalUsage({ type: 'getRun', input: { runId: source.runId } })
    if (!run) return false
    if (run.mediaKind !== 'audio') return true
    const owner = source.owner
    if (!workbench || run.owner?.kind !== 'chat' || run.owner.workspaceItemId !== owner.workspaceItemId || run.owner.messageId !== owner.messageId) return false
    const [state, message] = await Promise.all([
      workbench.workbench({ type: 'chatAudioState', input: { workspaceItemId: owner.workspaceItemId } }),
      workbench.workbench({ type: 'chatAudioMessage', input: { workspaceItemId: owner.workspaceItemId, messageId: owner.messageId } }),
    ])
    return Boolean(state && !state.scope.deletedAt && state.scope.id === run.workflowId && message && !message.deletedAt && message.executionScopeId === state.scope.id)
  }
}
