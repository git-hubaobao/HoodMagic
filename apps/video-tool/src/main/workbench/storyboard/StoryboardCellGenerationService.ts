import type { StoryboardCanvasSubmission } from '../../workflows/StoryboardCanvasIntent'
import type { StoryboardCanvasBinding, StoryboardGenerationRecord } from './StoryboardStoreContracts'
import { matchesCanvasRun, type StoryboardCanvasJournal } from './StoryboardCanvasOwnership'
import { publishTextStageTiming } from '../../features/generation/text/TextRequestContractEvidence'
import { nativeDomainPreflight } from '../../persistence/NativeDomainPreflight'
import {
  type GenerationArtifact,
  type GenerationRun,
  generationOwnerForExecution,
  immutableJsonSnapshot,
  type JsonObject,
  type StartGenerationCommand,
} from '@hoodmagic/generation-core'
import type {
  StoryboardApi,
  StoryboardCellAddress,
  StoryboardCellVersion,
  StoryboardDiagnostic,
  StoryboardGenerationRequest,
  StoryboardGenerationView,
  StoryboardWriteGuard,
} from '../../../shared/workbench/storyboardContracts'
import {
  parseStoryboardAddress,
  StoryboardInputError,
  storyboardIdentity,
  storyboardInteger,
  storyboardRecord,
} from '../../../shared/workbench/storyboardValidation'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'

/** Safe immutable binding identity; endpoint/authentication material never enters a cell recipe. */
export type StoryboardVideoBindingIdentity = Readonly<{
  modelConfigId: string
  providerProfileId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: number
  upstreamModel: string
  capabilityFingerprint: string
}>
export type StoryboardPreparedInvocation = Readonly<{
  mediaKind: 'text' | 'image' | 'audio' | 'video'
  inputSnapshot: JsonObject
  configurationSnapshot: JsonObject
  dependencyGuard: StoryboardWriteGuard
  contextToken: string
  contentIds: readonly string[]
  imageContentIds?: readonly string[]
  diagnostics: readonly StoryboardDiagnostic[]
  /** Column meaning is relevant to placement; presentation order and row labels are not. */
  adoptionColumnSemantics?: readonly Readonly<{ columnId: string; fingerprint: string }>[]
  previousRowId?: string | null
  promptAssets?: readonly Readonly<{ columnId: string; cellId: string; slotId: string; versionId: string; role: string }>[]
  historySource?: Readonly<{ sourceVersionId: string; sourceRunId: string }>
  videoBindingIdentity?: StoryboardVideoBindingIdentity
  videoProductMode?: 'reference'
}>
export type StoryboardCellGenerationDependencies = Readonly<{
  store: WorkbenchStorePort
  host: GenerationRuntimeHost
  prepare(target: StoryboardCellAddress): Promise<StoryboardPreparedInvocation>
  submitCanvas?(submission: StoryboardCanvasSubmission): Promise<GenerationRun>
  bindForSubmission?(command: StartGenerationCommand, canvas?: { binding: StoryboardCanvasBinding; assetId?: string }): Promise<void>
  materialize(run: GenerationRun, artifact: GenerationArtifact, record: StoryboardGenerationRecord): Promise<StoryboardCellVersion>
  changed(view: StoryboardGenerationView): void
  adopted(receipt: import('../../../shared/workbench/storyboardContracts').StoryboardCommandReceipt): void
  reportFailure?(code: string): void
}>

export class StoryboardCellGenerationService {
  private readonly pending = new Map<string, { fingerprint: string; task: Promise<StoryboardGenerationView> }>()
  private readonly completions = new Map<string, Promise<void>>()
  private initialization: Promise<void> | undefined
  private readonly unsubscribe: () => void
  constructor(private readonly dependencies: StoryboardCellGenerationDependencies) {
    this.unsubscribe = dependencies.host.registerRunUpdatedListener((run) => {
      if (run.owner?.kind !== 'storyboard' && run.owner?.kind !== 'canvas') return
      void this.synchronize(run).catch(() => dependencies.reportFailure?.('storyboard_result_sync_pending'))
    })
  }
  readonly preview: StoryboardApi['previewStoryboardCellGeneration'] = async (target) => {
    const prepared = await this.dependencies.prepare(parseStoryboardAddress(target))
    return { contextToken: prepared.contextToken, diagnostics: prepared.diagnostics }
  }
  readonly start: StoryboardApi['startStoryboardCellGeneration'] = (input) => {
    storyboardRecord(input, [
      'commandId',
      'target',
      'expectedValueRevision',
      'expectedDraftRevision',
      'expectedContextToken',
      'coverPreparationOperationId',
    ])
    const request: StoryboardGenerationRequest = {
      commandId: storyboardIdentity(input.commandId),
      target: parseStoryboardAddress(input.target),
      expectedValueRevision: storyboardInteger(input.expectedValueRevision),
      expectedDraftRevision: storyboardInteger(input.expectedDraftRevision),
      expectedContextToken: storyboardIdentity(input.expectedContextToken),
      ...(input.coverPreparationOperationId === undefined ? {} : { coverPreparationOperationId: storyboardIdentity(input.coverPreparationOperationId) }),
    }
    return this.startPrepared(request)
  }
  /** Main-only recipe preparation. Renderer never supplies snapshots. */
  startPrepared(
    request: StoryboardGenerationRequest,
    prepare?: () => Promise<StoryboardPreparedInvocation>,
    sourceVersionId?: string,
  ): Promise<StoryboardGenerationView> {
    const fingerprint = workbenchFingerprint(sourceVersionId ? { request, sourceVersionId } : request),
      pending = this.pending.get(request.commandId)
    if (pending) {
      if (pending.fingerprint !== fingerprint)
        throw new StoryboardInputError('storyboard_command_conflict', 'The same command has different input.')
      return pending.task
    }
    const task = this.startOnce(request, fingerprint, prepare)
    this.pending.set(request.commandId, { fingerprint, task })
    void task
      .finally(() => {
        if (this.pending.get(request.commandId)?.task === task) this.pending.delete(request.commandId)
      })
      .catch(() => {})
    return task
  }
  private async startOnce(
    request: StoryboardGenerationRequest,
    fingerprint: string,
    prepare?: () => Promise<StoryboardPreparedInvocation>,
  ): Promise<StoryboardGenerationView> {
    // Startup recovery owns the admission check before any new prepare can begin.
    if (this.initialization) await this.initialization
    const d = this.dependencies
    const previous = await d.store.workbench({
      type: 'getStoryboardGenerationRecord',
      input: { commandId: request.commandId, target: request.target },
    })
    if (previous) {
      // Revalidate the same envelope through the durable idempotency record; do not compile a newer draft.
      const frozen = previous.frozenInput as StoryboardPreparedInvocation & { requestFingerprint?: string }
      if (frozen.requestFingerprint !== fingerprint)
        throw new StoryboardInputError(
          'storyboard_command_conflict',
          'The command belongs to a different accepted draft.',
        )
      return this.get({ commandId: request.commandId, target: request.target }).then((view) => view!)
    }
    const prepared = await (prepare ? prepare() : d.prepare(request.target))
    if (prepared.diagnostics.some((item) => item.severity === 'error'))
      throw new StoryboardInputError(
        prepared.diagnostics.find((item) => item.severity === 'error')!.code,
        'Resolve the cell input diagnostics before generating.',
      )
    nativeDomainPreflight('storyboard', () => {
      if (prepared.contextToken !== request.expectedContextToken)
        throw new StoryboardInputError(
          'storyboard_input_changed',
          'The acknowledged cell inputs changed during preparation.',
        )
    }, '$.expectedContextToken')
    const submitCanvas = prepared.mediaKind !== 'text' ? d.submitCanvas : undefined
    const frozenInput = {
      ...prepared,
      ...(submitCanvas ? { canvasPending: true } : {}),
      resultPlacement: prepared.historySource ? 'history' : 'cell',
      requestFingerprint: fingerprint,
      inputSnapshot: immutableJsonSnapshot({ ...prepared.inputSnapshot, ...(request.coverPreparationOperationId ? { coverPreparationOperationId: request.coverPreparationOperationId } : {}) }),
      configurationSnapshot: immutableJsonSnapshot(prepared.configurationSnapshot),
    }
    const record = await d.store.workbench({
      type: 'prepareStoryboardGeneration',
      input: { request, dependencyGuard: prepared.dependencyGuard, frozenInput, contentIds: prepared.contentIds },
    })
    if (record.view.commandId !== request.commandId) return record.view
    d.changed(record.view)
    const command: StartGenerationCommand = {
      type: 'start_generation',
      commandId: request.commandId,
      workflowId: record.executionScopeId,
      nodeId: request.target.cellId,
      mediaKind: prepared.mediaKind,
      owner: { kind: 'storyboard', ...request.target },
      inputSnapshot: frozenInput.inputSnapshot,
      configurationSnapshot: prepared.configurationSnapshot,
      submittedBy: 'user',
      expectedNodeRevision: request.expectedDraftRevision,
    }
    let submitting = false
    try {
      if (request.coverPreparationOperationId && !d.bindForSubmission) throw new StoryboardInputError('storyboard_cover_unavailable', 'Cover preprocessing is unavailable in this runtime.')
      let run: GenerationRun
      if (submitCanvas) {
        run = await submitCanvas({ command, target: request.target, recipe: prepared,
          bind: async (binding, references) => {
            await d.store.workbench({ type: 'updateStoryboardGeneration', input: {
              commandId: request.commandId, target: request.target, state: 'preparing', canvasBinding: binding,
            } })
            await d.bindForSubmission?.(command, { binding, ...(references.length === 1 ? { assetId: references[0]!.assetId } : {}) })
          },
          dispatching: () => { submitting = true },
        })
        const accepted = await d.store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: request.commandId, target: request.target } })
        if (!accepted || !matchesCanvasRun(accepted, run)) throw new Error('Canvas acceptance was not confirmed for the original cell.')
      } else {
        await d.bindForSubmission?.(command)
        submitting = true
        run = await d.host.startStoryboard(command)
      }
      const view = await d.store.workbench({
        type: 'updateStoryboardGeneration',
        input: { commandId: request.commandId, target: request.target, runId: run.id, state: this.state(run) },
      })
      d.changed(await this.publicView(view, run))
      await this.synchronize(run)
      return (await this.get({ commandId: request.commandId, target: request.target }))!
    } catch (error) {
      // Acceptance can have committed even when the UI receipt failed. Preserve the same command identity.
      const current = await d.store.workbench({
        type: 'getStoryboardGenerationRecord',
        input: { commandId: request.commandId, target: request.target },
      })
      if (current?.view.runId) return current.view
      const rejectedLocally = Boolean(submitCanvas && !submitting) || error instanceof StoryboardInputError || error instanceof Error && error.message === 'provider_configuration_changed' ||
        Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === 'model_removed')
      const view = await d.store.workbench({
        type: 'updateStoryboardGeneration',
        input: {
          commandId: request.commandId,
          target: request.target,
          state: submitting && !rejectedLocally ? 'submission_unknown' : 'failed',
          errorCode: error instanceof StoryboardInputError ? error.code : submitCanvas && !submitting ? 'storyboard_canvas_unavailable' : rejectedLocally ? 'storyboard_model_unavailable' : submitting ? 'storyboard_acceptance_unknown' : 'storyboard_cover_unavailable',
        },
      })
      d.changed(view)
      throw error
    }
  }
  readonly get: StoryboardApi['getStoryboardGeneration'] = async (input) => {
    const target = this.target(input),
      record = await this.dependencies.store.workbench({ type: 'getStoryboardGenerationRecord', input: target })
    if (!record) return undefined
    const run = record.view.runId
      ? await this.dependencies.host.queries.requireRun(record.view.runId)
      : ['preparing', 'submission_unknown'].includes(record.view.state)
        ? await this.dependencies.host.queries.getCommandRun((record.frozenInput as StoryboardCanvasJournal).canvasBinding?.workflowId ?? record.executionScopeId, record.view.commandId)
        : undefined
    if (run) {
      this.assertOwner(run, record)
      await this.synchronize(run)
      return this.publicView((await this.dependencies.store.workbench({ type: 'getStoryboardGenerationRecord', input: target }))!.view, run)
    }
    // A live query may overlap admission; absence here never releases the slot or resubmits.
    return record.view
  }
  readonly listBook: StoryboardApi['listStoryboardBookGenerations'] = async (input) => {
    storyboardRecord(input, ['bookId'])
    const bookId = storyboardIdentity(input.bookId)
    const records: import('./StoryboardStoreContracts').StoryboardGenerationRecord[] = []
    for (let offset = 0; ; offset += 1000) {
      const page = await this.dependencies.store.workbench({ type: 'listStoryboardGenerationRecords', input: { bookId, latestPerCell: true, limit: 1000, offset } })
      records.push(...page)
      if (page.length < 1000) break
    }
    // One initial book snapshot; subsequent changes are pushed, never polled per cell.
    return Promise.all(records.map(async record => {
      const run = record.view.runId ? await this.dependencies.host.queries.getRun(record.view.runId) : undefined
      if (!run) return record.view
      this.assertOwner(run, record)
      return this.publicView(record.view, run)
    }))
  }
  readonly list: StoryboardApi['listStoryboardCellGenerations'] = async (input) => {
    const target = parseStoryboardAddress(input)
    const records = await this.dependencies.store.workbench({ type: 'listStoryboardGenerationRecords', input: { target, limit: 100 } })
    const runs = await Promise.all(records.map((record) => record.view.runId ? this.dependencies.host.queries.getRun(record.view.runId) : undefined))
    const recoveredSources = new Set(runs.flatMap((run) => run?.retrySourceRunId ? [run.retrySourceRunId] : []))
    return Promise.all(records.map(async (record, index) => {
      const run = runs[index]
      if (!run) return record.view
      this.assertOwner(run, record)
      return recoveredSources.has(run.id) ? record.view : this.publicView(record.view, run)
    }))
  }
  readonly cancel: StoryboardApi['cancelStoryboardGeneration'] = async (input) => {
    const target = this.target(input),
      record = await this.dependencies.store.workbench({ type: 'getStoryboardGenerationRecord', input: target })
    if (!record?.view.runId)
      throw new StoryboardInputError(
        'storyboard_acceptance_unknown',
        'Query the original accepted task before stopping it.',
      )
    const run = await this.dependencies.host.queries.requireRun(record.view.runId)
    this.assertOwner(run, record)
    await this.dependencies.host.cancel({
      type: 'cancel_generation',
      commandId: 'sb-cancel-' + workbenchFingerprint(target),
      runId: run.id,
      reason: 'user',
    })
    return (await this.get(target))!
  }
  readonly recover: StoryboardApi['recoverStoryboardMaterialization'] = async (input) => {
    const target = this.target(input),
      record = await this.dependencies.store.workbench({ type: 'getStoryboardGenerationRecord', input: target })
    if (!record?.view.runId)
      throw new StoryboardInputError('storyboard_acceptance_unknown', 'No accepted result is available to recover.')
    const run = await this.dependencies.host.queries.requireRun(record.view.runId)
    this.assertOwner(run, record)
    if (run.mediaKind === 'text' && ['submission_unknown', 'finalizing', 'failed'].includes(run.status)) {
      const actions = await this.dependencies.host.executionActionsFor(run)
      if (!actions.canRecoverLocal) throw new StoryboardInputError('storyboard_result_save_pending', 'No complete local text checkpoint is available.')
      const recovered = run.status === 'failed'
        ? await this.dependencies.host.reconcileProviderResult({ type: 'reconcile_generation_result', sourceRunId: run.id, commandId: 'sb-save-' + workbenchFingerprint({ runId: run.id, revision: run.revision }) })
        : await this.dependencies.host.reconcileAcceptedRun(run.id)
      await this.synchronize(recovered)
      return this.publicView((await this.dependencies.store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: recovered.commandId, target: target.target } }))!.view, recovered)
    }
    // The shared audio recovery path only fetches/saves an already accepted result.
    // Its recovery run preserves original ownership and cannot auto-adopt a newer cell.
    if (
      run.mediaKind === 'audio' &&
      run.status === 'failed' &&
      run.error?.recoveryAvailable === true &&
      run.artifactIds.length === 0
    ) {
      const recovered = await this.dependencies.host.reconcileProviderResult({
        type: 'reconcile_generation_result',
        sourceRunId: run.id,
        commandId: 'sb-save-' + workbenchFingerprint({ runId: run.id, revision: run.revision }),
      })
      const recovery = await this.dependencies.store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: recovered.commandId, target: target.target } })
      if (!recovery) throw new StoryboardInputError('storyboard_owner_invalid', 'No recovery was accepted for this cell.')
      this.assertOwner(recovered, recovery)
      await this.synchronize(recovered)
      return (await this.get({ commandId: recovered.commandId, target: target.target }))!
    }
    // Other local candidate materialization never calls start/retry.
    await this.synchronize(run)
    return (await this.dependencies.store.workbench({ type: 'getStoryboardGenerationRecord', input: target }))!.view
  }
  initialize(): Promise<void> {
    if (this.initialization) return this.initialization
    const task = this.initializeOnce()
    this.initialization = task
    void task
      .finally(() => {
        if (this.initialization === task) this.initialization = undefined
      })
      .catch(() => {})
    return task
  }
  private async initializeOnce(): Promise<void> {
    const alreadyActive = new Set(this.pending.keys())
    const records: import('./StoryboardStoreContracts').StoryboardGenerationRecord[] = []
    for (let offset = 0; ; offset += 1000) {
      const page = await this.dependencies.store.workbench({
        type: 'listStoryboardGenerationRecords',
        input: { limit: 1000, offset },
      })
      records.push(...page)
      if (page.length < 1000) break
    }
    // Collect stable identities before synchronization changes the updated-at order.
    for (const record of records) {
      // An invocation already active in this instance is not a crashed preparation.
      if (alreadyActive.has(record.view.commandId)) continue
      try {
        if (record.view.runId) {
          const run = await this.dependencies.host.queries.requireRun(record.view.runId)
          this.assertOwner(run, record)
          await this.synchronize(run)
        } else if (['preparing', 'submission_unknown'].includes(record.view.state)) {
          const run = await this.dependencies.host.queries.getCommandRun((record.frozenInput as StoryboardCanvasJournal).canvasBinding?.workflowId ?? record.executionScopeId, record.view.commandId)
          if (run) {
            let accepted = record
            if ((record.frozenInput as StoryboardCanvasJournal).canvasBinding) {
              const identity = { commandId: record.view.commandId, target: record.view.target }
              await this.dependencies.store.workbench({ type: 'updateStoryboardGeneration', input: {
                ...identity, runId: run.id, state: 'queued', recoverCanvasReceipt: true,
              } })
              accepted = (await this.dependencies.store.workbench({ type: 'getStoryboardGenerationRecord', input: identity }))!
            }
            this.assertOwner(run, accepted)
            await this.synchronize(run)
          } else {
            // Claim and run are committed atomically before scheduling any external effect.
            // A successful, scoped no-claim read at startup proves this command was not accepted.
            // Keep its immutable recipe and identity; only a new explicit command may submit again.
            const view = await this.dependencies.store.workbench({
              type: 'updateStoryboardGeneration',
              input: {
                commandId: record.view.commandId,
                target: record.view.target,
                state: 'failed',
                errorCode: 'storyboard_preparation_interrupted',
              },
            })
            this.dependencies.changed(view)
          }
        }
      } catch {
        // Missing/corrupt admission records and read failures are unknown, never proof of non-acceptance.
        this.dependencies.reportFailure?.('storyboard_result_sync_pending')
      }
    }
  }
  async dispose(): Promise<void> {
    this.unsubscribe()
    await Promise.allSettled([...this.completions.values(), ...[...this.pending.values()].map((item) => item.task)])
  }
  private synchronize(run: GenerationRun): Promise<void> {
    const existing = this.completions.get(run.id)
    // Do not drop a terminal update that arrives while an earlier update is saving.
    const task = (existing ?? Promise.resolve()).catch(() => {}).then(async () =>
      this.synchronizeOnce(await this.dependencies.host.queries.requireRun(run.id)),
    )
    this.completions.set(run.id, task)
    void task
      .finally(() => {
        if (this.completions.get(run.id) === task) this.completions.delete(run.id)
      })
      .catch(() => {})
    return task
  }
  private async synchronizeOnce(run: GenerationRun): Promise<void> {
    const owner = generationOwnerForExecution(run.owner, run)
    const d = this.dependencies
    if (owner.kind === 'chat') return
    const record = await d.store.workbench({ type: 'getStoryboardGenerationRecord', input: owner.kind === 'canvas'
      ? { commandId: run.commandId, canvasRunId: run.id }
      : { commandId: run.commandId, target: { bookId: owner.bookId, rowId: owner.rowId, columnId: owner.columnId, cellId: owner.cellId } } })
    if (!record && owner.kind === 'canvas') return
    if (!record || record.executionScopeId !== run.workflowId || (record.view.runId && record.view.runId !== run.id))
      throw new StoryboardInputError('generation_owner_invalid', 'The result does not belong to this cell invocation.')
    this.assertOwner(run, record)
    const target = record.view.target
    const nextState = this.state(run)
    // A terminal run with already saved candidates stays terminal while its
    // idempotent reconciliation checks the originals again. A real save failure
    // below still restores materialization_pending and its recovery diagnostic.
    let view = record.view.state === 'succeeded' && nextState === 'materialization_pending' ? record.view : await d.store.workbench({
      type: 'updateStoryboardGeneration',
      input: { commandId: run.commandId, target, runId: run.id, state: nextState, ...(run.error?.code ? { errorCode: run.error.code } : {}) },
    })
    if (
      run.status === 'succeeded' ||
      (run.artifactIds.length > 0 && ['failed', 'cancelled', 'interrupted'].includes(run.status))
    ) {
      const versions: StoryboardCellVersion[] = []
      let failed = false
      for (const artifact of await d.host.queries.getArtifacts(run.id)) {
        if (artifact.runId !== run.id || artifact.nodeId !== run.nodeId || artifact.workflowId !== run.workflowId)
          throw new StoryboardInputError('generation_owner_invalid', 'An output belongs to another invocation.')
        try {
          versions.push(await d.materialize(run, artifact, record))
        } catch {
          failed = true
        }
      }
      if (versions.length) {
        const commit = (allowAutoAdopt: boolean) => d.store.workbench({
          type: 'recordStoryboardCandidates',
          input: {
            commandId: run.commandId,
            target,
            runId: run.id,
            versions,
            materializationPending: failed,
            // A local text save recovery retains the original placement and guards.
            // Historical recipes and other recovery kinds remain history-only.
            allowAutoAdopt: allowAutoAdopt && (record.frozenInput as { resultPlacement?: string }).resultPlacement === 'cell' &&
              (!run.retrySourceRunId || (run.mediaKind === 'text' && run.submittedBy === 'recovery' && run.retryMode === 'same_snapshot')),
          },
        })
        // Model removal and placement use the same short local admission boundary.
        // Originals are already saved; a removed model may retain history but cannot write the cell.
        const adoptionStartedAt = Date.now()
        const saved = await d.host.withModelResultAdoption(run, () => commit(true)) ?? await commit(false)
        view = saved.view
        if (saved.receipt) d.adopted(saved.receipt)
        if (run.mediaKind === 'text') publishTextStageTiming(run.id,'target_adoption',Math.max(0,Date.now()-adoptionStartedAt))
      }
      if (failed)
        view = await d.store.workbench({
          type: 'updateStoryboardGeneration',
          input: {
            commandId: run.commandId,
            target,
            runId: run.id,
            state: 'materialization_pending',
            errorCode: 'storyboard_result_save_pending',
          },
        })
    }
    d.changed(await this.publicView(view, run))
  }
  /** Only the owning durable run can advertise download-only recovery. */
  private async publicView(view: StoryboardGenerationView, run: GenerationRun): Promise<StoryboardGenerationView> {
    const partialText = run.mediaKind === 'text' ? await this.dependencies.host.readPartialTextOutput(run).catch(() => undefined) : undefined
    const enriched = { ...view, execution: await this.dependencies.host.executionActionsFor(run), ...(run.error?.textDiagnostic ? { textDiagnostic: run.error.textDiagnostic } : {}), ...(partialText ? { partialText } : {}) }
    return run.mediaKind === 'audio' && run.status === 'failed' && run.error?.recoveryAvailable === true && run.artifactIds.length === 0
      ? { ...enriched, execution: { ...enriched.execution, canRecoverLocal: true }, recoveryAvailable: true }
      : enriched
  }
  private target(input: { commandId: string; target: StoryboardCellAddress }) {
    storyboardRecord(input, ['commandId', 'target'])
    return { commandId: storyboardIdentity(input.commandId), target: parseStoryboardAddress(input.target) }
  }
  private assertOwner(run: GenerationRun, record: StoryboardGenerationRecord): void {
    if (matchesCanvasRun(record, run)) return
    const target = record.view.target
    const owner = generationOwnerForExecution(run.owner, run)
    if (
      (record.frozenInput as StoryboardCanvasJournal).canvasPending || owner.kind !== 'storyboard' ||
      owner.bookId !== target.bookId ||
      owner.rowId !== target.rowId ||
      owner.columnId !== target.columnId ||
      owner.cellId !== target.cellId
    )
      throw new StoryboardInputError('generation_owner_invalid', 'The attempt belongs to another cell.')
  }
  private state(run: GenerationRun): StoryboardGenerationView['state'] {
    if (run.status === 'submission_unknown') return 'submission_unknown'
    // Provider completion is not local-save completion. Only the atomic candidate commit may publish success.
    if (run.status === 'succeeded') return run.artifactIds.length ? 'materialization_pending' : 'succeeded'
    if (run.status === 'failed' || run.status === 'interrupted') return 'failed'
    if (run.status === 'cancelled') return 'cancelled'
    if (run.status === 'running' || run.status === 'finalizing' || run.status === 'submitting') return 'running'
    if (run.status === 'queued') return 'queued'
    return 'preparing'
  }
}
