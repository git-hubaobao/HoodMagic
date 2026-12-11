import { canvasCommandFingerprint } from './canvasCommandFingerprint'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { assertCanvasCommandEnvelope, createPrimaryWorkflow, hasSameWorkflowPersistedContent, remapCanvasWorkflowNodeIdentities, validateWorkflowArchiveDocument, type WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasRecoveryCheckpoint, CanvasRecoveryConfirmation, CanvasRecoveryDraft, CanvasRecoveryReceipt } from '../../shared/ipc/canvasRecovery'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'

const MAX_BYTES = 8 * 1024 * 1024
const ID = /^[a-f0-9]{64}$/u
const SESSION = /^[A-Za-z0-9_.:-]{1,128}$/u
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const absent = (error: unknown): boolean => record(error) && error.code === 'ENOENT'
const recoveryHash = (value: Pick<CanvasRecoveryCheckpoint, 'baseRevision' | 'workflow' | 'pendingCommand' | 'templateDraft'>): string => hash({ baseRevision: value.baseRevision, workflow: value.workflow, ...(value.pendingCommand ? { pendingCommand: value.pendingCommand } : {}), ...(value.templateDraft ? { templateDraft: value.templateDraft } : {}) })
const receipt = ({ id, workflowId, draftRevision, contentHash }: CanvasRecoveryDraft): CanvasRecoveryReceipt => ({ id, workflowId, draftRevision, contentHash })
export function validateCanvasRecoveryCheckpoint(value: CanvasRecoveryCheckpoint): void {
  if (!record(value) || typeof value.sessionId !== 'string' || !SESSION.test(value.sessionId) || !integer(value.draftRevision) || !integer(value.baseRevision) || !validateWorkflowArchiveDocument(value.workflow).ok || Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_BYTES) throw new TypeError('Invalid Canvas recovery checkpoint.')
  if (value.templateDraft !== undefined) {
    const draft = value.templateDraft
    if (!record(draft) || typeof draft.operationId !== 'string' || !SESSION.test(draft.operationId) || !record(draft.metadata) || typeof draft.metadata.title !== 'string' || !Array.isArray(draft.metadata.tags) || (draft.request && (!record(draft.request) || draft.request.operationId !== draft.operationId || typeof draft.request.workspaceItemId !== 'string' || !SESSION.test(draft.request.workspaceItemId)))) throw new TypeError('Invalid template recovery draft.')
  }
  if (value.pendingCommand !== undefined) {
    const pending = value.pendingCommand
    if (!record(pending) || !record(pending.envelope) || !Array.isArray(pending.envelope.operations) || !validateWorkflowArchiveDocument(pending.target).ok || pending.envelope.workflowId !== value.workflow.id || pending.target.id !== value.workflow.id || pending.target.projectId !== value.workflow.projectId) throw new TypeError('Invalid Canvas pending command recovery.')
    assertCanvasCommandEnvelope(pending.envelope)
  }
}

/** Recovery copies are not authoritative workflows, and never execute providers. */
export class CanvasRecoveryRepository {
  readonly directory: string
  constructor(private readonly dataDirectory: string, private readonly getWorkflow: (id: string) => Promise<WorkflowDocument>, private readonly now = () => new Date().toISOString(), private readonly resolveWorkspaceItemId?: (workflowOwnerId: string) => Promise<string | undefined>) {
    this.directory = join(dataDirectory, 'canvas-recovery-v1')
  }

  async checkpoint(value: CanvasRecoveryCheckpoint, kind: CanvasRecoveryDraft['kind'] = 'pending'): Promise<CanvasRecoveryReceipt> {
    return withContentPublication(this.dataDirectory, async () => {
    validateCanvasRecoveryCheckpoint(value)
    const workflow = structuredClone(value.workflow)
    const current = await this.getWorkflow(workflow.id)
    if (workflow.projectId !== current.projectId || workflow.id !== createPrimaryWorkflow(current.projectId).id || value.baseRevision > current.revision) throw new Error('Canvas recovery owner or base revision is invalid.')
    await this.assertTemplateOwner(current.projectId, value.templateDraft)
    const contentHash = recoveryHash(value)
    const id = hash([workflow.id, value.sessionId])
    const next: CanvasRecoveryDraft = {
      version: 1, id, kind, workflowId: workflow.id, workspaceItemId: current.projectId,
      sessionId: value.sessionId, draftRevision: value.draftRevision, baseRevision: value.baseRevision,
      contentHash, updatedAt: this.now(), workflow,
      ...(value.pendingCommand ? { pendingCommand: structuredClone(value.pendingCommand) } : {}),
      ...(value.templateDraft ? { templateDraft: structuredClone(value.templateDraft) } : {}),
    }
    if (Buffer.byteLength(JSON.stringify(next), 'utf8') > MAX_BYTES) throw new Error('Canvas recovery checkpoint exceeds the size limit.')
    return serializeJsonPathOperation(this.path(id), async () => {
      const previous = await this.readOptional(id)
      if (previous && previous.draftRevision >= next.draftRevision) {
        if (previous.draftRevision === next.draftRevision && previous.contentHash !== next.contentHash) throw new Error('Canvas recovery revision was reused for different content.')
        return receipt(previous)
      }
      await mkdir(this.directory, { recursive: true })
      await atomicWriteJson(this.path(id), next)
      return receipt(next)
    })
  
    })
  }

  async list(workflowId: string): Promise<CanvasRecoveryDraft[]> {
    await this.getWorkflow(workflowId)
    return (await this.listAll()).filter((draft) => draft.workflowId === workflowId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  /** Called only after the Main-owned explicit discard decision. Other sessions remain roots. */
  async discardSession(value: CanvasRecoveryCheckpoint): Promise<void> {
    validateCanvasRecoveryCheckpoint(value)
    const id = hash([value.workflow.id, value.sessionId])
    await serializeJsonPathOperation(this.path(id), async () => {
      const draft = await this.readOptional(id)
      if (!draft) return
      if (draft.kind !== 'pending' || draft.draftRevision > value.draftRevision) throw new Error('Recovery copy changed; inspect it before discarding.')
      await unlink(this.path(id))
    })
  }

  /** Also used by retention collection: a damaged copy fails closed, not as an empty root. */
  async listAll(): Promise<CanvasRecoveryDraft[]> {
    let entries: string[]
    try { entries = await readdir(this.directory) } catch (error) { if (absent(error)) return []; throw error }
    const drafts: CanvasRecoveryDraft[] = []
    for (const name of entries) {
      if (!/^[a-f0-9]{64}\.json$/u.test(name)) continue
      const draft = await this.readOptional(name.slice(0, -5))
      if (draft) drafts.push(draft)
    }
    return drafts
  }

  async confirm(value: CanvasRecoveryConfirmation): Promise<boolean> {
    this.assertReceipt(value)
    if (!integer(value.acknowledgedRevision)) throw new TypeError('Invalid Canvas recovery acknowledgement.')
    return serializeJsonPathOperation(this.path(value.id), async () => {
      const draft = await this.readOptional(value.id)
      if (!draft || !this.matches(draft, value)) return false
      const current = await this.getWorkflow(draft.workflowId)
      const pendingReceipt = draft.pendingCommand && current.appliedCanvasCommands?.find(entry =>
        entry.commandId === draft.pendingCommand?.envelope.commandId &&
        entry.payloadFingerprint === canvasCommandFingerprint(draft.pendingCommand.envelope))
      // Only Main's journal may translate a Renderer draft ID. The immutable
      // envelope fingerprint proves which allocation this recovery copy owns.
      const comparableDraft = pendingReceipt?.nodeIdentityAssignments?.length
        ? remapCanvasWorkflowNodeIdentities(draft.workflow, pendingReceipt.nodeIdentityAssignments)
        : draft.workflow
      // A newer ACK is not evidence that this exact copy was saved. Compare the
      // full editable document, including groups, V1 identities and viewport.
      if (
        current.id !== draft.workflowId || current.projectId !== draft.workspaceItemId ||
        current.id !== createPrimaryWorkflow(current.projectId).id ||
        Boolean(draft.templateDraft) ||
        !integer(current.revision) || value.acknowledgedRevision < draft.baseRevision ||
        current.revision < value.acknowledgedRevision || current.revision < draft.workflow.revision ||
        (draft.pendingCommand && !pendingReceipt) ||
        !hasSameWorkflowPersistedContent(current, comparableDraft, { includeViewport: true })
      ) return false
      await unlink(this.path(draft.id))
      return true
    })
  }

  async discard(value: CanvasRecoveryReceipt & { confirmation: 'discard-recovery-copy' }): Promise<boolean> {
    this.assertReceipt(value)
    if (value.confirmation !== 'discard-recovery-copy') throw new Error('Explicit recovery discard confirmation is required.')
    return serializeJsonPathOperation(this.path(value.id), async () => {
      const draft = await this.readOptional(value.id)
      if (!draft || !this.matches(draft, value)) return false
      await unlink(this.path(draft.id))
      return true
    })
  }

  async prepareRestore(value: CanvasRecoveryReceipt): Promise<CanvasRecoveryDraft> {
    this.assertReceipt(value)
    const draft = await this.readOptional(value.id)
    if (!draft || !this.matches(draft, value)) throw new Error('The recovery copy changed. Reload it before restoring.')
    const current = await this.getWorkflow(draft.workflowId)
    // Preserve the current document before a user explicitly reapplies a divergent graph.
    await this.checkpoint({ sessionId: `restore-backup:${randomUUID()}`, draftRevision: 1, baseRevision: current.revision, workflow: current }, 'restore_backup')
    return draft
  }

  private path(id: string): string {
    if (!ID.test(id)) throw new TypeError('Invalid recovery copy identity.')
    return join(this.directory, `${id}.json`)
  }
  private assertReceipt(value: CanvasRecoveryReceipt): void {
    if (!record(value) || !ID.test(value.id) || !ID.test(value.contentHash) || typeof value.workflowId !== 'string' || !integer(value.draftRevision)) throw new TypeError('Invalid recovery receipt.')
  }
  private matches(draft: CanvasRecoveryDraft, value: CanvasRecoveryReceipt): boolean {
    return draft.workflowId === value.workflowId && draft.draftRevision === value.draftRevision && draft.contentHash === value.contentHash
  }
  private async assertTemplateOwner(workflowOwnerId: string, templateDraft: CanvasRecoveryCheckpoint['templateDraft']): Promise<void> {
    if (!templateDraft?.request) return
    const workspaceItemId = this.resolveWorkspaceItemId ? await this.resolveWorkspaceItemId(workflowOwnerId) : workflowOwnerId
    if (!workspaceItemId || templateDraft.request.workspaceItemId !== workspaceItemId) throw new Error('Canvas template recovery owner is invalid.')
  }
  private async readOptional(id: string): Promise<CanvasRecoveryDraft | undefined> {
    let info
    try { info = await lstat(this.path(id)) } catch (error) { if (absent(error)) return undefined; throw error }
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) throw new Error('Invalid Canvas recovery file.')
    const value: unknown = JSON.parse(await readFile(this.path(id), 'utf8'))
    if (!record(value) || value.version !== 1 || value.id !== id || (value.kind !== 'pending' && value.kind !== 'restore_backup') || typeof value.sessionId !== 'string' || !SESSION.test(value.sessionId) || !integer(value.baseRevision) || !integer(value.draftRevision) || !validateWorkflowArchiveDocument(value.workflow).ok) throw new Error('Canvas recovery data is damaged.')
    const draft = value as unknown as CanvasRecoveryDraft
    if (draft.workflowId !== draft.workflow.id || draft.workspaceItemId !== draft.workflow.projectId || draft.id !== hash([draft.workflowId, draft.sessionId]) || draft.contentHash !== recoveryHash(draft) || !Number.isFinite(Date.parse(draft.updatedAt))) throw new Error('Canvas recovery identity or checksum mismatch.')
    validateCanvasRecoveryCheckpoint(draft)
    await this.assertTemplateOwner(draft.workflow.projectId, draft.templateDraft)
    return draft
  }
}
