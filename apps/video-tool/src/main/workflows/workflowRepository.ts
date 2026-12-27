import { prepareCanvasSequenceOutputCommand } from './CanvasSequenceOutputCommand'
import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  type CanvasCommandEnvelope,
  type CanvasCommandResult,
  createPrimaryWorkflow,
  type WorkflowDocument,
  type WorkflowEditSequenceNode,
  type WorkflowEvent,
  type WorkflowNodeRun,
  type WorkflowValidationIssue,
} from '@hoodmagic/video-core'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import {
  type MarkWorkflowSelectionMissingRequest,
  persistCanvasCommand,
  persistCanvasMutationAdapter,
  type SaveWorkflowRequest,
  type SelectWorkflowRunRequest,
  type WorkflowProjectExistenceAssertion,
  type WorkflowRepositoryOptions,
} from './canvasCommandPersistence'
import { persistWorkflowDocument } from './workflowDocumentPersistence'
import { initializeWorkflowTextDocumentGuards } from './workflowTextDocumentGuard'
import {
  reopenWorkflowLifecycle,
  type WorkflowDeletionOwner,
  withWorkflowDeletionGate,
  withWorkflowSubmissionLease,
} from './workflowLifecycle'
import { markDirectDownstreamStale, pinWorkflowRunOutput } from './workflowOutputSelection'
import {
  StaleWorkflowRevisionError,
  WorkflowNotFoundError,
  WorkflowRunAlreadyExistsError,
  WorkflowRunNotFoundError,
  WorkflowValidationError,
} from './workflowRepositoryErrors'
import {
  assertValidWorkflowDocument,
  type CanvasGenerationModelConfigMigration,
  createWorkflowRunEnvelope,
  deleteWorkflowStorage,
  findWorkflowRunDeliveryByCommandId,
  type GenerationCompatibilityShadow,
  getWorkflowFilePath,
  getWorkflowLifecycleKey,
  getWorkflowRunFilePath,
  getWorkflowRunsDirectory,
  migrateCanvasGenerationModelConfigIds,
  normalizeWorkflowForPersistence,
  notifyWorkflowDocumentUpdated,
  notifyWorkflowRunUpdated,
  observeGenerationCompatibility,
  readStoredWorkflow,
  readWorkflowFile,
  readWorkflowRunFile,
  readWorkflowRunFileUnlocked,
  readWorkflowRunRecordUnlocked,
  type WorkflowRunPrivateMetadata,
  withStoredWorkflowLock,
} from './workflowRepositorySupport'
import {
  createAutomaticSelectionUpdate,
  createMissingSelectionUpdate,
  hasAutomaticSelectionCandidate,
  preserveServerOwnedSelectionState,
} from './workflowSelectionPersistence'
import {
  type CommitGeneratedTextDocumentRequest,
  type CommitGeneratedTextDocumentResult,
  commitGeneratedTextDocument,
} from './workflowTextDocumentPersistence'

export type {
  MarkWorkflowSelectionMissingRequest,
  SaveWorkflowRequest,
  SelectWorkflowRunRequest,
  WorkflowProjectExistenceAssertion,
  WorkflowRepositoryOptions,
} from './canvasCommandPersistence'

export {
  StaleWorkflowRevisionError,
  WorkflowNotFoundError,
  WorkflowRunAlreadyExistsError,
  WorkflowRunNotFoundError,
  WorkflowValidationError,
} from './workflowRepositoryErrors'

const terminalRunStatuses = new Set<WorkflowNodeRun['status']>([
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'interrupted',
])

const allowAnyProject: WorkflowProjectExistenceAssertion = async () => undefined

export class WorkflowRepository {
  readonly dataDirectory: string
  readonly workflowsDirectory: string
  readonly workflowRunsDirectory: string

  private readonly publicationRecoveries = new Set<(workflow: WorkflowDocument, activeCommandId?: string) => Promise<void>>()
  registerCanvasPublicationRecovery(recover: (workflow: WorkflowDocument, activeCommandId?: string) => Promise<void>): () => void {
    this.publicationRecoveries.add(recover)
    return () => { this.publicationRecoveries.delete(recover) }
  }
  private readonly recoverPublicationRecords = async (workflow: WorkflowDocument, activeCommandId?: string): Promise<void> => {
    for (const recover of this.publicationRecoveries) await recover(workflow, activeCommandId)
  }
  async recoverCanvasPublications(workflowId: string): Promise<void> {
    if (!this.publicationRecoveries.size) return
    const workflowPath = getWorkflowFilePath(this.workflowsDirectory, workflowId)
    await serializeJsonPathOperation(workflowPath, async () => {
      const workflow = await readWorkflowFile(workflowPath)
      await this.assertProjectExists(workflow.projectId)
      await this.recoverPublicationRecords(workflow)
    })
  }

  private readonly documentObservers = new Set<(workflow: WorkflowDocument | undefined, workflowId: string) => void>()
  observeDocuments(listener: (workflow: WorkflowDocument | undefined, workflowId: string) => void): () => void {
    this.documentObservers.add(listener)
    return () => {
      this.documentObservers.delete(listener)
    }
  }
  private observeDocument(workflow: WorkflowDocument | undefined, workflowId: string): void {
    for (const listener of this.documentObservers) {
      try {
        listener(workflow, workflowId)
      } catch {
        /* Derived indexes cannot fail a durable graph operation. */
      }
    }
  }
  private readonly now: () => string
  private readonly frameInputValidation: WorkflowRepositoryOptions['frameInputValidation']
  private readonly assertProjectExists: WorkflowProjectExistenceAssertion
  private readonly onWorkflowUpdated: (workflow: WorkflowDocument) => void
  private readonly onRunUpdated: (run: WorkflowNodeRun) => void
  private readonly onSelectionUpdated: (event: Extract<WorkflowEvent, { type: 'selection_updated' }>) => void
  private readonly canvasMutationBatch: boolean
  private readonly generationRuntimeV2: boolean
  private readonly listGenerationRuntimeNodeIds: (workflowId: string) => Promise<readonly string[]>
  readonly legacyWorkflowRunReadEnabled: boolean
  private readonly generationCompatibilityShadows = new Map<string, GenerationCompatibilityShadow>()

  constructor(options: WorkflowRepositoryOptions) {
    this.dataDirectory = resolve(options.dataDirectory)
    this.workflowsDirectory = join(this.dataDirectory, 'workflows')
    this.workflowRunsDirectory = join(this.dataDirectory, 'workflow-runs')
    this.now = options.now ?? (() => new Date().toISOString())
    this.frameInputValidation = options.frameInputValidation
    this.canvasMutationBatch = options.canvasMutationBatch ?? process.env.HOODMAGIC_CANVAS_MUTATION_BATCH !== '0'
    this.generationRuntimeV2 = options.generationRuntimeV2 ?? false
    this.listGenerationRuntimeNodeIds = options.listGenerationRuntimeNodeIds ?? (async () => [])
    this.legacyWorkflowRunReadEnabled = options.legacyWorkflowRunReadEnabled ?? true
    this.assertProjectExists = options.assertProjectExists ?? allowAnyProject
    this.onWorkflowUpdated = (workflow) => {
      this.observeDocument(workflow, workflow.id)
      options.onWorkflowUpdated?.(workflow)
    }
    this.onRunUpdated = options.onRunUpdated ?? (() => undefined)
    this.onSelectionUpdated = options.onSelectionUpdated ?? (() => undefined)
  }

  async getPrimaryWorkflow(
    projectId: string,
    createInitialWorkflow: (projectId: string, createdAt: string) => WorkflowDocument = createPrimaryWorkflow,
  ): Promise<WorkflowDocument> {
    const initial = initializeWorkflowTextDocumentGuards(normalizeWorkflowForPersistence(createInitialWorkflow(projectId, this.now())))
    const workflowPath = getWorkflowFilePath(this.workflowsDirectory, initial.id)

    return this.withWorkflowSubmission(initial.id, async () => {
      await this.assertProjectExists(projectId)
      return serializeJsonPathOperation(workflowPath, async () => {
        await mkdir(this.workflowsDirectory, { recursive: true })
        if (existsSync(workflowPath)) {
          const existing = await readWorkflowFile(workflowPath)
          this.observeDocument(existing, existing.id)
          return existing
        }

        await atomicWriteJson(workflowPath, initial)
        this.observeDocument(initial, initial.id)
        return initial
      })
    })
  }

  async deletePrimaryWorkflow(projectId: string): Promise<void> {
    const workflowId = createPrimaryWorkflow(projectId).id
    await deleteWorkflowStorage({
      workflowId,
      workflowPath: getWorkflowFilePath(this.workflowsDirectory, workflowId),
      workflowRunsDirectory: this.workflowRunsDirectory,
      beforeDelete: this.recoverPublicationRecords,
    })
    this.generationCompatibilityShadows.delete(workflowId)
    this.observeDocument(undefined, workflowId)
  }

  async getWorkflow(workflowId: string): Promise<WorkflowDocument> {
    const workflow = await readStoredWorkflow({ workflowId, workflowsDirectory: this.workflowsDirectory })
    await this.assertProjectExists(workflow.projectId)
    this.observeDocument(workflow, workflow.id)
    return workflow
  }

  async migrateCanvasGenerationModelConfigIds(workflowId: string, migrate: CanvasGenerationModelConfigMigration) {
    await this.getWorkflow(workflowId)
    return migrateCanvasGenerationModelConfigIds({
      workflowId,
      workflowsDirectory: this.workflowsDirectory,
      now: this.now,
      onWorkflowUpdated: this.onWorkflowUpdated,
      migrate,
    })
  }

  publishPreparedWorkflow(workflow: WorkflowDocument): void {
    notifyWorkflowDocumentUpdated(this.onWorkflowUpdated, workflow)
  }

  async adoptEditProject(
    request: { workflowId: string; nodeId: string; expectedGraphRevision: number },
    prepare: (workflow: WorkflowDocument, node: WorkflowEditSequenceNode) => Promise<string>,
  ): Promise<string> {
    const path = getWorkflowFilePath(this.workflowsDirectory, request.workflowId)
    const result = await this.withWorkflowSubmission(request.workflowId, () => serializeJsonPathOperation(path, async () => {
      const workflow = await readWorkflowFile(path)
      await this.assertProjectExists(workflow.projectId)
      await this.recoverPublicationRecords(workflow)
      const node = workflow.nodes.find(item => item.id === request.nodeId)
      if (node?.type !== 'edit_sequence') throw new Error('edit_project_canvas_node_missing')
      if (!node.data.editProjectId && workflow.revision !== request.expectedGraphRevision)
        throw new StaleWorkflowRevisionError(request.expectedGraphRevision, workflow)
      const projectId = await prepare(workflow, node)
      if (node.data.editProjectId) {
        if (node.data.editProjectId !== projectId) throw new Error('edit_project_canvas_link_conflict')
        return { projectId }
      }
      if (!Number.isSafeInteger(workflow.revision + 1)) throw new Error('edit_project_canvas_revision_exhausted')
      const saved: WorkflowDocument = {
        ...workflow, revision: workflow.revision + 1, updatedAt: this.now(),
        nodes: workflow.nodes.map(item => item === node ? { ...node, data: { ...node.data, editProjectId: projectId } } : item),
      }
      assertValidWorkflowDocument(saved)
      await atomicWriteJson(path, saved)
      return { projectId, saved }
    }))
    if (result.saved) notifyWorkflowDocumentUpdated(this.onWorkflowUpdated, result.saved)
    return result.projectId
  }

  async saveWorkflow(request: SaveWorkflowRequest): Promise<WorkflowDocument> {
    const saved = await persistWorkflowDocument(request, {
      beforeMutation: this.recoverPublicationRecords,
      workflowsDirectory: this.workflowsDirectory,
      assertProjectExists: this.assertProjectExists,
      now: this.now,
      frameInputValidation: this.frameInputValidation,
    })
    this.observeDocument(saved, saved.id)
    return saved
  }

  async commitGeneratedTextDocument(
    request: CommitGeneratedTextDocumentRequest,
  ): Promise<CommitGeneratedTextDocumentResult> {
    return commitGeneratedTextDocument(request, {
      now: this.now,
      onWorkflowUpdated: this.onWorkflowUpdated,
      workflowsDirectory: this.workflowsDirectory,
    })
  }
  prepareCanvasSequenceCommand(current: WorkflowDocument, command: CanvasCommandEnvelope) {
    return prepareCanvasSequenceOutputCommand(current, command, this.frameInputValidation)
  }

  async applyCanvasCommand(
    command: CanvasCommandEnvelope,
    publication?: Readonly<{
      notify: boolean
      preparedImportNodeIds?: readonly string[]
      preparedImportReferences?: import('./CanvasFrameInputValidation').PreparedCanvasImportReferences
      preparePublication?: () => Promise<void>
      finishPublication?: (workflow: WorkflowDocument) => Promise<void>
    }>,
  ): Promise<CanvasCommandResult> {
    const workflowPath = getWorkflowFilePath(this.workflowsDirectory, command.workflowId)
    const removed = new Set(command.operations.flatMap(op => op.type === 'remove_nodes' ? op.nodeIds : []))
    let before: WorkflowDocument | undefined
    const persist =
      removed.size || this.canvasMutationBatch || publication?.preparePublication || publication?.finishPublication ||
      command.operations.some(operation => operation.type === 'sequence_patch' ||
        ((operation.type === 'add_nodes' || operation.type === 'restore_nodes') && operation.nodes.some(node => node.type === 'edit_sequence')))
        ? persistCanvasCommand
        : persistCanvasMutationAdapter
    const result = await persist(command, {
      workflowPath,
      beforeMutation: async (current, commandId) => {
        await this.recoverPublicationRecords(current, commandId)
        before = current
      },
      ...(publication?.preparePublication ? { preparePublication: publication.preparePublication } : {}),
      ...(publication?.preparedImportReferences
        ? { preparedImportReferences: publication.preparedImportReferences }
        : {}),
      ...(removed.size || publication?.finishPublication ? {
        finishPublication: async (saved: WorkflowDocument) => {
          // Still under the graph lock. A failed second write can be retried
          // from the command receipt, without repeating the deletion.
          if (removed.size && existsSync(join(this.dataDirectory, 'edit-projects', 'projects.json'))) {
            const { detachRemovedEditProjects } = await import('../editProjects/EditProjectService')
            await detachRemovedEditProjects(this.dataDirectory, saved, removed, before)
          }
          await publication?.finishPublication?.(saved)
        },
      } : {}),
      now: this.now,
      readWorkflow: async () => {
        const workflow = await readWorkflowFile(workflowPath)
        await this.assertProjectExists(workflow.projectId)
        return workflow
      },
      assertValidWorkflow: (workflow) => assertValidWorkflowDocument(workflow),
      frameInputValidation: this.frameInputValidation,
      nodeIdentityLedger: {
        ...(publication?.preparedImportNodeIds ? { preparedImportNodeIds: publication.preparedImportNodeIds } : {}),
        workflowsDirectory: this.workflowsDirectory,
        listHistoricalNodeIds: async (workflowId) => [
          ...(await this.listRuns(workflowId)).map((run) => run.nodeId),
          ...(await this.listGenerationRuntimeNodeIds(workflowId)),
        ],
      },
    })
    // Cross-store publications announce their graph only after originals, V1 and
    // the durable operation receipt have all committed. Ordinary commands retain
    // their existing immediate notification behavior.
    if (!result.duplicate && publication?.notify !== false)
      notifyWorkflowDocumentUpdated(this.onWorkflowUpdated, result.workflow)
    return result
  }

  async saveRun(run: WorkflowNodeRun, metadata: WorkflowRunPrivateMetadata = {}): Promise<WorkflowNodeRun> {
    this.assertLegacyWorkflowRunStorageAvailable()
    const runPath = getWorkflowRunFilePath(this.workflowRunsDirectory, run.workflowId, run.id)
    return serializeJsonPathOperation(runPath, async () => {
      await mkdir(getWorkflowRunsDirectory(this.workflowRunsDirectory, run.workflowId), { recursive: true })
      if (existsSync(runPath)) {
        throw new WorkflowRunAlreadyExistsError(run.workflowId, run.id)
      }
      const envelope = createWorkflowRunEnvelope(run, metadata)
      await atomicWriteJson(runPath, envelope)
      return envelope.run
    })
  }

  async updateRun(
    workflowId: string,
    runId: string,
    update: (run: WorkflowNodeRun) => WorkflowNodeRun | Promise<WorkflowNodeRun>,
  ): Promise<WorkflowNodeRun> {
    this.assertLegacyWorkflowRunStorageAvailable()
    const runPath = getWorkflowRunFilePath(this.workflowRunsDirectory, workflowId, runId)
    const result = await serializeJsonPathOperation(runPath, async () => {
      if (!existsSync(runPath)) {
        throw new WorkflowRunNotFoundError(workflowId, runId)
      }

      const current = await readWorkflowRunRecordUnlocked(runPath)
      if (terminalRunStatuses.has(current.run.status)) {
        return { run: current.run, changed: false }
      }
      const next = createWorkflowRunEnvelope(await update(current.run), current.private)
      if (JSON.stringify(next.run) === JSON.stringify(current.run)) {
        return { run: current.run, changed: false }
      }
      await atomicWriteJson(runPath, next)
      return { run: next.run, changed: true }
    })
    const updated = result.run
    if (updated.status === 'succeeded') {
      await this.applyAutomaticSelection(updated)
    }
    if (result.changed) notifyWorkflowRunUpdated(this.onRunUpdated, updated)
    return updated
  }

  async applyAutomaticSelection(run: WorkflowNodeRun): Promise<WorkflowDocument | undefined> {
    this.assertLegacyWorkflowRunStorageAvailable()
    if (!hasAutomaticSelectionCandidate(run)) return undefined
    const workflowPath = getWorkflowFilePath(this.workflowsDirectory, run.workflowId)
    return serializeJsonPathOperation(workflowPath, async () => {
      if (!existsSync(workflowPath)) return undefined
      const workflow = await readWorkflowFile(workflowPath)
      const nodeRuns = await this.listRuns(run.workflowId, run.nodeId)
      const update = createAutomaticSelectionUpdate(workflow, run, nodeRuns, this.now())
      if (!update) return workflow
      assertValidWorkflowDocument(update.workflow)
      await atomicWriteJson(workflowPath, update.workflow)
      this.onWorkflowUpdated(update.workflow)
      this.onSelectionUpdated(update.event)
      return update.workflow
    })
  }

  async markSelectionArtifactMissing(request: MarkWorkflowSelectionMissingRequest): Promise<WorkflowDocument> {
    this.assertLegacyWorkflowRunStorageAvailable()
    const workflowPath = getWorkflowFilePath(this.workflowsDirectory, request.workflowId)
    return serializeJsonPathOperation(workflowPath, async () => {
      if (!existsSync(workflowPath)) {
        throw new WorkflowNotFoundError(request.workflowId)
      }

      const workflow = await readWorkflowFile(workflowPath)
      const update = createMissingSelectionUpdate(workflow, request.nodeId, request.artifactId, this.now())
      if (!update) return workflow
      assertValidWorkflowDocument(update.workflow)
      await atomicWriteJson(workflowPath, update.workflow)
      this.onWorkflowUpdated(update.workflow)
      this.onSelectionUpdated(update.event)
      return update.workflow
    })
  }

  async enrichTerminalRunOutput(
    workflowId: string,
    runId: string,
    taskId: string,
    enrichment: Readonly<{ localFilePath?: string; localFileUrl?: string }>,
  ): Promise<WorkflowNodeRun> {
    this.assertLegacyWorkflowRunStorageAvailable()
    const runPath = getWorkflowRunFilePath(this.workflowRunsDirectory, workflowId, runId)
    const result = await serializeJsonPathOperation(runPath, async () => {
      if (!existsSync(runPath)) {
        throw new WorkflowRunNotFoundError(workflowId, runId)
      }

      const current = await readWorkflowRunRecordUnlocked(runPath)
      if (
        current.run.mediaKind === 'image' ||
        !terminalRunStatuses.has(current.run.status) ||
        current.run.taskId !== taskId ||
        (!enrichment.localFilePath && !enrichment.localFileUrl)
      ) {
        return { run: current.run, changed: false }
      }

      const output = current.run.output ?? {
        availability: 'missing' as const,
        createdAt: current.run.completedAt ?? current.run.updatedAt,
      }
      const enrichedOutput = {
        ...output,
        availability: 'available' as const,
        ...(enrichment.localFilePath ? { localFilePath: enrichment.localFilePath } : {}),
        ...(enrichment.localFileUrl ? { localFileUrl: enrichment.localFileUrl } : {}),
      }
      if (JSON.stringify(enrichedOutput) === JSON.stringify(output)) {
        return { run: current.run, changed: false }
      }

      const next = createWorkflowRunEnvelope({ ...current.run, output: enrichedOutput }, current.private)
      await atomicWriteJson(runPath, next)
      return { run: next.run, changed: true }
    })
    if (result.changed) notifyWorkflowRunUpdated(this.onRunUpdated, result.run)
    return result.run
  }

  async getRun(workflowId: string, runId: string): Promise<WorkflowNodeRun> {
    this.assertLegacyWorkflowRunStorageAvailable()
    const runPath = getWorkflowRunFilePath(this.workflowRunsDirectory, workflowId, runId)
    return serializeJsonPathOperation(runPath, async () => {
      if (!existsSync(runPath)) {
        throw new WorkflowRunNotFoundError(workflowId, runId)
      }
      return readWorkflowRunFileUnlocked(runPath)
    })
  }

  async listRuns(workflowId: string, nodeId?: string): Promise<WorkflowNodeRun[]> {
    if (!this.legacyWorkflowRunReadEnabled) {
      this.generationCompatibilityShadows.delete(workflowId)
      return []
    }
    const directory = getWorkflowRunsDirectory(this.workflowRunsDirectory, workflowId)
    if (!existsSync(directory)) {
      observeGenerationCompatibility(this.generationCompatibilityShadows, workflowId, [], this.generationRuntimeV2)
      return []
    }

    const fileNames = (await readdir(directory)).filter((fileName) => fileName.endsWith('.json'))
    const runs = await Promise.all(fileNames.map((fileName) => readWorkflowRunFile(join(directory, fileName))))
    observeGenerationCompatibility(this.generationCompatibilityShadows, workflowId, runs, this.generationRuntimeV2)
    return runs
      .filter((run) => nodeId === undefined || run.nodeId === nodeId)
      .sort(
        (left, right) =>
          right.createdAt.localeCompare(left.createdAt) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
      )
  }

  getGenerationCompatibilityShadow(workflowId: string): GenerationCompatibilityShadow | undefined {
    return this.generationCompatibilityShadows.get(workflowId)
  }

  async listAllRuns(): Promise<WorkflowNodeRun[]> {
    if (!this.legacyWorkflowRunReadEnabled) return []
    if (!existsSync(this.workflowRunsDirectory)) {
      return []
    }

    const entries = await readdir(this.workflowRunsDirectory, { withFileTypes: true })
    const runs = await Promise.all(
      entries.filter((entry) => entry.isDirectory()).map((entry) => this.listRuns(decodeURIComponent(entry.name))),
    )
    return runs.flat()
  }

  async findRunByCommandId(workflowId: string, commandId: string): Promise<WorkflowNodeRun | undefined> {
    return (await this.findCommandDeliveryById(workflowId, commandId))?.run
  }

  async findCommandDeliveryById(
    workflowId: string,
    commandId: string,
  ): Promise<{ run: WorkflowNodeRun; commandSignature?: string } | undefined> {
    if (!this.legacyWorkflowRunReadEnabled) return undefined
    return findWorkflowRunDeliveryByCommandId({
      workflowRunsDirectory: this.workflowRunsDirectory,
      workflowId,
      commandId,
    })
  }

  async selectRun(request: SelectWorkflowRunRequest): Promise<WorkflowDocument> {
    this.assertLegacyWorkflowRunStorageAvailable()
    const workflowPath = getWorkflowFilePath(this.workflowsDirectory, request.workflowId)
    return serializeJsonPathOperation(workflowPath, async () => {
      if (!existsSync(workflowPath)) {
        throw new WorkflowNotFoundError(request.workflowId)
      }

      const workflow = await readWorkflowFile(workflowPath)
      if (workflow.revision !== request.expectedRevision) {
        throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
      }
      const run = await this.getRun(request.workflowId, request.runId)
      if (run.id !== request.runId || run.workflowId !== request.workflowId || run.nodeId !== request.nodeId) {
        throw new WorkflowRunNotFoundError(request.workflowId, request.runId)
      }
      if (this.generationRuntimeV2 && run.mediaKind === 'image') {
        throw new Error('Legacy image output selection is read-only while image generation V2 is enabled.')
      }

      const nodes = pinWorkflowRunOutput(workflow, run, request)

      const selected: WorkflowDocument = {
        ...workflow,
        nodes: markDirectDownstreamStale(workflow, nodes, request.nodeId),
        revision: workflow.revision + 1,
        updatedAt: this.now(),
      }
      await atomicWriteJson(workflowPath, selected)
      return selected
    })
  }

  async withWorkflowLock<T>(workflowId: string, operation: (workflow: WorkflowDocument) => Promise<T>): Promise<T> {
    return withStoredWorkflowLock({
      workflowsDirectory: this.workflowsDirectory,
      workflowId,
      operation: async (workflow) => {
        await this.assertProjectExists(workflow.projectId)
        return operation(workflow)
      },
    })
  }

  /**
   * After the SQLite cutover the old workflow-run JSON directory is a
   * migration/rollback artifact.  Letting any repository method reopen it
   * would permit an unsequenced state or selection transition outside the
   * durable generation unit of work.
   */
  private assertLegacyWorkflowRunStorageAvailable(): void {
    if (!this.legacyWorkflowRunReadEnabled) {
      throw new Error('Legacy workflow-run JSON is unavailable after SQLite cutover.')
    }
  }

  async withWorkflowLifecycle<T>(workflowId: string, operation: () => Promise<T>): Promise<T> {
    return this.withWorkflowDeletion(workflowId, () => operation())
  }

  withWorkflowSubmission<T>(workflowId: string, operation: () => Promise<T>): Promise<T> {
    return withWorkflowSubmissionLease(getWorkflowLifecycleKey(this.dataDirectory, workflowId), workflowId, operation)
  }

  withWorkflowDeletion<T>(workflowId: string, operation: (owner: WorkflowDeletionOwner) => Promise<T>): Promise<T> {
    return withWorkflowDeletionGate(getWorkflowLifecycleKey(this.dataDirectory, workflowId), operation)
  }

  reopenWorkflowLifecycle(workflowId: string, owner: WorkflowDeletionOwner): boolean {
    return reopenWorkflowLifecycle(getWorkflowLifecycleKey(this.dataDirectory, workflowId), owner)
  }
}
