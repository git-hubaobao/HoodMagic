import type { CreativeMessage } from '../../shared/creative/contracts'
import type { CreativeArtifactRef } from '../../shared/creative/artifacts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { RuntimeToolReceipt } from './runtime/contracts'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeObjectIdentity } from './CreativeObjectIdentity'
import { creativeFingerprint } from './CreativeStore'

const kinds = new Set(['document', 'task', 'workflow', 'canvas_node', 'chat_message', 'storyboard', 'director_scene', 'director_export', 'library_entry', 'library_folder', 'asset', 'template', 'generation_run', 'image_task', 'video_task', 'animation', 'edit_project', 'photocraft'])
export function safeCreativeArtifactRefs(values: readonly unknown[]): CreativeArtifactRef[] {
  const refs = new Map<string, CreativeArtifactRef>()
  for (const value of values) {
    if (!value || typeof value !== 'object') continue
    const ref = value as Record<string, unknown>
    if (typeof ref.kind !== 'string' || !kinds.has(ref.kind) || typeof ref.id !== 'string' || !ref.id || ref.id.length > 500 || /[\\/\u0000]/u.test(ref.id)) continue
    if (ref.revision !== undefined && (!Number.isSafeInteger(ref.revision) || Number(ref.revision) < 0)) continue
    if (ref.parentId !== undefined && (typeof ref.parentId !== 'string' || !ref.parentId || ref.parentId.length > 500 || /[\\/\u0000]/u.test(ref.parentId))) continue
    const parentId = typeof ref.parentId === 'string' && ref.parentId.length <= 500 && !/[\\/\u0000]/u.test(ref.parentId) ? ref.parentId : undefined
    refs.set(JSON.stringify([creativeObjectIdentity({ kind: ref.kind, id: ref.id, ...(parentId ? { parentId } : {}) }), ref.revision ?? null]), { kind: ref.kind, id: ref.id, ...(ref.revision !== undefined ? { revision: Number(ref.revision) } : {}), ...(parentId ? { parentId } : {}) } as CreativeArtifactRef)
  }
  return [...refs.values()]
}

/** Presentation provenance and Main receipt identities. Neither grants access. */
export class CreativeTurnArtifacts {
  private pending = new Map<string, Promise<void>>()
  constructor(private projects: CreativeProjectService, private changed?: (sessionId: string) => void) {}
  async serialize<T>(turnId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(turnId) ?? Promise.resolve()
    const pending = previous.catch(() => undefined).then(action)
    const settled = pending.then(() => undefined, () => undefined)
    this.pending.set(turnId, settled)
    try { return await pending } finally { if (this.pending.get(turnId) === settled) this.pending.delete(turnId) }
  }
  async refs(sessionId: string, turnId: string): Promise<readonly CreativeArtifactRef[]> {
    await this.pending.get(turnId)
    const input = await this.projects.get('operation', turnId)
    return input?.value.sessionId === sessionId && Array.isArray(input.value.artifactRefs) ? safeCreativeArtifactRefs(input.value.artifactRefs) : []
  }
  /** Keep a known zero-submit refusal on the exact turn. This is not a
   * delivery receipt and cannot overwrite an admitted image task. */
  async recordImagePreflightRefusal(scope: CreativeToolScope, turnId: string): Promise<void> {
    await this.serialize(turnId, async () => {
      const [input, operation] = await Promise.all([this.projects.get('operation', turnId), this.projects.get('operation', scope.operationId)])
      const saved = operation?.value.scope as CreativeToolScope | undefined
      if (input?.projectId !== scope.projectId || input.value.sessionId !== scope.sessionId || input.value.workItemId !== scope.workItemId || input.value.phase !== 'running' ||
          operation?.projectId !== scope.projectId || saved?.sessionId !== scope.sessionId || saved.workItemId !== scope.workItemId || saved.operationId !== scope.operationId ||
          operation.value.tool !== 'chat_image_generate' || operation.value.phase !== 'rejected' || operation.value.outcome !== 'not_executed' || operation.value.rejectionCode !== 'chat_media_preflight_rejected') return
      await this.projects.commit(`${scope.operationId}:turn-image-refusal`, { turnId }, [{ kind: 'operation', id: turnId, projectId: scope.projectId, expectedRevision: input.revision, value: { ...input.value, imagePreflightRefusalId: scope.operationId } }], null)
    })
  }
  async record(scope: CreativeToolScope, turnId: string, receipt: RuntimeToolReceipt): Promise<void> {
    if (receipt.operationId !== scope.operationId || receipt.state === 'read') return
    const incoming = safeCreativeArtifactRefs(receipt.targetRefs)
    const operation = await this.projects.get('operation', receipt.operationId)
    const savedScope = operation?.value.scope as CreativeToolScope | undefined
    const durable = operation?.projectId === scope.projectId && savedScope?.operationId === scope.operationId && savedScope.sessionId === scope.sessionId && savedScope.workItemId === scope.workItemId && !!operation?.value.receipt
    if (!incoming.length && !durable) return
    await this.serialize(turnId, async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const input = await this.projects.get('operation', turnId)
        if (input?.projectId !== scope.projectId || input.value.sessionId !== scope.sessionId || !input.value.inputId || !['running', 'completed'].includes(String(input.value.phase))) return
        const refs = safeCreativeArtifactRefs([...(Array.isArray(input.value.artifactRefs) ? input.value.artifactRefs : []), ...incoming])
        const session = await this.projects.session(scope.sessionId)
        const answer = [...session.value.messages].reverse().find(message => message.role === 'assistant' && message.turnId === turnId)
        const messages: readonly CreativeMessage[] = answer ? session.value.messages.map(message => message.id === answer.id ? { ...message, refs } : message) : session.value.messages
        try {
          await this.projects.commit(`${scope.operationId}:conversation-artifacts:${creativeFingerprint(turnId)}`, { scope, turnId, incoming }, [
            { kind: 'operation', id: input.id, projectId: scope.projectId, expectedRevision: input.revision, value: { ...input.value, artifactRefs: refs, toolOperationIds:[...new Set([...(Array.isArray(input.value.toolOperationIds)?input.value.toolOperationIds as string[]:[]),...(durable && input.value.workItemId === scope.workItemId ? [receipt.operationId] : [])])] } },
            ...(answer ? [{ kind: 'session' as const, id: session.id, projectId: scope.projectId, expectedRevision: session.revision, value: { ...session.value, messages } }] : []),
          ], { refs })
          this.changed?.(scope.sessionId)
          return
        } catch (error) {
          if (attempt === 3 || !(error instanceof Error) || !error.message.includes('changed')) throw error
        }
      }
    })
  }
}
