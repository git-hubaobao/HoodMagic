import {registerAcceptedH3Regeneration,type RegisterAcceptedH3RegenerationInput} from './GenerationRuntimeHostH3Regeneration'
import { readControlledGenerationTextArtifact } from './sqlite/ControlledGenerationArtifactPathResolver'
import { randomUUID } from 'node:crypto'

import {
  type AdoptGenerationProviderBindingInput,
  type CancelGenerationCommand,
  type ClearGenerationSelectionCommand,
  canonicalJson,
  createGenerationRunEvent,
  GenerationApplicationService,
  type GenerationArtifact,
  type GenerationExecutor,
  type GenerationExecutionActions,
  type GenerationPreSubmitValidationResult,
  GenerationQueryService,
  type GenerationRecoveryResult,
  type GenerationRun,
  type GenerationTextAdoptionOutcome,
  type GenerationSelection,
  generationOwnerForExecution,
  sameGenerationOwner,
  isTerminalGenerationRun,
  type MediaKind,
  type PinGenerationArtifactCommand,
  type ReconcileGenerationResultCommand,
  type RemoteAssetLink,
  type ResumeAutoGenerationSelectionCommand,
  type RetryGenerationCommand,
  type StartGenerationCommand,
} from '@hoodmagic/generation-core'
import { type AssetItem, type CanvasGenerationNode, type CanvasMediaKind, type WorkflowDocument } from '@hoodmagic/video-core'
import { textDocumentGuardConflict, type TextDocumentGuardSnapshot } from '../../workflows/workflowTextDocumentGuard'
import { WorkflowNotFoundError } from '../../workflows/workflowRepositoryErrors'
import {
  type CanvasUploadedAssetArtifactNormalization,
  normalizePersistedUploadedAssetArtifact,
} from './canvas/CanvasUploadedAssetArtifactMetadata'
import {
  fallbackCatalogCapability,
  type PersistedGenerationModelIdentity,
  resolveGenerationCatalogCapability,
  resolveGenerationCatalogCapabilityForIdentity,
} from './GenerationCatalogCapabilityResolver'
import { GenerationExecutionScheduler, type GenerationInFlightDiagnostics } from './GenerationExecutionScheduler'
import { GenerationGraphSubmissionGuard } from './GenerationGraphSubmissionGuard'
import { HostCancellationSignal } from './GenerationRuntimeCancellationSignal'
import type {
  GenerationIdScope,
  GenerationPreRecoveryHook,
  GenerationRuntimeHostOptions,
  GenerationRuntimeShutdownResult,
  GenerationRuntimeStartupRecoveryOptions,
  GenerationRunUpdatedListener,
} from './GenerationRuntimeHostContracts'
import {
  adoptCanvasAssetOutput,
  assertCanvasStartCommand,
  type CanvasAssetAdoptionInput,
  type CanvasAssetAdoptionResult,
  leaseExpiry,
  materializationJournalFor,
  nodeTypeForMediaKind,
  toSafeRunError,
} from './GenerationRuntimeHostSupport'
import type { GenerationStore, PersistedRemoteAssetLinkMatch, PersistedRemoteAssetLinkQuery } from './GenerationStore'
import { JsonGenerationStore } from './JsonGenerationStore'
import { CanvasTextDocumentCommitJournal } from './text/CanvasTextDocumentCommitJournal'
import { FileTextOutputCheckpointStore } from './text/TextOutputCheckpointStore'
import { matchesRemovedProviderModel, type RemovedProviderModelBinding } from '../../media/ProviderModelRemoval'
import {
  registerTransferredResult,
  type RegisterTransferredResultInput,
  type RegisterTransferredResultResult,
} from './GenerationRuntimeHostTransferredResult'
import {
  registerPortableTransferredHistory,
  type RegisterPortableTransferredHistoryInput,
} from './GenerationRuntimeHostPortableTransferredHistory'

export type {
  RegisterTransferredResultInput,
  RegisterTransferredResultResult,
} from './GenerationRuntimeHostTransferredResult'

export type {
  GenerationPreRecoveryHook,
  GenerationRuntimeHostOptions,
  GenerationRuntimeShutdownResult,
  GenerationRuntimeStartupRecoveryOptions,
  GenerationRunUpdatedListener,
} from './GenerationRuntimeHostContracts'

export type ChatAudioOwnerGuard = Readonly<{
  validateCommand(command: StartGenerationCommand): Promise<void>
  validateRun(run: GenerationRun): Promise<GenerationPreSubmitValidationResult>
}>

/** Main admission only: hold the returned lease through durable run acceptance. */
export type GenerationRuntimeAdmissionTarget = Readonly<
  | { kind: 'start'; command: StartGenerationCommand }
  | { kind: 'retry'; command: RetryGenerationCommand; source: GenerationRun }
>
export type GenerationRuntimeAdmissionGuard = (target: GenerationRuntimeAdmissionTarget) => (() => void) | Promise<() => void>

export class GenerationRuntimeHost {
  async readPartialTextOutput(run: GenerationRun): Promise<string | undefined> {
    if (run.mediaKind !== 'text' || !['failed', 'submission_unknown'].includes(run.status)) return undefined
    return (await new FileTextOutputCheckpointStore(this.options.dataDirectory).getPartial(run))?.text
  }
  readonly resolveTextArtifact = (artifact: import('@hoodmagic/generation-core').GenerationArtifact) =>
    readControlledGenerationTextArtifact(this.options.dataDirectory, artifact)
  readonly queries: GenerationQueryService
  readonly textDocumentCommitJournal: CanvasTextDocumentCommitJournal

  private readonly store: GenerationStore
  private readonly getWorkflow: (workflowId: string, targetNodeId?: string) => Promise<WorkflowDocument>
  private readonly application: GenerationApplicationService
  private readonly graphSubmissionGuard: GenerationGraphSubmissionGuard
  private readonly scheduler: GenerationExecutionScheduler
  private readonly executors: Partial<Record<MediaKind, GenerationExecutor<unknown>>> = {}
  private readonly cancellationSignals = new Map<string, HostCancellationSignal>()
  private readonly cancellationOperations = new Map<string, number>()
  private readonly removedBindings: RemovedProviderModelBinding[] = []
  private readonly removedRunIds = new Set<string>()
  private readonly knownRuns = new Map<string, GenerationRun>()
  private readonly preRecoveryHooks: GenerationPreRecoveryHook[] = []
  private readonly runUpdatedListeners = new Set<GenerationRunUpdatedListener>()
  private readonly admissionGuards = new Set<GenerationRuntimeAdmissionGuard>()
  private readonly selectionOperations = new Map<string, Promise<void>>()
  private readonly onRunUpdated: (run: GenerationRun) => void
  private readonly onExecutionError: (error: unknown, runId: string) => void
  private readonly shutdownDrainMs: number
  private readonly clock: Readonly<{ now: () => string }>
  private readonly ids: Readonly<{ nextId: (scope: GenerationIdScope) => string }>
  private recoveryPromise: Promise<readonly GenerationRecoveryResult[]> | undefined
  private disposePromise: Promise<GenerationRuntimeShutdownResult> | undefined
  private registrationClosed = false
  private chatAudioOwnerGuard: ChatAudioOwnerGuard | undefined
  private chatTextOwnerGuard: ChatAudioOwnerGuard | undefined
  private storyboardOwnerGuard: ChatAudioOwnerGuard | undefined
  private disposed = false
  private persistenceClosed = false

  constructor(private readonly options: GenerationRuntimeHostOptions) {
    this.getWorkflow = options.getWorkflow
    this.textDocumentCommitJournal = new CanvasTextDocumentCommitJournal(options.dataDirectory)
    this.clock = { now: options.now ?? (() => new Date().toISOString()) }
    this.store = options.store ?? new JsonGenerationStore(options.dataDirectory, this.clock.now)
    this.onRunUpdated = options.onRunUpdated ?? (() => undefined)
    this.onExecutionError = options.onExecutionError ?? (() => undefined)
    this.shutdownDrainMs = options.shutdownDrainMs ?? 250
    if (!Number.isSafeInteger(this.shutdownDrainMs) || this.shutdownDrainMs < 0) {
      throw new RangeError('shutdownDrainMs must be a non-negative safe integer.')
    }
    const ids = { nextId: options.createId ?? ((scope: GenerationIdScope) => `${scope}-${randomUUID()}`) }
    this.ids = ids
    const materializationJournal = materializationJournalFor(this.store)
    const executionLeaseOwnerId = options.executionLeaseOwnerId ?? `generation-host-${randomUUID()}`
    if (!executionLeaseOwnerId.trim()) throw new Error('executionLeaseOwnerId is required.')
    const executionLeaseDurationMs = options.executionLeaseDurationMs ?? 30_000
    if (!Number.isSafeInteger(executionLeaseDurationMs) || executionLeaseDurationMs < 2) {
      throw new RangeError('executionLeaseDurationMs must be a safe integer of at least 2 milliseconds.')
    }
    const executionLeaseRenewIntervalMs =
      options.executionLeaseRenewIntervalMs ?? Math.max(1, Math.floor(executionLeaseDurationMs / 3))
    if (
      !Number.isSafeInteger(executionLeaseRenewIntervalMs) ||
      executionLeaseRenewIntervalMs < 1 ||
      executionLeaseRenewIntervalMs >= executionLeaseDurationMs
    ) {
      throw new RangeError('executionLeaseRenewIntervalMs must be positive and shorter than the lease duration.')
    }
    this.scheduler = new GenerationExecutionScheduler({
      ...(options.reconcileDelayMs === undefined ? {} : { reconcileDelayMs: options.reconcileDelayMs }),
      ...(options.delay === undefined ? {} : { delay: options.delay }),
      onRunUpdated: (run) => {
        if (isTerminalGenerationRun(run)) this.releaseCancellationSignal(run.id)
        this.notifyRunUpdated(run)
      },
      ...(options.onExecutionStarted ? { onExecutionStarted: options.onExecutionStarted } : {}),
      onExecutionError: this.onExecutionError,
      onExecutionLeaseLost: ({ runId }) => this.cancellationSignalFor(runId).abort('lease_lost'),
      onWorkerSettled: ({ runId }) => this.releaseCancellationSignal(runId),
      executionLeaseRenewIntervalMs,
      acquireExecutionLease: async (reference) => {
        const acquiredAt = this.clock.now()
        const decision = await this.store.transact(reference.workflowId, (unitOfWork) =>
          unitOfWork.acquireExecutionLease({
            ...reference,
            ownerId: executionLeaseOwnerId,
            acquiredAt,
            expiresAt: leaseExpiry(acquiredAt, executionLeaseDurationMs),
          }),
        )
        if (decision.kind === 'held') {
          return Object.freeze({
            kind: 'held' as const,
            retryAfterMs: Math.max(1, Date.parse(decision.lease.expiresAt) - Date.parse(acquiredAt)),
          })
        }
        const { fencingToken } = decision.lease
        return Object.freeze({
          kind: 'acquired' as const,
          executionLease: {
            lease: decision.lease,
            renew: async () => {
              if (this.persistenceClosed) return undefined
              const renewedAt = this.clock.now()
              return this.store.transact(reference.workflowId, (unitOfWork) =>
                unitOfWork.renewExecutionLease({
                  ...reference,
                  ownerId: executionLeaseOwnerId,
                  fencingToken,
                  renewedAt,
                  expiresAt: leaseExpiry(renewedAt, executionLeaseDurationMs),
                }),
              )
            },
            release: async () => {
              if (this.persistenceClosed) return undefined
              const releasedAt = this.clock.now()
              return this.store.transact(reference.workflowId, (unitOfWork) =>
                unitOfWork.releaseExecutionLease({
                  ...reference,
                  ownerId: executionLeaseOwnerId,
                  fencingToken,
                  releasedAt,
                }),
              )
            },
          },
        })
      },
    })
    this.queries = new GenerationQueryService({
      unitOfWork: this.store,
      runDirectory: this.store,
    })
    const resolveCatalogCapability = async (node: CanvasGenerationNode) => {
      if (options.getRuntimeCatalog) {
        return resolveGenerationCatalogCapability(node, await options.getRuntimeCatalog())
      }
      const capabilities = this.executors[node.type.replace('_generation', '') as MediaKind]?.capabilities
      return capabilities ? fallbackCatalogCapability(node, capabilities) : undefined
    }
    const resolveCatalogCapabilityForIdentity = async (identity: PersistedGenerationModelIdentity) => {
      if (options.getRuntimeCatalog) {
        return resolveGenerationCatalogCapabilityForIdentity(identity, await options.getRuntimeCatalog())
      }
      const capabilities = this.executors[identity.mediaKind]?.capabilities
      if (!capabilities) return undefined
      return {
        providerId: identity.providerId,
        modelId: identity.modelId,
        ...(identity.modelConfigId ? { modelConfigId: identity.modelConfigId } : {}),
        outputMediaKind: identity.mediaKind,
        acceptedInputMediaKinds: capabilities.acceptedInputMedia.filter(
          (kind): kind is Exclude<CanvasMediaKind, 'text'> => kind !== 'text',
        ),
      }
    }
    this.graphSubmissionGuard = new GenerationGraphSubmissionGuard({
      resolveTextArtifact: this.resolveTextArtifact,
      queries: this.queries,
      capabilitiesFor: (mediaKind) => this.executors[mediaKind]?.capabilities,
      resolveCatalogCapability,
      resolveCatalogCapabilityForIdentity,
      ...(options.resolveVideoStaticAssetContentIdentity
        ? { resolveVideoStaticAssetContentIdentity: options.resolveVideoStaticAssetContentIdentity }
        : {}),
    })
    const baseDependencies = {
      unitOfWork: this.store,
      runDirectory: {
        findWorkflowId: (runId: string) => this.store.findWorkflowId(runId),
        listActiveRunReferences: () => this.executionReferences(),
      },
      scheduler: this.scheduler,
      nodeRevisionGuard: {
        withValidatedNodeRevision: async <T>(
          command: StartGenerationCommand,
          operation: (validatedCommand: StartGenerationCommand) => Promise<T>,
        ): Promise<T> => {
          if (command.owner?.kind === 'chat')
            throw new Error('Chat generation requires the dedicated Main-authored owner boundary.')
          const workflow = await this.getWorkflow(command.workflowId, command.nodeId)
          if (workflow.revision !== command.expectedNodeRevision) {
            throw new Error(
              `Workflow revision is stale: expected ${command.expectedNodeRevision}, current ${workflow.revision}.`,
            )
          }
          const node = workflow.nodes.find((candidate) => candidate.id === command.nodeId)
          const expectedType = nodeTypeForMediaKind[command.mediaKind]
          if (node?.type !== expectedType) {
            throw new Error(`${command.mediaKind} generation node not found: ${command.nodeId}`)
          }
          const validatedCommand = await this.graphSubmissionGuard.compileAcceptedCommand(command, workflow)
          return operation(validatedCommand)
        },
      },
      executors: this.executors,
      clock: this.clock,
      ids,
      cancellationFor: (runId: string) => this.cancellationSignalFor(runId),
      toRunError: toSafeRunError,
      withResultSelectionGuard: <T>(run: GenerationRun, operation: (allowAutoSelection: boolean) => Promise<T>) => this.withResultSelectionGuard(run, operation),
      withProviderDispatchAdmission: <T>(run: GenerationRun, dispatch: () => Promise<T>) => this.withProviderDispatchAdmission(run, dispatch),
    } as const
    const dependencies = {
      ...baseDependencies,
      preSubmitValidator: {
        validate: (run: GenerationRun) =>
          run.owner?.kind === 'storyboard'
            ? this.requireStoryboardOwnerGuard().validateRun(run)
            : run.owner?.kind === 'chat'
              ? this.requireChatOwnerGuard(run.mediaKind).validateRun(run)
              : this.graphSubmissionGuard.validate(run),
      },
      ...(materializationJournal ? { materializationJournal } : {}),
    } as const
    this.application = new GenerationApplicationService(dependencies)
  }

  registerStoryboardSnapshotValidator(validate: Parameters<GenerationGraphSubmissionGuard['registerStoryboardSnapshotValidator']>[0]): void {
    if (this.disposed || this.registrationClosed) throw new Error('Storyboard snapshot registration is closed.')
    this.graphSubmissionGuard.registerStoryboardSnapshotValidator(validate)
  }

  registerStoryboardOwnerGuard(guard: ChatAudioOwnerGuard): void {
    if (this.disposed || this.registrationClosed || this.storyboardOwnerGuard) throw new Error('The storyboard owner boundary is already registered or closed.')
    this.storyboardOwnerGuard = guard
  }

  private requireStoryboardOwnerGuard(): ChatAudioOwnerGuard {
    if (!this.storyboardOwnerGuard) throw new Error('The storyboard owner boundary is not initialized.')
    return this.storyboardOwnerGuard
  }

  /** Main-authored document commands never fabricate a Canvas document. */
  async startStoryboard(command: StartGenerationCommand): Promise<GenerationRun> {
    this.assertAccepting()
    const owner = generationOwnerForExecution(command.owner, command)
    if (owner.kind !== 'storyboard' || command.graphSnapshot !== undefined) throw new Error('Only Main-authored storyboard cell invocations are accepted here.')
    return this.withRuntimeAdmission({ kind: 'start', command }, () => this.withConfigurationAdmission(command, async () => {
      await this.requireStoryboardOwnerGuard().validateCommand(command)
      return this.application.startPrevalidated(command)
    }))
  }

  registerChatAudioOwnerGuard(guard: ChatAudioOwnerGuard): void {
    if (this.disposed || this.registrationClosed || this.chatAudioOwnerGuard)
      throw new Error('The Chat audio owner boundary is already registered or closed.')
    this.chatAudioOwnerGuard = guard
  }

  registerChatTextOwnerGuard(guard: ChatAudioOwnerGuard): void {
    if (this.disposed || this.registrationClosed || this.chatTextOwnerGuard) throw new Error('The Chat text owner boundary is already registered or closed.')
    this.chatTextOwnerGuard = guard
  }

  async startChatText(command: StartGenerationCommand): Promise<GenerationRun> {
    this.assertAccepting()
    const owner = generationOwnerForExecution(command.owner, command)
    if (owner.kind !== 'chat' || command.mediaKind !== 'text' || command.inputSnapshot.nativeChatText !== true || command.inputSnapshot.version !== 1) throw new Error('Only a Main-authored native Chat text invocation is accepted here.')
    return this.withRuntimeAdmission({ kind: 'start', command }, () => this.withConfigurationAdmission(command, async () => {
      await this.requireChatOwnerGuard('text').validateCommand(command)
      return this.application.startPrevalidated(command)
    }))
  }

  /** A Chat invocation is authorized by its real message owner, not a fabricated Canvas node. */
  async startChatAudio(command: StartGenerationCommand): Promise<GenerationRun> {
    this.assertAccepting()
    const owner = generationOwnerForExecution(command.owner, command)
    if (owner.kind !== 'chat' || command.mediaKind !== 'audio' || command.inputSnapshot.version !== 4)
      throw new Error('Only a Main-authored Chat audio invocation is accepted here.')
    return this.withRuntimeAdmission({ kind: 'start', command }, () => this.withConfigurationAdmission(command, async () => {
      await this.requireChatAudioOwnerGuard().validateCommand(command)
      return this.application.startPrevalidated(command)
    }))
  }

  /** Query/resume one accepted attempt; it never creates a replacement command. */
  async reconcileAcceptedRun(runId: string): Promise<GenerationRun> {
    this.assertAccepting()
    const run = await this.queries.requireRun(runId)
    if (!isTerminalGenerationRun(run) && await this.isRunModelRemoved(run)) return this.stopRunForRemovedModel(run)
    if (run.owner?.kind === 'storyboard') {
      const validation = await this.requireStoryboardOwnerGuard().validateRun(run)
      if (!validation.ok && !isTerminalGenerationRun(run)) throw new Error('The storyboard execution owner is unavailable.')
    }
    if (run.owner?.kind === 'chat') {
      const validation = await this.requireChatOwnerGuard(run.mediaKind).validateRun(run)
      if (!validation.ok && !isTerminalGenerationRun(run))
        throw new Error('The Chat audio owner is no longer available.')
    }
    return this.application.reconcile(runId)
  }

  /** Availability is computed from this process and verified local evidence, never from unknown status alone. */
  async executionActionsFor(run: GenerationRun): Promise<GenerationExecutionActions> {
    const executor = this.executors[run.mediaKind]
    const localActive = !isTerminalGenerationRun(run) && run.status !== 'submission_unknown' && this.scheduler.hasRun(run.id)
    const eligibleLocal = run.mediaKind === 'text' && !localActive &&
      (run.status === 'submission_unknown' || run.status === 'finalizing' || run.status === 'failed' && run.error?.recoveryAvailable === true)
    const localSource = eligibleLocal && run.submittedBy === 'recovery' && run.retryMode === 'same_snapshot' && run.retrySourceRunId
      ? await this.queries.requireRun(run.retrySourceRunId) : run
    const sameTextTarget = localSource.mediaKind === run.mediaKind && localSource.workflowId === run.workflowId && localSource.nodeId === run.nodeId && canonicalJson(localSource.inputSnapshot) === canonicalJson(run.inputSnapshot) && canonicalJson(localSource.configurationSnapshot) === canonicalJson(run.configurationSnapshot) && canonicalJson(localSource.owner ?? null) === canonicalJson(run.owner ?? null)
    const pendingDocument = run.mediaKind === 'text' && run.status === 'succeeded' && await this.textDocumentCommitJournal.hasPending(run)
    const canRecoverLocal = Boolean(pendingDocument || eligibleLocal && sameTextTarget && await executor?.hasLocalOutput?.(localSource))
    return Object.freeze({
      localActive,
      canCancel: Boolean(localActive && executor?.capabilities.supportsCancellation),
      canRecoverLocal,
      canQueryProvider: Boolean(run.mediaKind !== 'text' && !isTerminalGenerationRun(run) && run.providerBinding && executor?.capabilities.supportsReconciliation),
    })
  }

  private withResultSelectionGuard<T>(run: GenerationRun, operation: (allowAutoSelection: boolean) => Promise<T>): Promise<T> {
    const guarded = async () => {
      if (await this.isRunModelRemoved(run)) {
        this.cancellationSignalFor(run.id).abort('model_removed')
        this.cancellationSignalFor(run.id).throwIfAborted()
      }
      return run.mediaKind === 'text' ? this.withTextDocumentResultSelectionGuard(run, operation) : operation(true)
    }
    // Selection is always acquired before the workflow lock. Document saves
    // use this same order, while provider waiting and artifact reads stay outside.
    const admitted = () => this.withModelAdmission(run, guarded)
    return run.mediaKind === 'text' ? this.withSelectionLock(run.workflowId, run.nodeId, admitted) : admitted()
  }

  private withModelAdmission<T>(run: GenerationRun, operation: () => Promise<T>): Promise<T> {
    return this.options.providerAdmission?.run(String(run.configurationSnapshot.providerProfileId ?? 'generation-runtime'), operation) ?? operation()
  }

  async isRunModelRemoved(run: GenerationRun): Promise<boolean> {
    if (this.removedRunIds.has(run.id) || run.interruptionReason === 'model_removed') return true
    const persisted = await this.options.getRemovedModelBindings?.() ?? []
    const removed = persisted.some(binding => matchesRemovedProviderModel(binding, run.configurationSnapshot)) ||
      this.removedBindings.some(binding => matchesRemovedProviderModel(binding, run.configurationSnapshot) && run.acceptedAt <= binding.removedAt)
    if (removed) this.removedRunIds.add(run.id)
    return removed
  }

  /** Short local adoption commit, ordered against durable model deletion. */
  async withModelResultAdoption<T>(run: GenerationRun, operation: () => Promise<T>): Promise<T | undefined> {
    return this.withModelAdmission(run, async () => await this.isRunModelRemoved(run) ? undefined : operation())
  }

  private async withProviderDispatchAdmission<T>(run: GenerationRun, dispatch: () => Promise<T>): Promise<T> {
    // Returning a wrapped promise releases admission immediately after the
    // dispatch starts, rather than waiting for the remote response.
    const admitted = await this.withModelAdmission(run, async () => {
      if (await this.isRunModelRemoved(run)) {
        await this.stopRunForRemovedModel(run)
        throw Object.assign(new Error('The generation model was removed.'), { code: 'model_removed' })
      }
      this.cancellationSignalFor(run.id).throwIfAborted()
      return { response: dispatch() }
    })
    return admitted.response
  }

  /** Called synchronously after configuration publication; cleanup is independent. */
  onModelsRemoved(bindings: readonly RemovedProviderModelBinding[]): void {
    this.removedBindings.push(...bindings)
    for (const run of this.knownRuns.values()) if (!isTerminalGenerationRun(run) && bindings.some(binding => matchesRemovedProviderModel(binding, run.configurationSnapshot))) {
      this.removedRunIds.add(run.id)
      this.cancellationSignalFor(run.id).abort('model_removed')
    }
    void this.stopRemovedModelRuns().catch(error => this.onExecutionError(error, 'model-removal-cleanup'))
  }

  private async stopRunForRemovedModel(run: GenerationRun): Promise<GenerationRun> {
    this.removedRunIds.add(run.id)
    this.cancellationSignalFor(run.id).abort('model_removed')
    const stopped = await this.store.transact(run.workflowId, async unit => {
      const current = await unit.getRun(run.id)
      if (!current || isTerminalGenerationRun(current)) return current ?? run
      const next = await unit.transitionRun(current.id, current.revision, { type: 'interrupt', reason: 'model_removed', at: this.clock.now() })
      await unit.appendEvents([createGenerationRunEvent({ workflowId: next.workflowId, nodeId: next.nodeId, runId: next.id,
        type: 'run.interrupted', revision: next.revision, payload: { reason: 'model_removed', localStopped: true, remoteCancellation: 'not_requested' } },
        { clock: this.clock, ids: this.ids })])
      return next
    })
    this.notifyRunUpdated(stopped)
    return stopped
  }

  /** Keep the unfiltered directory available to history readers. A startup scan
   * must never dispatch or rewrite a historical Chat submission. */
  private async executionReferences() {
    const references = await this.store.listActiveRunReferences()
    const eligible = []
    for (const reference of references) {
      const run = await this.queries.getRun(reference.runId)
      if (run?.owner?.kind !== 'chat') eligible.push(reference)
    }
    return eligible
  }

  async stopRemovedModelRuns(): Promise<void> {
    const references = await this.executionReferences()
    for (const reference of references) {
      const run = await this.queries.getRun(reference.runId)
      if (run && await this.isRunModelRemoved(run)) await this.stopRunForRemovedModel(run)
    }
  }

  private async withTextDocumentResultSelectionGuard<T>(run: GenerationRun, operation: (allowAutoSelection: boolean) => Promise<T>): Promise<T> {
    const commit = run.inputSnapshot.documentTextCommit
    if (run.mediaKind !== 'text' || run.owner?.kind === 'storyboard' || !commit || typeof commit !== 'object' || Array.isArray(commit)) return operation(true)
    const snapshot = commit as Record<string, unknown>
    const selection = await this.queries.getSelection(run.workflowId, run.nodeId)
    const hasSelectionGuard = typeof snapshot.expectedSelectionRevision === 'number'
    const selectionIdentityChanged = snapshot.expectedSelectionId === ''
      ? Boolean(selection && (selection.revision !== 0 || selection.availability !== 'none'))
      : (selection?.id ?? '') !== snapshot.expectedSelectionId
    const selectionChanged = hasSelectionGuard && ((selection?.revision ?? 0) !== snapshot.expectedSelectionRevision ||
      selectionIdentityChanged || selection?.policy === 'pinned')
    const superseded = selectionChanged || await this.hasNewerTextSubmission(run)
    const guarded = async (workflow: WorkflowDocument): Promise<T> => {
      const conflict = textDocumentGuardConflict(workflow, run.nodeId, snapshot as TextDocumentGuardSnapshot)
      // The document edit facade also clears selection. Preserve the actual
      // target conflict instead of misclassifying that side effect as history choice.
      const outcome = conflict ?? (superseded ? 'superseded' : undefined)
      const allow = !outcome
      // Persist before the succeeded/artifact/selection transaction. A crash after that
      // transaction can then finish this one document CAS without another model call.
      if (allow) await this.textDocumentCommitJournal.prepare(run)
      else await this.textDocumentCommitJournal.recordOutcome(run, outcome!)
      return operation(allow)
    }
    if (this.options.withWorkflowLock) {
      let entered = false
      try { return await this.options.withWorkflowLock(run.workflowId, workflow => { entered = true; return guarded(workflow) }) }
      catch (error) {
        if (entered || !(error instanceof WorkflowNotFoundError)) throw error
        await this.textDocumentCommitJournal.recordOutcome(run, 'target_deleted'); return operation(false)
      }
    }
    let workflow: WorkflowDocument
    try { workflow = await this.getWorkflow(run.workflowId, run.nodeId) } catch (error) {
      if (!(error instanceof WorkflowNotFoundError)) throw error
      await this.textDocumentCommitJournal.recordOutcome(run, 'target_deleted'); return operation(false)
    }
    return guarded(workflow)
  }

  private async hasNewerTextSubmission(run: GenerationRun): Promise<boolean> {
    const source = run.submittedBy === 'recovery' && run.retrySourceRunId ? await this.queries.getRun(run.retrySourceRunId) : undefined
    const sequence = source?.submissionSequence ?? run.submissionSequence
    let cursor: Parameters<GenerationQueryService['listNodeRuns']>[2]
    do {
      const page = await this.queries.listNodeRuns(run.workflowId, run.nodeId, cursor)
      if (page.items.some(candidate => candidate.mediaKind === 'text' && candidate.id !== run.id && candidate.submittedBy !== 'recovery' && candidate.submissionSequence > sequence)) return true
      cursor = page.nextCursor
    } while (cursor)
    return false
  }

  private async withSelectionLock<T>(workflowId: string, nodeId: string, operation: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([workflowId, nodeId])
    const previous = this.selectionOperations.get(key) ?? Promise.resolve()
    const result = previous.catch(() => undefined).then(operation)
    const settled = result.then(() => undefined, () => undefined)
    this.selectionOperations.set(key, settled)
    try { return await result }
    finally { if (this.selectionOperations.get(key) === settled) this.selectionOperations.delete(key) }
  }

  /** Main-only linearization of an already-read text artifact and its short document CAS. */
  async commitTextDocumentIfSelectionCurrent(run: GenerationRun, expected: GenerationSelection, commit: () => Promise<unknown>, explicitSelection = false): Promise<GenerationTextAdoptionOutcome> {
    if (run.mediaKind !== 'text' || run.status !== 'succeeded') return 'superseded'
    return this.withSelectionLock(run.workflowId, run.nodeId, () => this.withModelAdmission(run, async () => {
      if (!explicitSelection && await this.isRunModelRemoved(run)) return 'superseded'
      const current = await this.queries.getSelection(run.workflowId, run.nodeId)
      if (current?.id !== expected.id || current.revision !== expected.revision || current.runId !== run.id ||
          current.artifactId !== expected.artifactId || current.policy !== (explicitSelection ? 'pinned' : 'auto_latest_success') || current.availability !== 'available' || !explicitSelection && await this.hasNewerTextSubmission(run)) return 'superseded'
      const result = await commit()
      const outcome = result === 'conflict' ? 'user_edited' : result // Older Main-only runtime implementations.
      if (outcome === 'user_edited' || outcome === 'target_deleted') {
        // A legacy whole-document save can edit the body after selection without
        // the document command facade. Preserve that edit in the actual node too.
        await this.application.clearSelection({ type: 'clear_generation_selection', reason: 'text_document_edit',
          commandId: `text-document-conflict:${run.id}`, workflowId: run.workflowId, nodeId: run.nodeId,
          expectedRunId: run.id, expectedArtifactId: expected.artifactId!, expectedSelectionRevision: current.revision })
      }
      if (outcome === 'applied' || outcome === 'user_edited' || outcome === 'target_deleted' || outcome === 'superseded' || outcome === 'storage_pending') return outcome
      throw new Error('Text document persistence did not return an explicit adoption outcome.')
    }))
  }

  private withTextSelectionAdmission<T>(command: StartGenerationCommand, operation: (captured: StartGenerationCommand) => Promise<T>): Promise<T> {
    const commit = command.inputSnapshot.documentTextCommit
    if (command.mediaKind !== 'text' || !commit || typeof commit !== 'object' || Array.isArray(commit)) return operation(command)
    return this.withSelectionLock(command.workflowId, command.nodeId, async () => {
      const previous = await this.queries.getCommandRun(command.workflowId, command.commandId)
      const selection = await this.queries.getSelection(command.workflowId, command.nodeId)
      const captured = previous?.inputSnapshot.documentTextCommit ?? { ...commit, expectedSelectionId: selection?.id ?? '', expectedSelectionRevision: selection?.revision ?? 0 }
      return operation({ ...command, inputSnapshot: { ...command.inputSnapshot, documentTextCommit: captured } })
    })
  }

  private requireChatAudioOwnerGuard(): ChatAudioOwnerGuard {
    if (!this.chatAudioOwnerGuard) throw new Error('The Chat audio owner boundary is not initialized.')
    return this.chatAudioOwnerGuard
  }

  private requireChatOwnerGuard(mediaKind: MediaKind): ChatAudioOwnerGuard {
    if (mediaKind === 'audio') return this.requireChatAudioOwnerGuard()
    if (mediaKind === 'text' && this.chatTextOwnerGuard) return this.chatTextOwnerGuard
    throw new Error('The requested Chat media owner boundary is not initialized.')
  }

  registerExecutor(executor: GenerationExecutor<unknown>): void {
    if (this.registrationClosed || this.disposed) {
      throw new Error('Generation executor registration is closed.')
    }
    if (this.executors[executor.mediaKind]) {
      throw new Error(`Generation executor is already registered for ${executor.mediaKind}.`)
    }
    this.executors[executor.mediaKind] = executor
  }

  registerPreRecoveryHook(hook: GenerationPreRecoveryHook): void {
    if (this.registrationClosed || this.disposed) {
      throw new Error('Generation recovery hook registration is closed.')
    }
    this.preRecoveryHooks.push(hook)
  }

  registerRunUpdatedListener(listener: GenerationRunUpdatedListener): () => void {
    if (this.disposed) throw new Error('Generation runtime is shutting down.')
    this.runUpdatedListeners.add(listener)
    return () => this.runUpdatedListeners.delete(listener)
  }

  registerAdmissionGuard(guard: GenerationRuntimeAdmissionGuard): () => void {
    this.assertAccepting()
    if (this.admissionGuards.has(guard)) throw new Error('The generation admission guard is already registered.')
    this.admissionGuards.add(guard)
    return () => { this.admissionGuards.delete(guard) }
  }

  private async withRuntimeAdmission<T>(target: GenerationRuntimeAdmissionTarget, operation: () => Promise<T>): Promise<T> {
    const releases: (() => void)[] = []
    try {
      for (const guard of [...this.admissionGuards]) releases.push(await guard(target))
      this.assertAccepting()
      return await operation()
    } finally {
      for (const release of releases.reverse()) release()
    }
  }

  async start(command: StartGenerationCommand): Promise<GenerationRun> {
    this.assertAccepting()
    return this.withRuntimeAdmission({ kind: 'start', command }, () => this.withTextSelectionAdmission(command, captured => this.withConfigurationAdmission(captured, () => this.application.start(captured))))
  }

  async startCanvas(command: StartGenerationCommand): Promise<GenerationRun> {
    this.assertAccepting()
    const workflow = await this.getWorkflow(command.workflowId, command.nodeId)
    assertCanvasStartCommand(command, workflow)
    const ownedCommand = await this.canvasOwnedCommand(command, workflow)
    return this.withRuntimeAdmission({ kind: 'start', command: ownedCommand }, () => this.withTextSelectionAdmission(ownedCommand, captured => this.withConfigurationAdmission(captured, () => this.application.startPrevalidated(captured))))
  }

  /** Capture for an explicit auxiliary operation. It never inserts a run or submits video. */
  async captureMainAuthoredVideoCommand(input: Readonly<{commandId:string;workflowId:string;nodeId:string;expectedNodeRevision:number}>):Promise<StartGenerationCommand>{
    this.assertAccepting()
    const workflow=await this.getWorkflow(input.workflowId,input.nodeId)
    if(workflow.revision!==input.expectedNodeRevision)throw new Error('Workflow revision is stale.')
    const node=workflow.nodes.find(item=>item.id===input.nodeId)
    if(node?.type!=='video_generation'||node.data.storyboardInput?.retainedSnapshotId||workflow.edges.some(edge=>edge.targetNodeId===input.nodeId&&(edge.targetHandle==='shotInput'||edge.binding?.mode==='storyboard_row')))throw new Error('Context interpretation requires an ordinary video node, not a storyboard-bound node.')
    const command=await this.graphSubmissionGuard.compileMainAuthoredVideoCommand(input,workflow)
    return this.withConfigurationAdmission(command,async()=>command)
  }

  /** Starts a video run from an identity-only, Main-authoritative graph request. */
  async startMainAuthoredVideo(
    input: Readonly<{
      commandId: string
      workflowId: string
      nodeId: string
      expectedNodeRevision: number
    }>,
  ): Promise<GenerationRun> {
    this.assertAccepting()
    const workflow = await this.getWorkflow(input.workflowId, input.nodeId)
    if (workflow.revision !== input.expectedNodeRevision) {
      throw new Error(
        `Workflow revision is stale: expected ${input.expectedNodeRevision}, current ${workflow.revision}.`,
      )
    }
    const command = await this.graphSubmissionGuard.compileMainAuthoredVideoCommand(input, workflow)
    const ownedCommand = await this.canvasOwnedCommand(command, workflow)
    return this.withRuntimeAdmission({ kind: 'start', command: ownedCommand }, () => this.withConfigurationAdmission(ownedCommand, () => this.application.start(ownedCommand)))
  }

  private async canvasOwnedCommand(command: StartGenerationCommand, workflow: WorkflowDocument): Promise<StartGenerationCommand> {
    const resolveOwner = this.options.resolveCanvasOwner
    // Standalone hosts have no workspace catalog. The production Main composition always installs this resolver.
    if (!resolveOwner) return command
    const owner = generationOwnerForExecution(await resolveOwner(workflow, command.nodeId), command)
    if (owner.kind !== 'canvas' || (command.owner && !sameGenerationOwner(command.owner, owner))) {
      throw Object.assign(new Error('Canvas owner does not match its authoritative workspace item.'), { code: 'generation_owner_invalid' })
    }
    return Object.freeze({ ...command, owner })
  }

  async retry(command: RetryGenerationCommand): Promise<GenerationRun> {
    this.assertAccepting()
    const source = await this.queries.requireRun(command.sourceRunId)
    return this.withRuntimeAdmission({ kind: 'retry', command, source }, async () => {
    if (source.owner?.kind === 'chat') {
      if (command.mode !== 'same_snapshot')
        throw new Error(
          'A Chat retry preserves the accepted invocation. Submit the current draft as a new message instead.',
        )
      const validation = await this.requireChatOwnerGuard(source.mediaKind).validateRun(source)
      if (!validation.ok) throw new Error('The originating Chat audio message is unavailable.')
    }
    const target =
      command.mode === 'current_node_configuration'
        ? { mediaKind: source.mediaKind, configurationSnapshot: command.configurationSnapshot }
        : source
    return this.withConfigurationAdmission(target, () => this.application.retry(command))
    })
  }

  getActiveExecutionRunIds(): readonly string[] {
    return [...new Set([...this.scheduler.getActiveExecutionRunIds(), ...this.cancellationOperations.keys()])]
  }

  private async withConfigurationAdmission<T>(
    command: Pick<StartGenerationCommand, 'configurationSnapshot' | 'mediaKind'>,
    operation: () => Promise<T>,
  ): Promise<T> {
    const admission = this.options.providerAdmission
    if (!admission) return operation()
    const identity = command.configurationSnapshot
    const providerId =
      typeof identity.providerProfileId === 'string' ? identity.providerProfileId : 'generation-runtime'
    return admission.run(providerId, async () => {
      this.assertAccepting()
      const catalog = await this.options.getRuntimeCatalog?.()
      const model = catalog?.mediaModelConfigs.find((candidate) => candidate.id === identity.modelConfigId)
      const connection = catalog?.providerConnections.find((candidate) => candidate.id === model?.providerConnectionId)
      const profile = catalog?.providerProfiles.find((candidate) => candidate.id === connection?.providerProfileId)
      if (
        !model?.enabled ||
        !connection?.enabled ||
        !profile?.enabled ||
        model.mediaKind !== command.mediaKind ||
        (identity.providerProfileId !== undefined && identity.providerProfileId !== profile.id) ||
        (identity.providerConnectionId !== undefined && identity.providerConnectionId !== connection.id) ||
        (identity.adapterId !== undefined && identity.adapterId !== model.adapterId) ||
        (identity.upstreamModel !== undefined && identity.upstreamModel !== model.upstreamModel)
      ) {
        throw new Error('provider_configuration_changed')
      }
      return operation()
    })
  }

  async reconcileProviderResult(command: ReconcileGenerationResultCommand): Promise<GenerationRun> {
    this.assertAccepting()
    const source = await this.queries.requireRun(command.sourceRunId)
    if (await this.isRunModelRemoved(source)) return isTerminalGenerationRun(source) ? source : this.stopRunForRemovedModel(source)
    return this.application.reconcileProviderResult(command)
  }

  async cancel(command: CancelGenerationCommand): Promise<GenerationRun> {
    this.assertAccepting()
    this.cancellationOperations.set(command.runId, (this.cancellationOperations.get(command.runId) ?? 0) + 1)
    try {
      const run = await this.application.cancel(command)
      this.cancellationSignalFor(run.id).abort('user')
      if (isTerminalGenerationRun(run)) this.releaseCancellationSignal(run.id)
      this.notifyRunUpdated(run)
      return run
    } finally {
      const remaining = (this.cancellationOperations.get(command.runId) ?? 1) - 1
      if (remaining) this.cancellationOperations.set(command.runId, remaining)
      else this.cancellationOperations.delete(command.runId)
      if (!this.scheduler.hasRun(command.runId)) this.releaseCancellationSignal(command.runId)
    }
  }

  async pinArtifact(command: PinGenerationArtifactCommand, prepareTextDocument?: (selection: GenerationSelection) => Promise<void>): Promise<GenerationSelection> {
    this.assertAccepting()
    return this.withSelectionLock(command.workflowId, command.nodeId, async () => {
      const selection = await this.application.pinArtifact(command)
      await prepareTextDocument?.(selection)
      return selection
    })
  }

  async resumeAutoSelection(command: ResumeAutoGenerationSelectionCommand): Promise<GenerationSelection> {
    this.assertAccepting()
    return this.withSelectionLock(command.workflowId, command.nodeId, () => this.application.resumeAutoSelection(command))
  }

  async clearSelection(command: ClearGenerationSelectionCommand): Promise<GenerationSelection> {
    this.assertAccepting()
    return this.withSelectionLock(command.workflowId, command.nodeId, () => this.application.clearSelection(command))
  }
  /** Creates the Main-owned baseline output from a persisted Canvas source binding. */
  adoptCanvasAsset(input: CanvasAssetAdoptionInput): Promise<CanvasAssetAdoptionResult> {
    return adoptCanvasAssetOutput(input, {
      assertAccepting: () => this.assertAccepting(),
      clock: this.clock,
      getWorkflow: this.getWorkflow,
      ids: this.ids,
      notifyRunUpdated: (run) => this.notifyRunUpdated(run),
      store: this.store,
    })
  }

  /** Adopts a durably accepted finalization receipt; queued reconciliation can only GET. */
  async registerAcceptedH3Regeneration(input:RegisterAcceptedH3RegenerationInput):Promise<GenerationRun>{
    const run=await registerAcceptedH3Regeneration(input,{assertAccepting:()=>this.assertAccepting(),clock:this.clock,getWorkflow:this.getWorkflow,...(this.options.resolveCanvasWorkspaceItemId?{resolveCanvasWorkspaceItemId:this.options.resolveCanvasWorkspaceItemId}:{}),ids:this.ids,notifyRunUpdated:run=>this.notifyRunUpdated(run),store:this.store})
    if(!isTerminalGenerationRun(run))await this.application.reconcile(run.id)
    return run
  }

  registerTransferredResult(input: RegisterTransferredResultInput): Promise<RegisterTransferredResultResult> {
    return registerTransferredResult(input, {
      assertAccepting: () => this.assertAccepting(),
      clock: this.clock,
      getWorkflow: this.getWorkflow,
      ids: this.ids,
      notifyRunUpdated: (run) => this.notifyRunUpdated(run),
      store: this.store,
    })
  }

  registerPortableTransferredHistory(
    input: RegisterPortableTransferredHistoryInput,
  ): Promise<readonly GenerationRun[]> {
    return registerPortableTransferredHistory(input, {
      assertAccepting: () => this.assertAccepting(),
      clock: this.clock,
      getWorkflow: this.getWorkflow,
      ids: this.ids,
      notifyRunUpdated: (run) => this.notifyRunUpdated(run),
      store: this.store,
    })
  }

  normalizeUploadedAssetArtifact(
    artifact: GenerationArtifact,
    asset: AssetItem | undefined,
  ): Promise<CanvasUploadedAssetArtifactNormalization> {
    return normalizePersistedUploadedAssetArtifact(this.store, artifact, asset)
  }

  adoptProviderBinding(input: AdoptGenerationProviderBindingInput): Promise<GenerationRun> {
    if (this.disposed) return Promise.reject(new Error('Generation runtime is shutting down.'))
    return this.application.adoptProviderBinding(input)
  }

  getArtifact(workflowId: string, runId: string, artifactId: string): Promise<GenerationArtifact | undefined> {
    return this.store.getArtifact(workflowId, runId, artifactId)
  }

  adoptReadOnlyProjection(
    run: GenerationRun,
    artifacts: readonly GenerationArtifact[],
  ): Promise<readonly GenerationArtifact[]> {
    if (this.disposed) return Promise.reject(new Error('Generation runtime is shutting down.'))
    return this.store.adoptReadOnlyProjection(run, artifacts)
  }

  findRemoteAssetLink(query: PersistedRemoteAssetLinkQuery): Promise<PersistedRemoteAssetLinkMatch | undefined> {
    return this.store.findRemoteAssetLink(query)
  }

  listRecoverableRemoteAssetLinks(): Promise<readonly PersistedRemoteAssetLinkMatch[]> {
    return this.store.listRecoverableRemoteAssetLinks()
  }

  upsertRemoteAssetLink(
    workflowId: string,
    runId: string,
    artifactId: string,
    expectedContentIdentity: string,
    expectedLinkRevision: number | undefined,
    link: RemoteAssetLink,
  ): Promise<GenerationArtifact> {
    return this.store.upsertRemoteAssetLink(
      workflowId,
      runId,
      artifactId,
      expectedContentIdentity,
      expectedLinkRevision,
      link,
    )
  }

  recoverOnStartup(
    options: GenerationRuntimeStartupRecoveryOptions = {},
  ): Promise<readonly GenerationRecoveryResult[]> {
    if (this.disposed) return Promise.reject(new Error('Generation runtime is shutting down.'))
    if (this.recoveryPromise) return this.recoveryPromise
    this.registrationClosed = true
    this.recoveryPromise = (async () => {
      for (const hook of this.preRecoveryHooks) {
        if (this.disposed) throw new Error('Generation runtime is shutting down.')
        await hook()
      }
      if (this.disposed) throw new Error('Generation runtime is shutting down.')
      await this.stopRemovedModelRuns()
      const recovered = await this.application.recoverOnStartup(options)
      for (const result of recovered) this.notifyRunUpdated(result.run)
      return recovered
    })().catch((error: unknown) => {
      if (!this.disposed) this.recoveryPromise = undefined
      throw error
    })
    return this.recoveryPromise
  }

  waitForRun(runId: string): Promise<void> {
    return this.scheduler.waitForRun(runId)
  }
  waitForIdle(): Promise<void> {
    return this.scheduler.waitForIdle()
  }
  inFlightDiagnostics(): GenerationInFlightDiagnostics {
    return this.scheduler.diagnostics()
  }
  dispose(): Promise<GenerationRuntimeShutdownResult> {
    if (!this.disposePromise) this.disposePromise = this.disposeInternal()
    return this.disposePromise
  }

  private async disposeInternal(): Promise<GenerationRuntimeShutdownResult> {
    this.disposed = true
    this.registrationClosed = true
    this.runUpdatedListeners.clear()
    this.scheduler.stopAccepting()
    for (const signal of this.cancellationSignals.values()) signal.abort('shutdown')
    const drained = await this.scheduler.waitForIdleWithin(this.shutdownDrainMs)
    if (!drained) {
      this.onExecutionError(new Error('Generation runtime shutdown drain timed out.'), 'shutdown')
    }
    for (const runId of [...this.cancellationSignals.keys()]) {
      if (!this.scheduler.hasRun(runId)) this.releaseCancellationSignal(runId)
    }
    this.persistenceClosed = true
    await this.store.close?.()
    return Object.freeze({ drained })
  }

  private notifyRunUpdated(run: GenerationRun): void {
    this.knownRuns.set(run.id, run)
    try {
      this.onRunUpdated(run)
    } catch (error) {
      this.reportObserverFailure(error, run.id)
    }
    for (const listener of this.runUpdatedListeners) {
      try {
        listener(run)
      } catch (error) {
        this.reportObserverFailure(error, run.id)
      }
    }
  }

  /** Durable state is already committed; observers must never revoke its command acknowledgement. */
  private reportObserverFailure(error: unknown, runId: string): void {
    try {
      this.onExecutionError(error, runId)
    } catch {
      console.error('[video-tool main] generation observer failure reporting failed')
    }
  }

  private cancellationSignalFor(runId: string): HostCancellationSignal {
    let signal = this.cancellationSignals.get(runId)
    if (!signal) {
      signal = new HostCancellationSignal()
      this.cancellationSignals.set(runId, signal)
      this.scheduler.attachCancellationSignal(runId)
      if (this.disposed) signal.abort('shutdown')
    }
    return signal
  }

  private releaseCancellationSignal(runId: string): void {
    // A terminal observer must not replace an aborted signal while a late
    // worker or concurrent cancel operation still owns an asynchronous callback.
    if (this.scheduler.hasRun(runId) || this.cancellationOperations.has(runId)) return
    this.cancellationSignals.delete(runId)
    this.scheduler.detachCancellationSignal(runId)
  }

  private assertAccepting(): void {
    if (this.disposed || !this.scheduler.isAccepting) throw new Error('Generation runtime is shutting down.')
  }
}
