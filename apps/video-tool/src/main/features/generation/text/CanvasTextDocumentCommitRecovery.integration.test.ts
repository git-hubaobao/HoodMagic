import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WorkflowRepository } from '../../../workflows/workflowRepository'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import { TextGenerationExecutor } from './TextGenerationExecutor'
import { FileTextOutputCheckpointStore } from './TextOutputCheckpointStore'
import { type CommitGeneratedTextDocumentRequest, TextGenerationRuntime } from './TextGenerationRuntime'

const directories: string[] = []
const hosts: GenerationRuntimeHost[] = []
const releases: Array<() => void> = []
const gate = () => {
  let release = () => {}
  const pending = new Promise<void>(resolve => { release = resolve })
  releases.push(release)
  return { pending, release }
}
const documentBody = (workflow: WorkflowDocument): string | undefined => {
  const node = workflow.nodes.find(candidate => candidate.id === 'text-node')
  return node?.type === 'text_generation' ? node.data.documentText : undefined
}
const interruptedSave = async (): Promise<never> => { throw new Error('Synthetic process boundary before document CAS') }

async function fixture() {
  const parent = join(process.cwd(), '..', '..', 'tmp', 'main-tests')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'text-document-cas-recovery-'))
  directories.push(directory)
  const workflows = new WorkflowRepository({ dataDirectory: directory })
  const initial = await workflows.getPrimaryWorkflow('document-cas-project', (projectId, at) => ({
    ...createPrimaryWorkflow(projectId, at),
    revision: 7,
    nodes: [{ id: 'text-node', type: 'text_generation', position: { x: 0, y: 0 }, data: {
      label: 'Document', prompt: 'A non-sensitive synthetic prompt', documentText: 'Original body',
      providerId: 'fixture-provider', model: 'fixture-model', modelConfigId: 'fixture-text-config', temperature: 0.4, maxTokens: 64,
    } }],
    edges: [],
  }))
  let text = 'Saved completed body'
  let providerWait: Promise<void> | undefined
  const generate = vi.fn(async () => { await providerWait; return { text, model: 'fixture-model', warnings: [] } })
  const open = (commit?: (request: CommitGeneratedTextDocumentRequest) => Promise<unknown>) => {
    // A new repository and SQLite connection read only durable state on each open.
    const repository = new WorkflowRepository({ dataDirectory: directory })
    const host = new GenerationRuntimeHost({
      dataDirectory: directory,
      store: new SqliteGenerationRepository(join(directory, 'generation.db')),
      getWorkflow: id => repository.getWorkflow(id),
      withWorkflowLock: (id, operation) => repository.withWorkflowLock(id, operation),
      reconcileDelayMs: 0,
    })
    hosts.push(host)
    host.registerExecutor(new TextGenerationExecutor({ generate }, undefined, undefined, undefined, undefined, new FileTextOutputCheckpointStore(directory)))
    const commitDocument = vi.fn(commit ?? ((request: CommitGeneratedTextDocumentRequest) => repository.commitGeneratedTextDocument(request)))
    const errors = vi.fn()
    const runtime = new TextGenerationRuntime({ host, getWorkflow: id => repository.getWorkflow(id), commitGeneratedDocumentText: commitDocument, onDocumentTextCommitError: errors })
    const start = async (commandId = 'one-generation') => {
      const workflow = await repository.getWorkflow(initial.id)
      return runtime.start({ commandId, workflowId: initial.id, nodeId: 'text-node', expectedNodeRevision: workflow.revision })
    }
    return { host, runtime, repository, commitDocument, errors, start }
  }
  return { directory, workflows, initial, generate, open, setText: (value: string) => { text = value }, waitForProvider: (pending: Promise<void>) => { providerWait = pending } }
}

afterEach(async () => {
  for (const release of releases.splice(0)) release()
  vi.restoreAllMocks()
  await Promise.all(hosts.splice(0).map(host => host.dispose()))
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('Canvas completed text document CAS durable boundary', () => {
  it.each(['target_move', 'other_move', 'unrelated_body'] as const)('adopts completed text after %s while preserving the latest workflow', async change => {
    const f = await fixture(), provider = gate()
    const base = await f.workflows.getWorkflow(f.initial.id)
    await f.workflows.saveWorkflow({ expectedRevision: base.revision, workflow: { ...base, nodes: [...base.nodes, {
      id: 'other-text', type: 'text_generation', position: { x: 100, y: 100 }, data: {
        label: 'Other', prompt: '', documentText: 'Other body', providerId: 'fixture-provider', model: 'fixture-model', temperature: 0.4, maxTokens: 64,
      },
    }] } })
    f.waitForProvider(provider.pending)
    const first = f.open(), run = await first.start('layout-' + change)
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledOnce())
    const current = await first.repository.getWorkflow(f.initial.id)
    const changed = await first.repository.saveWorkflow({ expectedRevision: current.revision, workflow: { ...current, nodes: current.nodes.map(node =>
      node.id === (change === 'target_move' ? 'text-node' : 'other-text')
        ? change === 'unrelated_body' && node.type === 'text_generation'
          ? { ...node, data: { ...node.data, documentText: 'Unrelated manual change' } }
          : { ...node, position: { x: 350, y: 180 } }
        : node) } })
    provider.release()
    await first.runtime.waitForIdle()
    expect((await first.host.queries.requireRun(run.id)).status).toBe('succeeded')
    expect((await first.host.queries.getSelection(f.initial.id, 'text-node'))?.runId).toBe(run.id)
    const saved = await first.repository.getWorkflow(f.initial.id)
    expect(documentBody(saved)).toBe('Saved completed body')
    expect(saved.nodes.find(node => node.id === 'other-text')).toEqual(changed.nodes.find(node => node.id === 'other-text'))
    expect(saved.nodes.find(node => node.id === 'text-node')?.position).toEqual(changed.nodes.find(node => node.id === 'text-node')?.position)
    expect(await first.host.textDocumentCommitJournal.listPending(() => {})).toEqual([])
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it.each(['edit', 'edit_then_restore', 'delete_recreate'] as const)('preserves user intent after %s during provider waiting, including after restart', async change => {
    const f = await fixture(), provider = gate()
    f.waitForProvider(provider.pending)
    const first = f.open(), run = await first.start('semantic-' + change)
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledOnce())
    const original = await first.repository.getWorkflow(f.initial.id)
    const originalNode = original.nodes[0]!
    let current = await first.repository.saveWorkflow({ expectedRevision: original.revision, workflow: { ...original, nodes:
      change === 'delete_recreate' ? [] : original.nodes.map(node => node.type === 'text_generation' ? { ...node, data: { ...node.data, documentText: 'User changed this body' } } : node),
    } })
    if (change !== 'edit') current = await first.repository.saveWorkflow({ expectedRevision: current.revision, workflow: { ...current, nodes: [originalNode] } })
    // Renderer snapshots cannot reset the Main body version or resurrect the deleted instance.
    const originalGuard = originalNode.type === 'text_generation' ? originalNode.data.documentGuard : undefined
    const currentNode = current.nodes[0]!
    const currentGuard = currentNode.type === 'text_generation' ? currentNode.data.documentGuard : undefined
    expect(currentGuard).toBeDefined()
    if (change === 'delete_recreate') expect(currentGuard?.instanceId).not.toBe(originalGuard?.instanceId)
    else { expect(currentGuard?.instanceId).toBe(originalGuard?.instanceId); expect(currentGuard!.bodyRevision).toBeGreaterThan(originalGuard!.bodyRevision) }
    provider.release()
    await first.runtime.waitForIdle()
    const view = await first.runtime.getNodeView(f.initial.id, 'text-node')
    expect(view.runs[0]).toMatchObject({ status: 'succeeded', textAdoption: change === 'delete_recreate' ? 'target_deleted' : 'user_edited' })
    expect(view.selection?.artifactId).toBeUndefined()
    expect(view.artifacts).toHaveLength(1)
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe(documentBody(current))
    await first.host.dispose()
    const reopened = f.open()
    await reopened.host.recoverOnStartup(); await reopened.runtime.waitForIdle()
    expect(documentBody(await reopened.repository.getWorkflow(f.initial.id))).toBe(documentBody(current))
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it('commits on the latest workflow when an unrelated save occurs between selection and document CAS', async () => {
    const f = await fixture()
    let interleaved = false
    const first = f.open(async request => {
      const current = await first.repository.getWorkflow(f.initial.id)
      await first.repository.saveWorkflow({ expectedRevision: current.revision, workflow: { ...current, name: 'Concurrent saved name', nodes: current.nodes.map(node => ({ ...node, position: { x: 420, y: 240 } })) } })
      interleaved = true
      return first.repository.commitGeneratedTextDocument(request)
    })
    const run = await first.start('selection-then-layout-save')
    await first.runtime.waitForIdle()
    expect(interleaved).toBe(true)
    const current = await first.repository.getWorkflow(f.initial.id)
    expect(current.name).toBe('Concurrent saved name')
    expect(current.nodes[0]?.position).toEqual({ x: 420, y: 240 })
    expect(documentBody(current)).toBe('Saved completed body')
    expect((await first.runtime.getNodeView(f.initial.id, 'text-node')).runs[0]).toMatchObject({ id: run.id, textAdoption: 'applied' })
  })

  it('lets only the newest submitted generation adopt when the older output arrives first', async () => {
    const f = await fixture(), olderProvider = gate(), newerProvider = gate()
    f.waitForProvider(olderProvider.pending)
    const first = f.open(), older = await first.start('older-before-newer')
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledTimes(1))
    f.waitForProvider(newerProvider.pending)
    const newer = await first.start('newer-still-waiting')
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledTimes(2))
    olderProvider.release(); await first.host.waitForRun(older.id)
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Original body')
    newerProvider.release(); await first.runtime.waitForIdle()
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    const view = await first.runtime.getNodeView(f.initial.id, 'text-node')
    expect(view.selection).toMatchObject({ runId: newer.id })
    expect(view.runs.find(run => run.id === older.id)).toMatchObject({ status: 'succeeded', textAdoption: 'superseded' })
    expect(view.runs.find(run => run.id === newer.id)).toMatchObject({ status: 'succeeded', textAdoption: 'applied' })
  })

  it('recovers a succeeded document storage failure explicitly in process without another model request', async () => {
    const f = await fixture()
    let fail = true
    const first = f.open(request => fail ? interruptedSave() : first.repository.commitGeneratedTextDocument(request))
    const run = await first.start('local-document-recover')
    await first.runtime.waitForIdle()
    expect((await first.runtime.getNodeView(f.initial.id, 'text-node')).runs[0]).toMatchObject({ status: 'succeeded', textAdoption: 'storage_pending', execution: { canRecoverLocal: true, localActive: false } })
    fail = false
    const recovered = await first.runtime.recoverLocalOutput(run.id, 'explicit-document-only-recovery')
    expect(recovered).toMatchObject({ id: run.id, textAdoption: 'applied', execution: { canRecoverLocal: false } })
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    expect(await first.host.queries.getArtifacts(run.id)).toHaveLength(1)
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it('preserves a target body edit interleaved after selection without displaying the generated candidate as adopted', async () => {
    const f = await fixture()
    const first = f.open(async request => {
      const current = await first.repository.getWorkflow(f.initial.id)
      await first.repository.saveWorkflow({ expectedRevision: current.revision, workflow: { ...current, nodes: current.nodes.map(node => node.type === 'text_generation' ? { ...node, data: { ...node.data, documentText: 'User won document CAS race' } } : node) } })
      return first.repository.commitGeneratedTextDocument(request)
    })
    const run = await first.start('selection-then-user-edit')
    await first.runtime.waitForIdle()
    const view = await first.runtime.getNodeView(f.initial.id, 'text-node')
    expect(view.runs[0]).toMatchObject({ status: 'succeeded', textAdoption: 'user_edited' })
    expect(view.selection?.artifactId).toBeUndefined()
    expect(view.activeText).toBe('User won document CAS race')
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('User won document CAS race')
    expect(await first.host.queries.getArtifacts(run.id)).toHaveLength(1)
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it('retains a user clear made during provider waiting even when the target body was unchanged', async () => {
    const f = await fixture(), first = f.open(), source = await first.start('clear-first-output')
    await first.runtime.waitForIdle()
    const before = await first.host.queries.getSelection(f.initial.id, 'text-node')
    const provider = gate(); f.waitForProvider(provider.pending)
    const late = await first.start('clear-late-output')
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledTimes(2))
    await first.host.clearSelection({ type: 'clear_generation_selection', reason: 'text_document_edit', commandId: 'user-clear-while-waiting', workflowId: f.initial.id, nodeId: 'text-node', expectedRunId: source.id, expectedArtifactId: before!.artifactId!, expectedSelectionRevision: before!.revision })
    provider.release(); await first.runtime.waitForIdle()
    const view = await first.runtime.getNodeView(f.initial.id, 'text-node')
    expect(view.selection?.artifactId).toBeUndefined()
    expect(view.runs.find(run => run.id === late.id)).toMatchObject({ status: 'succeeded', textAdoption: 'superseded' })
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
  })

  it('treats an edit-and-restore command batch as a real target body revision', async () => {
    const f = await fixture(), provider = gate(); f.waitForProvider(provider.pending)
    const first = f.open(), run = await first.start('batch-edit-restore')
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledOnce())
    const current = await first.repository.getWorkflow(f.initial.id)
    const node = current.nodes[0]!
    const priorRevision = node.type === 'text_generation' ? node.data.documentGuard!.bodyRevision : -1
    const saved = await first.repository.applyCanvasCommand({ commandId: 'body-edit-restore-batch', workflowId: current.id, expectedGraphRevision: current.revision, operations: [
      { type: 'edit_text_document', nodeId: 'text-node', documentText: 'Temporary user revision' },
      { type: 'edit_text_document', nodeId: 'text-node', documentText: 'Original body' },
    ] })
    expect(saved.workflow.nodes[0]).toMatchObject({ data: { documentText: 'Original body', documentGuard: { bodyRevision: priorRevision + 1 } } })
    provider.release(); await first.runtime.waitForIdle()
    expect((await first.runtime.getNodeView(f.initial.id, 'text-node')).runs[0]).toMatchObject({ id: run.id, status: 'succeeded', textAdoption: 'user_edited' })
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Original body')
  })

  it('preserves complete local output after a workflow-lock EIO and recovers without a new model request', async () => {
    const f = await fixture(), provider = gate(); f.waitForProvider(provider.pending)
    const first = f.open(), run = await first.start('workflow-read-eio')
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledOnce())
    vi.spyOn(first.repository, 'withWorkflowLock').mockRejectedValueOnce(Object.assign(new Error('Synthetic workflow read failure'), { code: 'EIO' }))
    provider.release(); await first.runtime.waitForIdle()
    const failed = (await first.runtime.getNodeView(f.initial.id, 'text-node')).runs[0]!
    expect(failed.status).not.toBe('succeeded')
    expect(failed.textAdoption).not.toBe('target_deleted')
    expect(failed.execution).toMatchObject({ canRecoverLocal: true, localActive: false })
    const recovered = await first.runtime.recoverLocalOutput(run.id, 'workflow-read-eio-local-recover')
    await first.runtime.waitForIdle()
    expect((await first.host.queries.requireRun(recovered.id)).status).toBe('succeeded')
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it('writes a chosen historical artifact to the target document and keeps it through a cold reopen', async () => {
    const f = await fixture(), first = f.open(), older = await first.start('history-older')
    await first.runtime.waitForIdle()
    f.setText('New current body')
    await first.start('history-newer'); await first.runtime.waitForIdle()
    const selection = await first.host.queries.getSelection(f.initial.id, 'text-node')
    const artifact = (await first.host.queries.getArtifacts(older.id))[0]!
    await first.runtime.pinArtifact({ commandId: 'explicit-history-older', workflowId: f.initial.id, nodeId: 'text-node', runId: older.id, artifactId: artifact.id, expectedSelectionRevision: selection!.revision })
    await first.runtime.waitForIdle()
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    const saved = await first.repository.getWorkflow(f.initial.id)
    await first.host.dispose()
    const reopened = f.open(); await reopened.host.recoverOnStartup(); await reopened.runtime.waitForIdle()
    expect(await reopened.repository.getWorkflow(f.initial.id)).toEqual(saved)
    expect((await reopened.runtime.getNodeView(f.initial.id, 'text-node')).selection).toMatchObject({ policy: 'pinned', runId: older.id })
    expect(f.generate).toHaveBeenCalledTimes(2)
  })

  it('diagnoses a target body edit as user_edited even when its edit facade also clears selection', async () => {
    const f = await fixture(), first = f.open(), source = await first.start('facade-edit-source')
    await first.runtime.waitForIdle()
    const selection = await first.host.queries.getSelection(f.initial.id, 'text-node')
    const provider = gate(); f.waitForProvider(provider.pending)
    const late = await first.start('facade-edit-late')
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledTimes(2))
    const workflow = await first.repository.getWorkflow(f.initial.id)
    await first.repository.saveWorkflow({ expectedRevision: workflow.revision, workflow: { ...workflow, nodes: workflow.nodes.map(node => node.type === 'text_generation' ? { ...node, data: { ...node.data, documentText: 'User body after edit facade' } } : node) } })
    await first.host.clearSelection({ type: 'clear_generation_selection', reason: 'text_document_edit', commandId: 'facade-clear', workflowId: f.initial.id, nodeId: 'text-node', expectedRunId: source.id, expectedArtifactId: selection!.artifactId!, expectedSelectionRevision: selection!.revision })
    provider.release(); await first.runtime.waitForIdle()
    const view = await first.runtime.getNodeView(f.initial.id, 'text-node')
    expect(view.runs.find(run => run.id === late.id)).toMatchObject({ status: 'succeeded', textAdoption: 'user_edited' })
    expect(view.activeText).toBe('User body after edit facade')
  })

  it.each([false, true])('keeps history readable after receipt EIO with pending=%s without inventing applied status', async pending => {
    const f = await fixture(), first = f.open(pending ? interruptedSave : undefined)
    const run = await first.start('receipt-read-eio')
    await first.runtime.waitForIdle()
    vi.spyOn(first.host.textDocumentCommitJournal, 'readOutcome').mockRejectedValue(Object.assign(new Error('Synthetic receipt EIO'), { code: 'EIO' }))
    const view = await first.runtime.getNodeView(f.initial.id, 'text-node')
    expect(view.runs[0]).toMatchObject({ id: run.id, status: 'succeeded' })
    expect(view.runs[0]?.textAdoption).toBe(pending ? 'storage_pending' : undefined)
    expect(view.runs[0]?.execution?.canRecoverLocal).toBe(pending)
    expect(view.artifacts).toHaveLength(1)
    expect(first.errors).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'A local text adoption receipt could not be read.' }), run.id)
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it('recovers only the pending succeeded run after reopening SQLite without another model request or artifact version', async () => {
    const f = await fixture(), first = f.open(interruptedSave)
    const run = await first.start()
    await first.runtime.waitForIdle()
    const artifacts = await first.host.queries.getArtifacts(run.id)
    expect(await first.host.queries.requireRun(run.id)).toMatchObject({ status: 'succeeded', artifactIds: artifacts.map(artifact => artifact.id) })
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Original body')
    expect(await first.host.textDocumentCommitJournal.listPending(() => {})).toHaveLength(1)
    expect(first.errors).toHaveBeenCalledTimes(1)
    await first.host.dispose()

    const next = f.open()
    // succeeded is deliberately absent from active-run recovery. Only its write-ahead obligation resumes.
    expect(await next.host.recoverOnStartup()).toEqual([])
    await next.runtime.waitForIdle()
    expect(documentBody(await next.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    expect((await next.repository.getWorkflow(f.initial.id)).revision).toBe(f.initial.revision + 1)
    expect(next.commitDocument).toHaveBeenCalledTimes(1)
    expect(await next.host.queries.getArtifacts(run.id)).toEqual(artifacts)
    expect((await next.runtime.getNodeView(f.initial.id, 'text-node')).runs).toHaveLength(1)
    expect(await next.host.textDocumentCommitJournal.listPending(() => {})).toEqual([])
    await next.host.recoverOnStartup()
    expect(next.commitDocument).toHaveBeenCalledTimes(1)
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it.each(['edit', 'delete', 'pin'] as const)('retires a pending obligation safely after a durable user %s', async change => {
    const f = await fixture(), first = f.open(interruptedSave)
    const run = await first.start()
    await first.runtime.waitForIdle()
    const artifacts = await first.host.queries.getArtifacts(run.id)
    if (change === 'pin') {
      const selection = await first.host.queries.getSelection(f.initial.id, 'text-node')
      await first.runtime.pinArtifact({ commandId: 'user-pin', workflowId: f.initial.id, nodeId: 'text-node', runId: run.id, artifactId: artifacts[0]!.id, expectedSelectionRevision: selection!.revision })
    } else {
      const workflow = await first.repository.getWorkflow(f.initial.id)
      await first.repository.saveWorkflow({ expectedRevision: workflow.revision, workflow: { ...workflow,
        nodes: change === 'delete' ? [] : workflow.nodes.map(node => node.type === 'text_generation' ? { ...node, data: { ...node.data, documentText: 'New manual body' } } : node),
      } })
    }
    const before = await first.repository.getWorkflow(f.initial.id)
    await first.host.dispose()
    const next = f.open()
    await next.host.recoverOnStartup()
    await next.runtime.waitForIdle()
    if (change !== 'pin') expect(await next.repository.getWorkflow(f.initial.id)).toEqual(before)
    else expect(documentBody(await next.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    expect(documentBody(before)).toBe(change === 'edit' ? 'New manual body' : change === 'delete' ? undefined : 'Original body')
    expect(next.commitDocument).toHaveBeenCalledTimes(1)
    expect(await next.host.queries.getArtifacts(run.id)).toEqual(artifacts)
    expect(await next.host.textDocumentCommitJournal.listPending(() => {})).toEqual([])
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it('keeps a storage failure pending for the next restart, then commits the same output once', async () => {
    const f = await fixture(), first = f.open(interruptedSave)
    const run = await first.start()
    await first.runtime.waitForIdle()
    await first.host.dispose()
    const blocked = f.open(interruptedSave)
    await blocked.host.recoverOnStartup()
    await blocked.runtime.waitForIdle()
    expect(blocked.errors).toHaveBeenCalledTimes(1)
    expect(await blocked.host.textDocumentCommitJournal.listPending(() => {})).toHaveLength(1)
    expect(documentBody(await blocked.repository.getWorkflow(f.initial.id))).toBe('Original body')
    await blocked.host.dispose()
    const recovered = f.open()
    await recovered.host.recoverOnStartup()
    await recovered.runtime.waitForIdle()
    expect(documentBody(await recovered.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    expect((await recovered.host.queries.getArtifacts(run.id))).toHaveLength(1)
    expect(await recovered.host.textDocumentCommitJournal.listPending(() => {})).toEqual([])
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it('does not reapply an already durable document CAS when cleanup was interrupted', async () => {
    const f = await fixture(), first = f.open()
    vi.spyOn(first.host.textDocumentCommitJournal, 'completeRun').mockRejectedValueOnce(new Error('Synthetic cleanup interruption'))
    const run = await first.start()
    await first.runtime.waitForIdle()
    const before = await first.repository.getWorkflow(f.initial.id)
    expect(documentBody(before)).toBe('Saved completed body')
    expect(await first.host.textDocumentCommitJournal.listPending(() => {})).toHaveLength(1)
    await first.host.dispose()
    const next = f.open()
    await next.host.recoverOnStartup()
    await next.runtime.waitForIdle()
    expect(await next.repository.getWorkflow(f.initial.id)).toEqual(before)
    expect((await next.host.queries.getArtifacts(run.id))).toHaveLength(1)
    expect(await next.host.textDocumentCommitJournal.listPending(() => {})).toEqual([])
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it('retires an older obligation and commits only the currently selected succeeded result', async () => {
    const f = await fixture(), first = f.open(interruptedSave)
    const older = await first.start('older-command')
    await first.runtime.waitForIdle()
    f.setText('New selected completed body')
    const newer = await first.start('newer-command')
    await first.runtime.waitForIdle()
    expect(await first.host.textDocumentCommitJournal.listPending(() => {})).toHaveLength(2)
    await first.host.dispose()
    const next = f.open()
    await next.host.recoverOnStartup()
    await next.runtime.waitForIdle()
    expect(documentBody(await next.repository.getWorkflow(f.initial.id))).toBe('New selected completed body')
    expect(next.commitDocument).toHaveBeenCalledTimes(1)
    expect(await next.host.queries.getSelection(f.initial.id, 'text-node')).toMatchObject({ runId: newer.id })
    expect(await next.host.queries.getArtifacts(older.id)).toHaveLength(1)
    expect(await next.host.queries.getArtifacts(newer.id)).toHaveLength(1)
    expect(await next.host.textDocumentCommitJournal.listPending(() => {})).toEqual([])
    expect(f.generate).toHaveBeenCalledTimes(2)
  })

  it.each(['pin', 'clear', 'newer'] as const)('does not commit an obsolete document after %s interleaves with artifact reading', async change => {
    const f = await fixture(), first = f.open()
    const artifactRead = gate(), reading = gate()
    const originalGetArtifacts = first.host.queries.getArtifacts.bind(first.host.queries)
    let pauseOnce = true
    vi.spyOn(first.host.queries, 'getArtifacts').mockImplementation(async runId => {
      const artifacts = await originalGetArtifacts(runId)
      if (pauseOnce && artifacts.length > 0) {
        pauseOnce = false
        reading.release()
        await artifactRead.pending
      }
      return artifacts
    })
    const run = await first.start('interleaved-original')
    await reading.pending
    const selection = await first.host.queries.getSelection(f.initial.id, 'text-node')
    const artifact = (await originalGetArtifacts(run.id))[0]!
    if (change === 'pin') {
      await first.runtime.pinArtifact({ commandId: 'interleaved-pin', workflowId: f.initial.id, nodeId: 'text-node', runId: run.id, artifactId: artifact.id, expectedSelectionRevision: selection!.revision })
    } else if (change === 'clear') {
      await first.host.clearSelection({ type: 'clear_generation_selection', reason: 'text_document_edit', commandId: 'interleaved-clear', workflowId: f.initial.id, nodeId: 'text-node', expectedRunId: run.id, expectedArtifactId: artifact.id, expectedSelectionRevision: selection!.revision })
    } else {
      f.setText('Newer interleaved body')
      const newer = await first.start('interleaved-newer')
      await first.host.waitForRun(newer.id)
    }
    artifactRead.release()
    await first.runtime.waitForIdle()
    expect(first.commitDocument).toHaveBeenCalledTimes(change === 'clear' ? 0 : 1)
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe(change === 'newer' ? 'Newer interleaved body' : change === 'pin' ? 'Saved completed body' : 'Original body')
    expect(await first.host.queries.getArtifacts(run.id)).toHaveLength(1)
    expect(await first.host.textDocumentCommitJournal.listPending(() => {})).toEqual([])
    expect(f.generate).toHaveBeenCalledTimes(change === 'newer' ? 2 : 1)
  })

  it('linearizes pin after an in-flight document CAS instead of allowing selection to change during it', async () => {
    const f = await fixture(), saving = gate(), finishSave = gate()
    const first = f.open(async request => {
      saving.release()
      await finishSave.pending
      return first.repository.commitGeneratedTextDocument(request)
    })
    const run = await first.start('linearized-save')
    await saving.pending
    const selection = await first.host.queries.getSelection(f.initial.id, 'text-node')
    let pinned = false
    const pin = first.runtime.pinArtifact({ commandId: 'pin-during-cas', workflowId: f.initial.id, nodeId: 'text-node', runId: run.id, artifactId: selection!.artifactId!, expectedSelectionRevision: selection!.revision }).then(result => { pinned = true; return result })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(pinned).toBe(false)
    finishSave.release()
    const [, finalSelection] = await Promise.all([first.runtime.waitForIdle(), pin])
    await first.runtime.waitForIdle()
    expect(finalSelection.policy).toBe('pinned')
    expect(documentBody(await first.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    expect(first.commitDocument).toHaveBeenCalledTimes(2)
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it('isolates an unreadable pending marker and still recovers a valid pending document', async () => {
    const f = await fixture(), first = f.open(interruptedSave)
    await first.start()
    await first.runtime.waitForIdle()
    await writeFile(join(f.directory, 'generation-v2', 'text-document-commits', `${'0'.repeat(64)}.json`), '{invalid', 'utf8')
    await first.host.dispose()
    const next = f.open()
    await next.host.recoverOnStartup()
    await next.runtime.waitForIdle()
    expect(next.errors).toHaveBeenCalledTimes(1)
    expect(documentBody(await next.repository.getWorkflow(f.initial.id))).toBe('Saved completed body')
    expect(next.commitDocument).toHaveBeenCalledTimes(1)
    expect(await next.host.textDocumentCommitJournal.listPending(() => {})).toEqual([])
    expect(f.generate).toHaveBeenCalledTimes(1)
  })
})
