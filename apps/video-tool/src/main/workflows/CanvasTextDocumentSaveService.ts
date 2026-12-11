import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  CanvasCommandEnvelope,
  CanvasCommandResult,
  CanvasTextDocumentSelection,
  WorkflowTextGenerationNode,
} from '@hoodmagic/video-core'
import { assertCanvasCommandEnvelope } from '@hoodmagic/video-core'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import type { WorkflowRepository } from './workflowRepository'

type Journal = {
  command: CanvasCommandEnvelope
  previousNode: WorkflowTextGenerationNode
  selection: CanvasTextDocumentSelection
  entries?: readonly { previousNode: WorkflowTextGenerationNode; selection: CanvasTextDocumentSelection }[]
  state: 'prepared' | 'applied' | 'completed' | 'rolling_back' | 'rolled_back'
}

/** A local, recoverable document/selection transaction; never edits generated artifacts. */
export class CanvasTextDocumentSaveService {
  private readonly directory: string
  constructor(
    private readonly dependencies: {
      workflows: WorkflowRepository
      generationHost: Pick<GenerationRuntimeHost, 'queries' | 'clearSelection'>
    },
  ) {
    this.directory = join(dependencies.workflows.dataDirectory, 'canvas-text-edits')
  }

  private key(command: CanvasCommandEnvelope): string {
    return createHash('sha256').update(`${command.workflowId}:${command.commandId}`).digest('hex')
  }
  private stageId(command: CanvasCommandEnvelope): string {
    return `text-stage-${this.key(command)}`
  }
  private async read(path: string): Promise<Journal | undefined> {
    try {
      const journal = JSON.parse(await readFile(path, 'utf8')) as Journal
      if (
        !journal ||
        typeof journal !== 'object' ||
        !journal.command ||
        !Array.isArray(journal.command.operations) ||
        !['prepared', 'applied', 'completed', 'rolling_back', 'rolled_back'].includes(journal.state)
      )
        throw new Error('Text edit recovery journal is invalid.')
      assertCanvasCommandEnvelope(journal.command)
      if (path !== join(this.directory, `${this.key(journal.command)}.json`))
        throw new Error('Text edit recovery identity mismatch.')
      const entries = journal.entries ?? [journal]
      if (!Array.isArray(entries) || entries.length === 0) throw new Error('Text edit recovery entries are invalid.')
      for (const entry of entries) {
        if (
          entry?.previousNode?.type !== 'text_generation' ||
          !entry.previousNode.data ||
          !journal.command.operations.some(
            (operation) => operation.type === 'edit_text_document' && operation.nodeId === entry.previousNode.id,
          ) ||
          !Number.isSafeInteger(entry.selection?.revision) ||
          entry.selection.revision < 0 ||
          Boolean(entry.selection.runId) !== Boolean(entry.selection.artifactId) ||
          (entry.previousNode.data.documentText !== undefined &&
            typeof entry.previousNode.data.documentText !== 'string')
        )
          throw new Error('Text edit recovery snapshot is invalid.')
      }
      return journal
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }
  private async currentSelection(workflowId: string, nodeId: string): Promise<CanvasTextDocumentSelection> {
    const selection = await this.dependencies.generationHost.queries.getSelection(workflowId, nodeId)
    return {
      revision: selection?.revision ?? 0,
      ...(selection?.runId ? { runId: selection.runId } : {}),
      ...(selection?.artifactId ? { artifactId: selection.artifactId } : {}),
    }
  }
  async apply(command: CanvasCommandEnvelope): Promise<CanvasCommandResult> {
    assertCanvasCommandEnvelope(command)
    const operation = command.operations.find((item) => item.type === 'edit_text_document')
    if (!operation) throw new Error('Document edit is unavailable.')
    if (
      new Set(command.operations.flatMap((item) => (item.type === 'edit_text_document' ? [item.nodeId] : []))).size > 1
    )
      throw new Error('Save one text document at a time.')
    await mkdir(this.directory, { recursive: true })
    const path = join(this.directory, `${this.key(command)}.json`)
    return serializeJsonPathOperation(`${path}.lock`, async () => {
      const existing = await this.read(path)
      if (existing && JSON.stringify(existing.command) !== JSON.stringify(command))
        throw new Error('Text edit command identity conflict.')
      if (existing?.state === 'completed') {
        const result = await this.dependencies.workflows.applyCanvasCommand({
          ...command,
          commandId: this.stageId(command),
        })
        return { ...result, commandId: command.commandId }
      }
      if (existing?.state === 'rolling_back') {
        await this.rollback(existing)
        existing.state = 'rolled_back'
        await atomicWriteJson(path, existing)
        throw new Error('Text edit was rolled back. Retry with a new command.')
      }
      if (existing?.state === 'rolled_back') throw new Error('Text edit was rolled back. Retry with a new command.')
      let journal = existing
      if (!journal) {
        const workflow = await this.dependencies.workflows.getWorkflow(command.workflowId)
        const entries = []
        for (const nodeId of new Set(
          command.operations.flatMap((item) => (item.type === 'edit_text_document' ? [item.nodeId] : [])),
        )) {
          const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
          if (node?.type !== 'text_generation') throw new Error('Text document node is unavailable.')
          const selection = await this.currentSelection(command.workflowId, nodeId)
          for (const edit of command.operations) {
            if (
              edit.type === 'edit_text_document' &&
              edit.nodeId === nodeId &&
              edit.selection &&
              JSON.stringify(selection) !== JSON.stringify(edit.selection)
            )
              throw new Error('Text document selection changed while editing.')
          }
          entries.push({ previousNode: node, selection })
        }
        const first = entries[0]
        if (!first) throw new Error('Document edit is unavailable.')
        journal = { command, ...first, entries, state: 'prepared' }
        await atomicWriteJson(path, journal)
      }
      try {
        const result = await this.dependencies.workflows.applyCanvasCommand({
          ...command,
          commandId: this.stageId(command),
        })
        journal.state = 'applied'
        await atomicWriteJson(path, journal)
        await this.complete(journal)
        journal.state = 'completed'
        // The durable applied journal already permits idempotent recovery. Once
        // document and selection commit, a checkpoint failure must not undo them.
        await atomicWriteJson(path, journal).catch(() => undefined)
        return { ...result, commandId: command.commandId }
      } catch (error) {
        journal.state = 'rolling_back'
        await atomicWriteJson(path, journal)
        await this.rollback(journal)
        journal.state = 'rolled_back'
        await atomicWriteJson(path, journal)
        throw error
      }
    })
  }
  private async complete(journal: Journal): Promise<void> {
    for (const entry of journal.entries ?? [journal]) await this.completeEntry({ ...journal, ...entry })
  }
  private async completeEntry(journal: Journal): Promise<void> {
    const { command, selection, previousNode } = journal
    if (!selection.runId || !selection.artifactId) {
      const current = await this.currentSelection(command.workflowId, previousNode.id)
      if (JSON.stringify(current) !== JSON.stringify(selection))
        throw new Error('Text document selection changed while saving.')
      return
    }
    await this.dependencies.generationHost.clearSelection({
      type: 'clear_generation_selection',
      reason: 'text_document_edit',
      commandId: `text-edit-${createHash('sha256')
        .update(`${this.key(command)}:${previousNode.id}`)
        .digest('hex')}`,
      workflowId: command.workflowId,
      nodeId: previousNode.id,
      expectedSelectionRevision: selection.revision,
      expectedRunId: selection.runId,
      expectedArtifactId: selection.artifactId,
    })
  }
  private async rollback(journal: Journal): Promise<void> {
    for (const entry of journal.entries ?? [journal]) await this.rollbackEntry({ ...journal, ...entry })
  }
  private async rollbackEntry(journal: Journal): Promise<void> {
    const { command, previousNode } = journal
    const operation = [...command.operations]
      .reverse()
      .find((item) => item.type === 'edit_text_document' && item.nodeId === previousNode.id)
    if (operation?.type !== 'edit_text_document') return
    const workflow = await this.dependencies.workflows.getWorkflow(command.workflowId)
    if (!workflow.appliedCanvasCommands?.some((record) => record.commandId === this.stageId(command))) return
    const current = workflow.nodes.find((node) => node.id === previousNode.id)
    // Do not overwrite a concurrent generation or another document edit.
    if (
      current?.type !== 'text_generation' ||
      (current.data.documentText !== operation.documentText &&
        current.data.documentText !== previousNode.data.documentText)
    )
      return
    // An imported selection appearing after the staged edit belongs to a newer
    // user action. Never overwrite that choice during rollback of this command.
    if (current.importedSelection) return
    if (current.data.documentText === operation.documentText) {
      const data = { ...current.data }
      if (previousNode.data.documentText === undefined) delete data.documentText
      else data.documentText = previousNode.data.documentText
      await this.dependencies.workflows.applyCanvasCommand({
        commandId: `text-rollback-${createHash('sha256')
          .update(`${this.key(command)}:${previousNode.id}`)
          .digest('hex')}`,
        workflowId: workflow.id,
        expectedGraphRevision: workflow.revision,
        operations: [{ type: 'replace_nodes', nodes: [{ ...current, data, ...(previousNode.importedSelection ? { importedSelection: structuredClone(previousNode.importedSelection) } : {}) }] }],
      })
    }
  }

  async recover(): Promise<void> {
    await mkdir(this.directory, { recursive: true })
    for (const name of await readdir(this.directory)) {
      if (!/^[a-f0-9]{64}\.json$/u.test(name)) continue
      const path = join(this.directory, name)
      const journal = await this.read(path)
      if (!journal || journal.state === 'completed' || journal.state === 'rolled_back') continue
      const workflow = await this.dependencies.workflows.getWorkflow(journal.command.workflowId)
      if (journal.state === 'rolling_back') {
        await this.rollback(journal)
        journal.state = 'rolled_back'
        await atomicWriteJson(path, journal)
        continue
      }
      try {
        if (workflow.appliedCanvasCommands?.some((record) => record.commandId === this.stageId(journal.command))) {
          await this.complete(journal)
          journal.state = 'completed'
        } else journal.state = 'rolled_back'
      } catch {
        journal.state = 'rolling_back'
        await atomicWriteJson(path, journal)
        await this.rollback(journal)
        journal.state = 'rolled_back'
      }
      await atomicWriteJson(path, journal)
    }
  }
}
