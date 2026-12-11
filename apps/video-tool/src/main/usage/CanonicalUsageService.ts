import { installAuxiliaryUsageWriter } from './AuxiliaryUsage'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { type GenerationArtifact, type GenerationRun, generationRunPurpose } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { CanonicalUsageError, mergeCanonicalUsageRecord, parseCanonicalUsageQuery } from '../../shared/usage/canonicalUsage'
import type { CanonicalUsagePage, CanonicalUsageProjectionHealth, CanonicalUsageQuery, CanonicalUsageSource } from '../../shared/usage/canonicalUsageTypes'
import { subscribePersistedGenerationEvents } from '../features/generation/GenerationStoreEvents'
import { subscribeVideoToolDataCommitted } from '../persistence/VideoToolDataEvents'
import type { CanonicalUsageObservation, CanonicalUsageStorePort } from './CanonicalUsageStoreContracts'
import { canonicalAttemptId, legacyAliasesForRun, projectDurableUsage, projectImageUsage, projectVideoUsage, type UsageCanvasOwnerResolver, type UsageOwnerResolution } from './CanonicalUsageProjection'
import { installCanonicalUsageReceiptWriter, type CanonicalUsageReceipt } from './CanonicalUsageReceiptEvents'
import { WorkflowNotFoundError } from '../workflows/workflowRepositoryErrors'
import { CanonicalUsageReceiptJournal } from './CanonicalUsageReceiptJournal'
import type { CanonicalTaskDetails, CanonicalTaskTarget } from '../../shared/usage/canonicalTaskDetails'
import { readCanonicalTaskDetails } from './CanonicalTaskDetailsReader'
import { readCanonicalVideoOutputFacts, type CanonicalVideoFactsProbe } from './CanonicalTaskVideoFacts'
import type { ImageTask } from '@hoodmagic/image-core'

export type CanonicalUsageServiceDependencies = Readonly<{
  store: CanonicalUsageStorePort
  dataDirectory: string
  dataPath: string
  readData(): Promise<VideoToolData>
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  inspectVideoFacts?: CanonicalVideoFactsProbe
  /** Supplied by the explicit Chat execution-owner repository, never by the current UI selection. */
  resolveRunOwner?(run: GenerationRun, data: VideoToolData): Promise<UsageOwnerResolution | undefined>
  sourceExists?(source: CanonicalUsageSource, data: VideoToolData): Promise<boolean>
  reportFailure?(code: string): void
}>

const missingFile = (error: unknown): boolean => error instanceof WorkflowNotFoundError || error !== null && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'
const fingerprint = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const isGenerationAttempt = (run: GenerationRun): boolean => generationRunPurpose(run) === 'generation' && run.submittedBy !== 'recovery'

/** One bounded Main projection queue, sharing the generation SQLite worker. No provider requests. */
export class CanonicalUsageService {
  private readonly store: CanonicalUsageStorePort
  private readonly journal: CanonicalUsageReceiptJournal
  private readonly unsubscribe: (() => void)[] = []
  private readonly changedListeners = new Set<() => void>()
  private readonly legacyFingerprints = new Map<string, string>()
  private readonly pendingRunIds = new Set<string>()
  private readonly pendingReceipts = new Set<Promise<void>>()
  private refreshPromise: Promise<void> | undefined
  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  private dirty = true
  private connected = false
  private disposed = false
  private initialOwnerScan = true
  private workspaceIds = new Set<string>()
  private projectionIssues = new Map<string, CanonicalUsageProjectionHealth['issues'][number]>()
  private lastSuccessfulAt: string | undefined
  private projectionStage: CanonicalUsageProjectionHealth['issues'][number]['stage'] = 'sources'

  private projectionFailure(stage: CanonicalUsageProjectionHealth['issues'][number]['stage'], error: unknown, identity: string = stage): void {
    const code = error instanceof CanonicalUsageError ? error.code : error instanceof SyntaxError ? 'usage_invalid_json' : 'usage_projection_failed'
    const diagnosticId = fingerprint([stage, identity, code]).slice(0, 16)
    this.projectionIssues.set(diagnosticId, { stage, code, diagnosticId })
    this.dependencies.reportFailure?.(`${stage}:${code}:${diagnosticId}`)
  }
  private projectionHealth(): CanonicalUsageProjectionHealth {
    return { state: this.projectionIssues.size ? 'incomplete' : 'complete', skippedRecords: [...this.projectionIssues.values()].filter(issue => issue.stage === 'record' || issue.stage === 'receipts').length,
      ...(this.lastSuccessfulAt ? { lastSuccessfulAt: this.lastSuccessfulAt } : {}), issues: [...this.projectionIssues.values()].slice(0, 20) }
  }

  constructor(private readonly dependencies: CanonicalUsageServiceDependencies) {
    this.store = dependencies.store
    this.journal = new CanonicalUsageReceiptJournal(dependencies.dataDirectory, dependencies.store)
  }

  connect(): void {
    if (this.connected) return
    if (this.disposed) throw new CanonicalUsageError('usage_closed', 'Usage storage is closed.')
    this.connected = true
    this.unsubscribe.push(installAuxiliaryUsageWriter((observation) => {
      const pending = this.store.canonicalUsage({ type: 'observe', input: observation })
      const settled = pending.then(() => { this.changed() })
      this.pendingReceipts.add(settled)
      void settled.then(() => this.pendingReceipts.delete(settled), () => this.pendingReceipts.delete(settled))
      return pending
    }))
    this.unsubscribe.push(installCanonicalUsageReceiptWriter((receipt) => {
      const pending = this.captureReceipt(receipt)
      this.pendingReceipts.add(pending)
      void pending.then(() => this.pendingReceipts.delete(pending), () => this.pendingReceipts.delete(pending))
      return pending
    }))
    this.unsubscribe.push(subscribePersistedGenerationEvents((event) => {
      if (this.pendingRunIds.size < 256) this.pendingRunIds.add(event.runId)
      this.invalidate()
    }))
    this.unsubscribe.push(subscribeVideoToolDataCommitted((path) => { if (resolve(path) === resolve(this.dependencies.dataPath)) this.invalidate() }))
  }

  subscribe(listener: () => void): () => void {
    this.changedListeners.add(listener)
    return () => { this.changedListeners.delete(listener) }
  }
  private changed(): void {
    for (const listener of this.changedListeners) { try { listener() } catch { this.dependencies.reportFailure?.('usage_change_listener_failed') } }
  }
  private invalidate(): void {
    if (this.disposed) return
    this.dirty = true
    if (this.refreshTimer) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      void this.refresh().catch(() => { this.dependencies.reportFailure?.('usage_projection_failed'); this.changed() })
    }, 75)
    this.refreshTimer.unref?.()
  }

  async initialize(): Promise<void> { this.connect(); await this.refresh() }
  async refresh(): Promise<void> {
    if (this.disposed) throw new CanonicalUsageError('usage_closed', 'Usage storage is closed.')
    if (this.refreshPromise) return this.refreshPromise
    let completed = false
    const operation = (async () => {
      if (this.projectionIssues.size) this.dirty = true
      this.projectionIssues.clear()
      this.projectionStage = 'receipts'
      await this.journal.reconcile((error, identity) => this.projectionFailure('receipts', error, identity)).catch(error => this.projectionFailure('receipts', error))
      this.projectionStage = 'auxiliary'
      // Helper operations have their own durable lifecycle, not generation events.
      // Always reconcile their bounded pages, including after a crash between stores.
      let auxiliaryCursor: string | undefined
      do {
        const page = await this.store.canonicalUsage({ type: 'scanAuxiliary', input: { ...(auxiliaryCursor ? { afterId: auxiliaryCursor } : {}) } })
        if (page.observations.length) await this.store.canonicalUsage({ type: 'observeBatch', input: { observations: page.observations } })
        auxiliaryCursor = page.nextCursor
      } while (auxiliaryCursor)
      this.projectionStage = 'sources'
      if (!this.dirty) return
      this.dirty = false
      try { await this.projectCurrentSources() } catch (error) { this.dirty = true; throw error }
    })()
    this.refreshPromise = operation
    try { await operation; completed = true; if (!this.projectionIssues.size) this.lastSuccessfulAt = new Date().toISOString() } catch (error) { this.projectionFailure(this.projectionStage, error); throw error } finally {
      if (this.refreshPromise === operation) this.refreshPromise = undefined
      if (completed && this.dirty && !this.disposed && !this.refreshTimer) this.invalidate()
    }
  }

  private canvasResolver(data: VideoToolData): UsageCanvasOwnerResolver {
    const workflows = new Map<string, Promise<WorkflowDocument | undefined>>()
    return async (workflowId, nodeId) => {
      if (!workflows.has(workflowId)) workflows.set(workflowId, this.dependencies.getWorkflow(workflowId).catch((error: unknown) => { if (missingFile(error)) return undefined; throw error }))
      const workflow = await workflows.get(workflowId)!
      if (!workflow) return { owner: null, sourceAvailability: 'deleted' }
      const item = data.workspaceItems.find((candidate) => candidate.kind === 'canvas' && candidate.workflowOwnerId === workflow.projectId)
      if (!item) return { owner: null, sourceAvailability: 'deleted' }
      return { owner: { kind: 'canvas', workspaceItemId: item.id, workflowId, nodeId }, sourceAvailability: workflow.nodes.some((node) => node.id === nodeId) ? 'available' : 'deleted' }
    }
  }

  private async runObservation(run: GenerationRun, data: VideoToolData, resolveCanvasOwner: UsageCanvasOwnerResolver): Promise<CanonicalUsageObservation> {
    const explicit = await this.dependencies.resolveRunOwner?.(run, data)
    // The persisted owner is authoritative even when no richer source resolver is
    // installed. A Chat execution partition is never a WorkflowDocument.
    const persistedOwner = run.owner
    const source = explicit ?? (persistedOwner?.kind === 'storyboard'
      ? { owner: persistedOwner, sourceAvailability: 'available' as const }
      : persistedOwner?.kind === 'chat'
        ? { owner: persistedOwner, sourceAvailability: data.workspaceItems.some((item) => item.id === persistedOwner.workspaceItemId && item.kind === 'chat') ? 'available' as const : 'deleted' as const }
        : await resolveCanvasOwner(run.workflowId, run.nodeId))
    const previous = await this.store.canonicalUsage({ type: 'findAlias', input: { alias: { kind: 'run', id: run.id } } })
    const runtimeBinding = run.configurationSnapshot.runtimeBinding
    const bindingModelId = runtimeBinding !== null && typeof runtimeBinding === 'object' && !Array.isArray(runtimeBinding) && 'modelConfigId' in runtimeBinding ? runtimeBinding.modelConfigId : undefined
    const modelId = run.configurationSnapshot.modelConfigId ?? bindingModelId
    const knownModel = data.providerConfigurationV5?.mediaModelConfigs.find(model => model.id === modelId && model.mediaKind === run.mediaKind)
    const knownConnection = data.providerConfigurationV5?.providerConnections.find(connection => connection.id === knownModel?.providerConnectionId)
    const knownProvider = data.providerConfigurationV5?.providerProfiles.find(profile => profile.id === (run.configurationSnapshot.providerProfileId ?? knownConnection?.providerProfileId))
    let logicalRoot = run
    const seen = new Set<string>([run.id])
    while (!previous && logicalRoot.retrySourceRunId) {
      if (seen.has(logicalRoot.retrySourceRunId) || seen.size >= 100) throw new CanonicalUsageError('usage_retry_cycle', 'Invalid retry history.')
      seen.add(logicalRoot.retrySourceRunId)
      const parent = await this.store.canonicalUsage({ type: 'getRun', input: { runId: logicalRoot.retrySourceRunId } })
      if (!parent) break
      logicalRoot = parent
    }
    return projectDurableUsage({ run, source, logicalTaskId: previous?.logicalTaskId ?? canonicalAttemptId('run', logicalRoot.id), aliases: legacyAliasesForRun(run, data),
      ...(knownModel ? { modelLabelFallback: knownModel.upstreamModel } : {}),
      ...(knownProvider ? { providerLabelFallback: knownProvider.name } : {}),
      ...(run.artifactIds.length ? { artifacts: await this.dependencies.getArtifacts(run.id) } : {}),
    })
  }
  private async localLegacyAttempt(origin: Readonly<{ kind: string; runId?: string }> | undefined): Promise<boolean> {
    if (origin?.kind !== 'workflow' || !origin.runId) return true
    const run = await this.store.canonicalUsage({ type: 'getRun', input: { runId: origin.runId } })
    return !run || isGenerationAttempt(run)
  }
  private async imageObservation(task: ImageTask, data: VideoToolData, resolveCanvasOwner: UsageCanvasOwnerResolver): Promise<CanonicalUsageObservation> {
    const previous = await this.store.canonicalUsage({ type: 'findAlias', input: { alias: { kind: 'legacy_image_task', id: task.id } } })
    const observation = await projectImageUsage(task, data, resolveCanvasOwner, previous ?? undefined)
    // Once aliased to a durable run, receipts/facts update that canonical
    // execution. Reintroducing a legacy header would make newer receipts look
    // like a different projection kind and retain an older cumulative snapshot.
    return previous?.runId ? { ...observation, record: {
      ...previous, metrics: observation.record.metrics, observedAt: observation.record.observedAt,
    } } : observation
  }

  private async projectCurrentSources(): Promise<void> {
    const data = await this.dependencies.readData()
    const resolveCanvasOwner = this.canvasResolver(data)
    let modified = false
    const currentOwners = new Set(data.workspaceItems.map((item) => item.id))
    let previousOwners = [...this.workspaceIds]
    if (this.initialOwnerScan) {
      previousOwners = []
      let afterId: string | undefined
      do {
        const page = await this.store.canonicalUsage({ type: 'sourceWorkspaces', input: { ...(afterId ? { afterId } : {}), limit: 100 } })
        previousOwners.push(...page.ids); afterId = page.nextCursor
      } while (afterId)
    }
    for (const id of previousOwners) if (!currentOwners.has(id)) modified = Boolean(await this.store.canonicalUsage({ type: 'tombstoneSource', input: { workspaceItemId: id } })) || modified
    this.workspaceIds = currentOwners
    this.initialOwnerScan = false
    // Each source is committed independently. A malformed historical record must
    // not roll back unrelated valid attempts or make both settings pages unreadable.
    const observe = async (identity: string, project: () => Promise<CanonicalUsageObservation>, mark?: readonly [string, string]) => {
      let observation: CanonicalUsageObservation
      try { observation = await project() } catch (error) { this.projectionFailure('record', error, identity); return }
      try { await this.store.canonicalUsage({ type: 'observe', input: observation }) } catch (error) {
        if (!(error instanceof CanonicalUsageError) && !(error instanceof Error && /^usage_(?:invalid|identity|snapshot|alias|retry)/u.test(String((error as Error & { code?: string }).code)))) throw error
        this.projectionFailure('record', error, identity); return
      }
      if (mark) this.legacyFingerprints.set(mark[0], mark[1])
      modified = true
    }
    for (const task of data.imageTasks) {
      if (!await this.localLegacyAttempt(task.request.origin)) continue
      const key = `image:${task.id}`, signature = fingerprint([task, data.usageRecords.find(record => record.mediaKind === 'image' && record.taskId === task.id), data.imageArtifacts.filter(artifact => artifact.taskId === task.id)])
      if (this.legacyFingerprints.get(key) !== signature) await observe(key, () => this.imageObservation(task, data, resolveCanvasOwner), [key, signature])
    }
    for (const task of data.tasks) {
      if (!await this.localLegacyAttempt(task.origin)) continue
      const key = `video:${task.id}`, signature = fingerprint([task, data.usageRecords.find(record => record.mediaKind === 'video' && record.taskId === task.id)])
      if (this.legacyFingerprints.get(key) !== signature) await observe(key, async () => projectVideoUsage(task, data, resolveCanvasOwner, task.localFilePath ? await (this.dependencies.inspectVideoFacts ?? readCanonicalVideoOutputFacts)(task.localFilePath) : undefined), [key, signature])
    }
    const pending = [...this.pendingRunIds]; this.pendingRunIds.clear()
    const visited = new Set<string>()
    for (const runId of pending) {
      const run = await this.store.canonicalUsage({ type: 'getRun', input: { runId } })
      if (run && isGenerationAttempt(run)) { visited.add(run.id); await observe(`run:${run.id}`, () => this.runObservation(run, data, resolveCanvasOwner)) }
    }
    let afterRunId: string | undefined
    do {
      const page = await this.store.canonicalUsage({ type: 'scanRuns', input: { changedOnly: true, ...(afterRunId ? { afterRunId } : {}), limit: 100 } })
      for (const run of page.runs) if (isGenerationAttempt(run) && !visited.has(run.id)) await observe(`run:${run.id}`, () => this.runObservation(run, data, resolveCanvasOwner))
      afterRunId = page.nextCursor
    } while (afterRunId)
    if (modified) this.changed()
  }

  private async captureReceipt(receipt: CanonicalUsageReceipt): Promise<void> {
    if (this.disposed) throw new CanonicalUsageError('usage_closed', 'Usage receipt storage is closed.')
    const data = await this.dependencies.readData(), resolveCanvasOwner = this.canvasResolver(data)
    let observation: CanonicalUsageObservation | undefined
    if (receipt.target.kind === 'run') {
      const run = await this.store.canonicalUsage({ type: 'getRun', input: { runId: receipt.target.id } })
      if (run && !isGenerationAttempt(run)) return
      if (run) observation = await this.runObservation(run, data, resolveCanvasOwner)
    } else if (receipt.target.kind === 'legacy_image_task') {
      const task = data.imageTasks.find((item) => item.id === receipt.target.id)
      if (task && !await this.localLegacyAttempt(task.request.origin)) return
      if (task) observation = await this.imageObservation(task, data, resolveCanvasOwner)
    } else {
      const task = data.tasks.find((item) => item.id === receipt.target.id)
      if (task && !await this.localLegacyAttempt(task.origin)) return
      if (task) observation = await projectVideoUsage(task, data, resolveCanvasOwner)
    }
    if (!observation) {
      const previous = await this.store.canonicalUsage({ type: 'findAlias', input: { alias: receipt.target } })
      if (previous) observation = { record: previous, aliases: [receipt.target] }
      // Connection tests/adoption have no accepted generation run and cannot impersonate one.
      else if (receipt.target.kind === 'run') return
      else throw new CanonicalUsageError('usage_receipt_source_missing', 'The accepted usage source is missing.')
    }
    const record = mergeCanonicalUsageRecord(observation.record, { ...observation.record, metrics: receipt.metrics, observedAt: receipt.observedAt })
    await this.journal.append({ ...observation, record })
    if (receipt.target.kind === 'legacy_image_task') this.legacyFingerprints.delete(`image:${receipt.target.id}`)
    this.dirty = true
    this.changed()
  }

  async query(input: CanonicalUsageQuery): Promise<CanonicalUsagePage> {
    const query = parseCanonicalUsageQuery(input)
    // A projection failure may leave a useful prior ledger. Reading the store is
    // still mandatory: a database/schema failure must never become an empty page.
    await this.refresh().catch(error => { if (this.disposed) throw error })
    const page = await this.store.canonicalUsage({ type: 'query', input: query })
    // Reuse one data snapshot for this bounded page. Output facts use the same
    // allowlisted projection as task details, without exposing source paths.
    const data = await this.dependencies.readData().catch(() => undefined)
    if (!data) return { ...page, projection: this.projectionHealth() }
    const items = await Promise.all(page.items.map(async (record) => {
      if (!record.owner) return record
      try {
        const details = await readCanonicalTaskDetails(
          { ...(record.owner.kind === 'storyboard' ? { bookId: record.owner.bookId, cellId: record.owner.cellId } : { workspaceItemId: record.owner.workspaceItemId }), attemptId: record.attemptId },
          { ...this.dependencies, readData: async () => data, includeAttempts: false },
        )
        return { ...record, outputs: details.outputs }
      } catch {
        // A single historical source may be gone; keep the attempt visible.
        return record
      }
    }))
    return { ...page, items, projection: this.projectionHealth() }
  }
  async readTaskDetails(target: CanonicalTaskTarget): Promise<CanonicalTaskDetails> {
    await this.refresh()
    return readCanonicalTaskDetails(target, this.dependencies)
  }
  async locate(attemptId: string): Promise<CanonicalUsageSource> {
    await this.refresh()
    const record = await this.store.canonicalUsage({ type: 'get', input: { attemptId } })
    if (!record || !record.owner || record.sourceAvailability !== 'available') return { available: false, reason: record?.sourceAvailability === 'deleted' ? 'deleted' : 'unresolved' }
    const data = await this.dependencies.readData()
    const owner = record.owner
    if (owner.kind !== 'storyboard' && !data.workspaceItems.some((item) => item.id === owner.workspaceItemId && item.kind === owner.kind)) return { available: false, reason: 'deleted' }
    const aliases = await this.store.canonicalUsage({ type: 'getAliases', input: { attemptId } })
    const legacy = aliases.find((alias) => alias.kind === 'legacy_image_task' || alias.kind === 'legacy_video_task')
    const source: CanonicalUsageSource = { available: true, owner, ...(record.runId ? { runId: record.runId } : {}), ...(legacy ? { legacyTaskId: legacy.id } : {}) }
    if (owner.kind === 'canvas') {
      const resolved = await this.canvasResolver(data)(owner.workflowId, owner.nodeId)
      if (resolved.sourceAvailability !== 'available') return { available: false, reason: 'deleted' }
    } else if (legacy && !data.imageTasks.some((item) => item.id === legacy.id) && !data.tasks.some((item) => item.id === legacy.id)) return { available: false, reason: 'deleted' }
    if (this.dependencies.sourceExists && !(await this.dependencies.sourceExists(source, data))) return { available: false, reason: 'deleted' }
    return source
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    for (const unsubscribe of this.unsubscribe.splice(0)) unsubscribe()
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
    this.disposed = true
    await this.refreshPromise?.catch(() => this.dependencies.reportFailure?.('usage_projection_pending_at_shutdown'))
    await Promise.allSettled([...this.pendingReceipts])
    // Corrupt/pending receipt files are retained for diagnosis. They must not leave
    // the SQLite worker open or force the user to terminate an otherwise saved app.
    await this.journal.reconcile().catch(() => this.dependencies.reportFailure?.('usage_receipts_pending_at_shutdown'))
    this.changedListeners.clear()
  }
}
