import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'
import { canvasCommandFingerprint } from './canvasCommandFingerprint'
import { deriveCanvasOperations } from '../../renderer/src/features/canvas/application/canvasOperationDerivation'
import { CanvasRecoveryRepository, validateCanvasRecoveryCheckpoint } from './CanvasRecoveryRepository'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })
async function fixture() {
  const parent = resolve('../../tmp/creative-harness')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'hoodmagic-recovery-'))
  roots.push(root)
  let saved = createPrimaryWorkflow('recovery-canvas')
  const getWorkflow = async (id: string) => { if (id !== saved.id) throw new Error('Missing owner'); return structuredClone(saved) }
  return { root, repository: new CanvasRecoveryRepository(root, getWorkflow), getWorkflow, get saved() { return saved }, setSaved(value: WorkflowDocument) { saved = value } }
}
const move = (workflow: WorkflowDocument, x: number): WorkflowDocument => ({ ...structuredClone(workflow), nodes: workflow.nodes.map((node, index) => index === 0 ? { ...node, position: { x, y: 0 } } : node) })

describe('durable Canvas recovery ownership', () => {
  const templateCheckpoint = (workflow: WorkflowDocument, workspaceItemId: string) => {
    const metadata = { title: 'Retained template', description: '', tags: [], favorite: false, folderId: null }
    return { sessionId: 'template-editor', draftRevision: 1, baseRevision: workflow.revision, workflow,
      templateDraft: { operationId: 'save-template', metadata, request: {
        operationId: 'save-template', workspaceItemId, expectedGraphRevision: workflow.revision, metadata,
      } } }
  }

  it('persists and reopens a legacy-owner template draft using Main task resolution without changing either identity', async () => {
    const f = await fixture(), taskId = 'actual-canvas-task'
    const resolveWorkspaceItemId = async (owner: string) => owner === f.saved.projectId ? taskId : undefined
    const repository = new CanvasRecoveryRepository(f.root, f.getWorkflow, undefined, resolveWorkspaceItemId)
    const input = templateCheckpoint(f.saved, taskId)
    expect(() => validateCanvasRecoveryCheckpoint(input)).not.toThrow()
    const receipt = await repository.checkpoint(input)
    const reopened = new CanvasRecoveryRepository(f.root, f.getWorkflow, undefined, resolveWorkspaceItemId)
    expect(await reopened.list(f.saved.id)).toMatchObject([{ ...receipt, workspaceItemId: f.saved.projectId,
      workflow: { id: f.saved.id, projectId: f.saved.projectId }, templateDraft: { request: { workspaceItemId: taskId } } }])
    expect((await reopened.prepareRestore(receipt)).templateDraft?.request).toEqual(input.templateDraft.request)
    expect(f.saved.projectId).toBe('recovery-canvas')
  })

  it('fails closed before saving or reading a template draft when its actual Main task mapping changes or disappears', async () => {
    const f = await fixture()
    let taskId: string | undefined = 'actual-canvas-task'
    const repository = new CanvasRecoveryRepository(f.root, f.getWorkflow, undefined, async () => taskId)
    const input = templateCheckpoint(f.saved, taskId)
    await expect(repository.checkpoint(templateCheckpoint(f.saved, 'foreign-task'))).rejects.toThrow('template recovery owner')
    expect(await repository.listAll()).toEqual([])
    const receipt = await repository.checkpoint(input)
    for (const moved of ['different-task', undefined]) {
      taskId = moved
      await expect(repository.list(f.saved.id)).rejects.toThrow('template recovery owner')
      await expect(repository.prepareRestore(receipt)).rejects.toThrow('template recovery owner')
    }
    taskId = 'actual-canvas-task'
    expect(await repository.list(f.saved.id)).toHaveLength(1)
  })

  it('validates a template task identity structurally and keeps same-ID ownership as the no-resolver default', async () => {
    const f = await fixture()
    for (const workspaceItemId of ['', '../foreign', 'bad task'])
      expect(() => validateCanvasRecoveryCheckpoint(templateCheckpoint(f.saved, workspaceItemId))).toThrow('template recovery')
    const mismatch = templateCheckpoint(f.saved, f.saved.projectId)
    mismatch.templateDraft.request.operationId = 'another-operation'
    expect(() => validateCanvasRecoveryCheckpoint(mismatch)).toThrow('template recovery')
    await expect(f.repository.checkpoint(templateCheckpoint(f.saved, 'actual-canvas-task'))).rejects.toThrow('template recovery owner')
    await expect(f.repository.checkpoint(templateCheckpoint(f.saved, f.saved.projectId))).resolves.toMatchObject({ workflowId: f.saved.id })
  })

  it('does not clear pending identity from a mismatched or legacy command receipt merely because the editable graph matches', async () => {
    const f = await fixture(), target = move(f.saved, 100)
    const envelope = { commandId: 'pending-receipt', workflowId: f.saved.id, expectedGraphRevision: f.saved.revision, operations: deriveCanvasOperations(f.saved, target) }
    const receipt = await f.repository.checkpoint({ sessionId: 'fingerprint-check', draftRevision: 1, baseRevision: f.saved.revision, workflow: f.saved, pendingCommand: { envelope, target } })
    const applied = { commandId: envelope.commandId, graphRevision: f.saved.revision, changedNodeIds: [], changedEdgeIds: [], appliedAt: f.saved.updatedAt }
    for (const payloadFingerprint of [undefined, 'a'.repeat(64)]) {
      f.setSaved({ ...f.saved, appliedCanvasCommands: [{ ...applied, ...(payloadFingerprint ? { payloadFingerprint } : {}) }] })
      expect(await f.repository.confirm({ ...receipt, acknowledgedRevision: f.saved.revision })).toBe(false)
    }
    f.setSaved({ ...f.saved, appliedCanvasCommands: [{ ...applied, payloadFingerprint: canvasCommandFingerprint(envelope) }] })
    expect(await f.repository.confirm({ ...receipt, acknowledgedRevision: f.saved.revision })).toBe(true)
  })

  it('discards only the explicitly abandoned editing session and refuses a newer copy', async () => {
    const f = await fixture()
    const input = { sessionId: 'editor-A', draftRevision: 2, baseRevision: f.saved.revision, workflow: move(f.saved, 150) }
    await f.repository.checkpoint(input)
    await f.repository.checkpoint({ ...input, sessionId: 'editor-B' })
    await expect(f.repository.discardSession({ ...input, draftRevision: 1 })).rejects.toThrow('changed')
    await f.repository.discardSession(input)
    expect((await f.repository.list(f.saved.id)).map((draft) => draft.sessionId)).toEqual(['editor-B'])
    await f.repository.discardSession(input)
    expect((await f.repository.list(f.saved.id))).toHaveLength(1)
  })
  it('persists across a fresh repository and never mutates the authoritative graph', async () => {
    const f = await fixture()
    const draft = move(f.saved, 240)
    const receipt = await f.repository.checkpoint({ sessionId: 'editor-A', draftRevision: 1, baseRevision: f.saved.revision, workflow: draft })
    const reopened = new CanvasRecoveryRepository(f.root, f.getWorkflow)
    expect(await reopened.list(f.saved.id)).toMatchObject([{ ...receipt, workflow: draft }])
    expect(f.saved.nodes[0]?.position).not.toEqual(draft.nodes[0]?.position)
  })

  it('keeps a newer copy when an earlier save acknowledgement arrives', async () => {
    const f = await fixture()
    const first = await f.repository.checkpoint({ sessionId: 'editor-A', draftRevision: 1, baseRevision: f.saved.revision, workflow: move(f.saved, 100) })
    await f.repository.checkpoint({ sessionId: 'editor-A', draftRevision: 2, baseRevision: f.saved.revision, workflow: move(f.saved, 200) })
    f.setSaved({ ...move(f.saved, 100), revision: f.saved.revision + 1 })
    expect(await f.repository.confirm({ ...first, acknowledgedRevision: f.saved.revision })).toBe(false)
    expect((await f.repository.list(f.saved.id))[0]?.draftRevision).toBe(2)
  })

  it('rejects altered input at the same revision and ignores a late older revision', async () => {
    const f = await fixture()
    const input = { sessionId: 'editor-A', draftRevision: 2, baseRevision: f.saved.revision, workflow: move(f.saved, 200) }
    const receipt = await f.repository.checkpoint(input)
    await expect(f.repository.checkpoint({ ...input, workflow: move(f.saved, 300) })).rejects.toThrow('reused')
    expect(await f.repository.checkpoint({ ...input, draftRevision: 1, workflow: move(f.saved, 100) })).toEqual(receipt)
  })

  it('backs up the saved version before an explicit divergent restore', async () => {
    const f = await fixture()
    const receipt = await f.repository.checkpoint({ sessionId: 'editor-A', draftRevision: 1, baseRevision: f.saved.revision, workflow: move(f.saved, 100) })
    f.setSaved({ ...move(f.saved, 300), revision: f.saved.revision + 1 })
    await f.repository.prepareRestore(receipt)
    const all = await f.repository.list(f.saved.id)
    expect(all).toHaveLength(2)
    expect(all.find((item) => item.kind === 'restore_backup')?.workflow).toEqual(f.saved)
  })

  it('fails closed for damaged roots and rejects traversal-shaped identifiers', async () => {
    const f = await fixture()
    const receipt = await f.repository.checkpoint({ sessionId: 'editor-A', draftRevision: 1, baseRevision: f.saved.revision, workflow: f.saved })
    await writeFile(join(f.repository.directory, `${receipt.id}.json`), '{bad json', 'utf8')
    await expect(f.repository.listAll()).rejects.toThrow()
    await expect(f.repository.confirm({ ...receipt, id: '../outside', acknowledgedRevision: 1 })).rejects.toThrow()
  })
})
