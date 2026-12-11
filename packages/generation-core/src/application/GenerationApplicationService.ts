import {
  assertGenerationMediaCapability,
  canonicalJson,
  type CancelGenerationCommand,
  type ClearGenerationSelectionCommand,
  compileRetryStartCommand,
  createAcceptedGenerationRun,
  createGenerationRunEvent,
  type GenerationArtifact,
  GenerationDomainError,
  type GenerationRun,
  type GenerationRunError,
  type GenerationRunEventType,
  type GenerationSelection,
  generationCommandFingerprint,
  immutableJsonSnapshot,
  isTerminalGenerationRun,
  type JsonObject,
  type PinGenerationArtifactCommand,
  type ReconcileGenerationResultCommand,
  type ResumeAutoGenerationSelectionCommand,
  type RetryGenerationCommand,
  type StartGenerationCommand,
  validateGenerationCommand,
} from '../domain'
import type {
  GenerationExecutor,
  GenerationRunReference,
  NodeRunCursor,
  ReconcileResult,
  SubmitResult,
} from '../repositories'
import type { GenerationRunTransition } from '../state'
import {
  type AdoptGenerationProviderBindingInput,
  GenerationApplicationError,
  type GenerationApplicationServiceDependencies,
  type GenerationScheduleReason,
  generationTerminalTransitionForSubmitResult,
  generationTransitionEventType,
  generationTransitionPayload,
  nextGenerationSubmissionSequence,
} from './GenerationApplicationContracts'
import { finalizeGenerationArtifacts } from './GenerationArtifactFinalization'
import { validatePreparedGenerationSubmission } from './GenerationPreSubmitValidation'
import { adoptGenerationProviderBinding } from './GenerationProviderBindingAdoption'
import {
  applyGenerationReconcileResult,
  isProviderResultRecoveryRun,
  reconcileGenerationProviderResult,
} from './GenerationProviderResultRecovery'
import {
  GenerationQueryService,
  GenerationRunNotFoundError,
  requireExpectedGenerationRun,
} from './GenerationQueryService'
import {
  clearGenerationSelection,
  pinGenerationArtifact,
  resumeAutoGenerationSelection,
} from './GenerationSelectionCommands'
import { replayClaimedGenerationStart } from './GenerationStartReplay'
import {
  type GenerationStartupRecoveryOptions,
  preserveRecoverableReconcileInterruption,
  recoverGenerationApplicationOnStartup,
} from './GenerationStartupRecovery'

type AcceptedRunResult = Readonly<{ run: GenerationRun; replay: boolean }>
const referenceFor = (run: GenerationRun): GenerationRunReference => ({ workflowId: run.workflowId, runId: run.id })

const isRetryableFinalizationFailure = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { retryable?: unknown; code?: unknown }
  if (candidate.retryable === false) return false
  return (
    candidate.retryable === true ||
    [
      'EBUSY',
      'EPERM',
      'EAGAIN',
      'EINTR',
      'EMFILE',
      'ENFILE',
      'SQLITE_BUSY',
      'SQLITE_LOCKED',
      'generation_database_busy',
      'generation_database_queue_full',
    ].includes(String(candidate.code))
  )
}
const maximumFinalizationRetries = 3

export class GenerationApplicationService {
  private readonly queries: GenerationQueryService
  private readonly finalizationRetries = new Map<string, number>()
  constructor(private readonly dependencies: GenerationApplicationServiceDependencies) {
    this.queries = new GenerationQueryService(dependencies)
  }
  start = (command: StartGenerationCommand): Promise<GenerationRun> => this.startInternal(command, true)
  /** Accepts a command already validated by a narrow Main application boundary. */
  startPrevalidated = (command: StartGenerationCommand): Promise<GenerationRun> => this.startInternal(command, false)
  async retry(command: RetryGenerationCommand): Promise<GenerationRun> {
    validateGenerationCommand(command)
    const source = await this.queries.requireRun(command.sourceRunId)
    const start = compileRetryStartCommand(command, source)
    return this.startInternal(start, command.mode === 'current_node_configuration')
  }
  async reconcileProviderResult(command: ReconcileGenerationResultCommand): Promise<GenerationRun> {
    return reconcileGenerationProviderResult(command, this.queries, this.dependencies, (run) =>
      this.schedule(run, 'recovery'),
    )
  }
  async cancel(command: CancelGenerationCommand): Promise<GenerationRun> {
    validateGenerationCommand(command)
    const run = await this.claimRunCommand(command.runId, command.commandId, generationCommandFingerprint(command))
    if (isTerminalGenerationRun(run)) return run
    const executor = this.executorFor(run)
    if (!executor.capabilities.supportsCancellation) {
      throw new GenerationApplicationError('cancel_unsupported', `Cancellation is not supported for run ${run.id}.`)
    }
    const result = await executor.cancel(run, this.context(run.id))
    if (result.disposition === 'already_terminal') return this.reconcile(run.id)
    if (result.disposition === 'unsupported') {
      throw new GenerationApplicationError('cancel_unsupported', `Cancellation is not supported for run ${run.id}.`)
    }
    if (result.disposition === 'unknown') {
      throw new GenerationApplicationError('cancel_unknown', `Cancellation outcome is unknown for run ${run.id}.`)
    }
    return this.commitAfterExternal(run, { type: 'cancel', reason: command.reason, at: this.dependencies.clock.now() })
  }

  pinArtifact = (command: PinGenerationArtifactCommand): Promise<GenerationSelection> =>
    pinGenerationArtifact(this.dependencies, command)

  resumeAutoSelection = (command: ResumeAutoGenerationSelectionCommand): Promise<GenerationSelection> =>
    resumeAutoGenerationSelection(this.dependencies, command)

  clearSelection = (command: ClearGenerationSelectionCommand): Promise<GenerationSelection> =>
    clearGenerationSelection(this.dependencies, command)

  adoptProviderBinding = (input: AdoptGenerationProviderBindingInput): Promise<GenerationRun> =>
    adoptGenerationProviderBinding(this.dependencies, input)

  async reconcile(runId: string): Promise<GenerationRun> {
    let run = await this.queries.requireRun(runId)
    if (isTerminalGenerationRun(run)) return run
    if (run.status === 'accepted' || run.status === 'preparing' || run.status === 'prepared') {
      return this.execute(referenceFor(run))
    }
    const executor = this.executorFor(run)
    if (run.status === 'submitting' && run.mediaKind !== 'audio') {
      run = await this.markSubmissionUnknown(run)
      if (!executor.recoverLocalOutput) return run
    }
    const recoverySource = run.mediaKind === 'text' && isProviderResultRecoveryRun(run) && run.retrySourceRunId
      ? await this.queries.requireRun(run.retrySourceRunId) : undefined
    if (recoverySource && (recoverySource.mediaKind !== 'text' || recoverySource.workflowId !== run.workflowId || recoverySource.nodeId !== run.nodeId || canonicalJson(recoverySource.inputSnapshot) !== canonicalJson(run.inputSnapshot) || canonicalJson(recoverySource.configurationSnapshot) !== canonicalJson(run.configurationSnapshot) || canonicalJson(recoverySource.owner ?? null) !== canonicalJson(run.owner ?? null))) {
      throw new GenerationApplicationError('provider_reconcile_recovery_ineligible', 'The saved text output does not belong to this recovery snapshot.')
    }
    const localRecovery = (run.status === 'submission_unknown' && !run.providerBinding || recoverySource) && executor.recoverLocalOutput
    if (run.status === 'finalizing') {
      try {
        if (recoverySource && executor.recoverLocalOutput) {
          const checkpoint = await executor.recoverLocalOutput(recoverySource, this.context(run.id))
          this.context(run.id).cancellation.throwIfAborted()
          if (checkpoint.status === 'provider_succeeded') return await this.finalize(run, executor, checkpoint.artifacts, checkpoint.output, checkpoint.outputSummary)
        }
        return await this.finalize(run, executor)
      } catch (error) {
        return this.handleFinalizationFailure(run, error)
      }
    }
    if (!run.providerBinding && !isProviderResultRecoveryRun(run) && run.mediaKind !== 'audio' && !localRecovery) {
      if (run.status === 'submission_unknown') return run
      throw new GenerationApplicationError(
        'provider_result_invalid',
        `Run ${run.id} cannot reconcile ${run.status} without a provider binding.`,
      )
    }

    let result: ReconcileResult
    try {
      const dispatch = () => localRecovery
        ? localRecovery.call(executor, recoverySource ?? run, this.context(run.id))
        : executor.reconcile(run, this.context(run.id))
      result = await (this.dependencies.withProviderDispatchAdmission?.(run, dispatch) ?? dispatch())
      if (recoverySource && result.status === 'unknown') result = { status: 'failed', error: { code: 'text_output_checkpoint_unavailable', message: 'No complete local text checkpoint is available. No provider request was made.', retryable: false } }
      this.context(run.id).cancellation.throwIfAborted()
    } catch (error) {
      this.context(run.id).cancellation.throwIfAborted()
      if (await preserveRecoverableReconcileInterruption(error, run, this.dependencies)) throw error
      // A reconciler is outside the transactional boundary.  Do not leave a
      // persisted run silently active when its observation itself fails: make
      // the safe, retryable projection durable so recovery and the UI can
      // distinguish it from an unchanged provider task and offer a retry.
      return this.commitAfterExternal(run, {
        type: 'fail',
        error: this.dependencies.toRunError(error, 'reconcile'),
        at: this.dependencies.clock.now(),
      })
    }
    try {
      run = await applyGenerationReconcileResult(run, executor, result, {
        clock: this.dependencies.clock,
        toRunError: this.dependencies.toRunError,
        commitAfterExternal: (current, transition) => this.commitAfterExternal(current, transition),
        markSubmissionUnknown: (current, error) => this.markSubmissionUnknown(current, error),
        finalize: (current, targetExecutor, supplied, output, outputSummary) =>
          this.finalize(current, targetExecutor, supplied, output, outputSummary),
      })
    } catch (error) {
      this.context(run.id).cancellation.throwIfAborted()
      const latest = await this.queries.requireRun(run.id)
      if (latest.status !== 'finalizing') throw error
      return this.handleFinalizationFailure(latest, error)
    }
    if (run.status === 'queued' || run.status === 'running') await this.schedule(run, 'reconcile')
    return run
  }

  recoverOnStartup = (options: GenerationStartupRecoveryOptions = {}) =>
    recoverGenerationApplicationOnStartup(
      this.dependencies,
      this.queries,
      {
        requireRun: (reference) => this.requireRun(reference),
        commitAfterExternal: (run, transition) => this.commitAfterExternal(run, transition),
        schedule: (run, reason) => this.schedule(run, reason),
        canRecoverLocalOutput: (run) =>
          typeof this.dependencies.executors[run.mediaKind]?.recoverLocalOutput === 'function',
      },
      options,
    )

  private async startInternal(command: StartGenerationCommand, validateRevision: boolean): Promise<GenerationRun> {
    validateGenerationCommand(command)
    const replay = await replayClaimedGenerationStart(this.dependencies, command)
    if (replay) {
      if (!isTerminalGenerationRun(replay)) await this.schedule(replay, 'replay')
      return replay
    }
    const accept = (validatedCommand: StartGenerationCommand): Promise<AcceptedRunResult> =>
      this.dependencies.unitOfWork.transact(validatedCommand.workflowId, async (unitOfWork) => {
        const sequence = await nextGenerationSubmissionSequence(unitOfWork, validatedCommand)
        const candidate = createAcceptedGenerationRun(validatedCommand, sequence, this.dependencies)
        const decision = await unitOfWork.claimCommand({
          commandId: validatedCommand.commandId,
          fingerprint: candidate.commandFingerprint,
          runId: candidate.id,
          claimedAt: candidate.acceptedAt,
        })
        if (decision.kind === 'conflict') throw decision.error
        if (decision.kind === 'replay') {
          const existing = await unitOfWork.getRun(decision.runId)
          if (!existing) throw new GenerationRunNotFoundError(decision.runId)
          return { run: existing, replay: true }
        }
        if (validatedCommand.mediaKind === 'audio') {
          let cursor: NodeRunCursor | undefined
          do {
            const page = await unitOfWork.listNodeRuns(validatedCommand.workflowId, validatedCommand.nodeId, cursor)
            const activeAudio = page.items.find((run) => run.mediaKind === 'audio' && !isTerminalGenerationRun(run))
            if (activeAudio) {
              const code =
                activeAudio.status === 'submission_unknown' ? 'submission_unknown' : 'audio_preparation_failed'
              throw new GenerationApplicationError(code, code)
            }
            cursor = page.nextCursor
          } while (cursor)
        }
        await unitOfWork.insertRun(candidate)
        await unitOfWork.appendEvents([
          this.event(candidate, 'command.claimed', { commandId: validatedCommand.commandId }),
          this.event(candidate, 'run.accepted', { mediaKind: candidate.mediaKind, submittedBy: candidate.submittedBy }),
        ])
        return { run: candidate, replay: false }
      })
    const accepted = validateRevision
      ? await this.dependencies.nodeRevisionGuard.withValidatedNodeRevision(command, accept)
      : await accept(command)
    if (!isTerminalGenerationRun(accepted.run))
      await this.schedule(accepted.run, accepted.replay ? 'replay' : 'accepted')
    return accepted.run
  }

  private async execute(reference: GenerationRunReference): Promise<GenerationRun> {
    let run = await this.requireRun(reference)
    if (isTerminalGenerationRun(run)) return run
    if (run.status === 'submitting') return run
    if (run.status === 'submission_unknown')
      return run.providerBinding || run.mediaKind === 'audio' || this.executorFor(run).recoverLocalOutput
        ? this.reconcile(run.id)
        : run
    if (run.status === 'queued' || run.status === 'running' || run.status === 'finalizing')
      return this.reconcile(run.id)
    const executor = this.executorFor(run)
    if (run.status === 'accepted') {
      run = await this.commitAfterExternal(run, {
        type: 'advance',
        status: 'preparing',
        at: this.dependencies.clock.now(),
      })
      if (isTerminalGenerationRun(run)) return run
    }
    let prepared: unknown
    try {
      prepared = await executor.prepare({ ...this.context(run.id), run })
      this.context(run.id).cancellation.throwIfAborted()
    } catch (error) {
      this.context(run.id).cancellation.throwIfAborted()
      await this.commitAfterExternal(run, {
        type: 'fail',
        error: this.dependencies.toRunError(error, 'prepare'),
        at: this.dependencies.clock.now(),
      })
      throw error
    }
    const preparedContext = (current: GenerationRun) => ({ ...this.context(current.id), run: current })
    run = await validatePreparedGenerationSubmission(
      this.dependencies.preSubmitValidator,
      executor,
      prepared,
      preparedContext,
      run,
      (current, transition) => this.commitAfterExternal(current, transition),
      (error) => this.dependencies.toRunError(error, 'prepare'),
      () => this.dependencies.clock.now(),
    )
    if (isTerminalGenerationRun(run)) return run
    let result: SubmitResult
    try {
      const dispatch = () => executor.submit(prepared, { ...this.context(run.id), run })
      result = await (this.dependencies.withProviderDispatchAdmission?.(run, dispatch) ?? dispatch())
      this.context(run.id).cancellation.throwIfAborted()
    } catch (error) {
      this.context(run.id).cancellation.throwIfAborted()
      await this.markSubmissionUnknown(run, this.dependencies.toRunError(error, 'reconcile'))
      throw error
    }
    return this.applySubmitResult(run, executor, result)
  }

  private async applySubmitResult(
    run: GenerationRun,
    executor: GenerationExecutor<unknown>,
    result: SubmitResult,
  ): Promise<GenerationRun> {
    const terminal = generationTerminalTransitionForSubmitResult(result, this.dependencies.clock.now())
    if (terminal) return this.commitAfterExternal(run, terminal)
    if (result.disposition === 'submission_unknown') {
      return this.markSubmissionUnknown(run, result.error)
    }
    if (result.disposition === 'completed') {
      const finalizing = await this.commitAfterExternal(run, {
        type: 'advance',
        status: 'finalizing',
        at: this.dependencies.clock.now(),
      })
      if (isTerminalGenerationRun(finalizing)) return finalizing
      try {
        return await this.finalize(finalizing, executor, result.artifacts, result.output)
      } catch (error) {
        return this.handleFinalizationFailure(finalizing, error)
      }
    }
    if (!result.provider?.trim() || !result.accountScope?.trim() || !result.providerTaskId?.trim()) {
      await this.markSubmissionUnknown(run)
      throw new GenerationApplicationError(
        'provider_result_invalid',
        'Provider acceptance omitted its durable binding.',
      )
    }
    let routingSnapshot: JsonObject | undefined
    if (result.providerTaskRoutingSnapshot !== undefined) {
      try {
        routingSnapshot = immutableJsonSnapshot(result.providerTaskRoutingSnapshot)
      } catch (error) {
        await this.markSubmissionUnknown(run)
        throw error
      }
    }
    let queued: GenerationRun
    try {
      queued = await this.bindAndQueue(
        run,
        result.provider,
        result.accountScope,
        result.providerTaskId,
        routingSnapshot,
      )
    } catch (error) {
      // The external request was accepted. A conflicting identity or a rolled
      // back binding transaction cannot establish ownership of that task, and
      // must never leave this run looking like a submission still in progress.
      // Preserve a concurrent cancellation or already-committed adoption.
      const latest = await this.queries.requireRun(run.id)
      if (isTerminalGenerationRun(latest) || latest.providerBinding) return latest
      if (latest.status === 'submitting') {
        const conflict = error instanceof GenerationDomainError && error.code === 'provider_binding_conflict'
        await this.markSubmissionUnknown(latest, {
          code: conflict ? 'provider_binding_conflict' : 'provider_binding_persistence_failed',
          message: conflict
            ? 'The provider returned a task identity already owned by another run. Verify the original submission before continuing.'
            : 'The provider accepted the request, but its task binding could not be saved. Verify the original submission before continuing.',
          retryable: false,
        })
      }
      throw error
    }
    if (!isTerminalGenerationRun(queued)) await this.schedule(queued, 'reconcile')
    return queued
  }

  private async handleFinalizationFailure(run: GenerationRun, error: unknown): Promise<GenerationRun> {
    this.context(run.id).cancellation.throwIfAborted()
    const latest = await this.queries.requireRun(run.id)
    if (isTerminalGenerationRun(latest)) {
      this.finalizationRetries.delete(run.id)
      return latest
    }
    const attempt = (this.finalizationRetries.get(run.id) ?? 0) + 1
    if (isRetryableFinalizationFailure(error) && attempt <= maximumFinalizationRetries) {
      this.finalizationRetries.set(run.id, attempt)
      await this.schedule(latest, 'reconcile')
      return latest
    }
    this.finalizationRetries.delete(run.id)
    const localSource = run.mediaKind === 'text' && isProviderResultRecoveryRun(run) && run.retrySourceRunId
      ? await this.queries.requireRun(run.retrySourceRunId) : run
    const sameTextTarget = localSource.mediaKind === 'text' && localSource.workflowId === run.workflowId && localSource.nodeId === run.nodeId && canonicalJson(localSource.inputSnapshot) === canonicalJson(run.inputSnapshot) && canonicalJson(localSource.configurationSnapshot) === canonicalJson(run.configurationSnapshot) && canonicalJson(localSource.owner ?? null) === canonicalJson(run.owner ?? null)
    const hasLocalOutput = run.mediaKind === 'text' && sameTextTarget && await this.executorFor(run).hasLocalOutput?.(localSource) === true
    const projected = this.dependencies.toRunError(error, 'reconcile')
    return this.commitAfterExternal(latest, {
      type: 'fail',
      error: hasLocalOutput ? { code: 'text_output_materialization_failed', message: 'A complete local copy of the generated text is available but could not be saved as a result.', retryable: false, recoveryAvailable: true, ...(projected.textDiagnostic ? { textDiagnostic: projected.textDiagnostic } : {}) } : projected,
      at: this.dependencies.clock.now(),
    })
  }

  private finalize(
    run: GenerationRun,
    executor: GenerationExecutor<unknown>,
    supplied?: readonly GenerationArtifact[],
    output?: JsonObject,
    outputSummary?: GenerationRun['outputSummary'],
  ): Promise<GenerationRun> {
    return finalizeGenerationArtifacts(
      this.dependencies,
      {
        context: (runId) => this.context(runId),
        requireExpectedRun: (unitOfWork, runId, expectedRevision) =>
          requireExpectedGenerationRun(unitOfWork, runId, expectedRevision),
        event: (current, type, payload) => this.event(current, type, payload),
      },
      run,
      executor,
      supplied,
      output,
      outputSummary,
    ).then((completed) => {
      this.finalizationRetries.delete(run.id)
      return completed
    })
  }

  private async bindAndQueue(
    run: GenerationRun,
    provider: string,
    accountScope: string,
    providerTaskId: string,
    routingSnapshot?: JsonObject,
  ): Promise<GenerationRun> {
    return this.dependencies.unitOfWork.transact(run.workflowId, async (unitOfWork) => {
      let current = await requireExpectedGenerationRun(unitOfWork, run.id, run.revision)
      const binding = { provider, accountScope, providerTaskId, boundAt: this.dependencies.clock.now() }
      const existingOwner = await unitOfWork.findByProviderBinding(binding)
      if (existingOwner && existingOwner.id !== current.id) {
        throw new GenerationDomainError(
          'provider_binding_conflict',
          `Provider task ${providerTaskId} is already bound to run ${existingOwner.id}.`,
        )
      }
      current = await unitOfWork.transitionRun(current.id, current.revision, {
        type: 'bind_provider',
        binding,
        at: binding.boundAt,
      })
      if (routingSnapshot) await unitOfWork.putProviderTaskRoutingSnapshot(current.id, routingSnapshot)
      const boundEvent = this.event(current, 'provider.bound', { accountScope, provider, providerTaskId })
      current = await unitOfWork.transitionRun(current.id, current.revision, {
        type: 'advance',
        status: 'queued',
        at: this.dependencies.clock.now(),
      })
      await unitOfWork.appendEvents([boundEvent, this.event(current, 'run.status_changed', { status: 'queued' })])
      return current
    })
  }

  private async claimRunCommand(runId: string, commandId: string, fingerprint: string): Promise<GenerationRun> {
    const workflowId = await this.dependencies.runDirectory.findWorkflowId(runId)
    if (!workflowId) throw new GenerationRunNotFoundError(runId)
    return this.dependencies.unitOfWork.transact(workflowId, async (unitOfWork) => {
      const run = await unitOfWork.getRun(runId)
      if (!run) throw new GenerationRunNotFoundError(runId)
      const decision = await unitOfWork.claimCommand({
        commandId,
        fingerprint,
        runId,
        claimedAt: this.dependencies.clock.now(),
      })
      if (decision.kind === 'conflict') throw decision.error
      if (decision.kind === 'claim') {
        await unitOfWork.appendEvents([this.event(run, 'command.claimed', { commandId })])
      }
      return run
    })
  }

  private async commitAfterExternal(run: GenerationRun, transition: GenerationRunTransition): Promise<GenerationRun> {
    const cancellation = this.context(run.id).cancellation
    cancellation.throwIfAborted()
    try {
      return await this.dependencies.unitOfWork.transact(run.workflowId, async (unitOfWork) => {
        cancellation.throwIfAborted()
        await requireExpectedGenerationRun(unitOfWork, run.id, run.revision)
        cancellation.throwIfAborted()
        const next = await unitOfWork.transitionRun(run.id, run.revision, transition)
        if (next.revision !== run.revision) {
          await unitOfWork.appendEvents([
            this.event(next, generationTransitionEventType(transition), generationTransitionPayload(transition)),
          ])
        }
        cancellation.throwIfAborted()
        return next
      })
    } catch (error) {
      if (error instanceof GenerationDomainError && error.code === 'revision_conflict') {
        const latest = await this.queries.requireRun(run.id)
        if (isTerminalGenerationRun(latest)) return latest
      }
      throw error
    }
  }

  private markSubmissionUnknown(run: GenerationRun, error?: GenerationRunError): Promise<GenerationRun> {
    return this.commitAfterExternal(run, {
      type: 'advance',
      status: 'submission_unknown',
      ...(error ? { error } : {}),
      at: this.dependencies.clock.now(),
    })
  }

  private executorFor(run: GenerationRun): GenerationExecutor<unknown> {
    const executor = this.dependencies.executors[run.mediaKind]
    if (!executor) throw new GenerationApplicationError('executor_not_found', `No executor for ${run.mediaKind}.`)
    assertGenerationMediaCapability(executor.capabilities, run.mediaKind)
    return executor
  }

  private context = (runId: string) => ({
    clock: this.dependencies.clock,
    ids: this.dependencies.ids,
    cancellation: this.dependencies.cancellationFor(runId),
  })

  private async schedule(run: GenerationRun, reason: GenerationScheduleReason): Promise<void> {
    const reference = referenceFor(run)
    await this.dependencies.scheduler.schedule(reference, reason, () => this.execute(reference))
  }

  private requireRun = (reference: GenerationRunReference): Promise<GenerationRun> =>
    this.dependencies.unitOfWork.transact(reference.workflowId, async (unitOfWork) => {
      const run = await unitOfWork.getRun(reference.runId)
      if (!run) throw new GenerationRunNotFoundError(reference.runId)
      return run
    })

  private event(run: GenerationRun, type: GenerationRunEventType, payload: JsonObject) {
    return createGenerationRunEvent(
      { workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, type, revision: run.revision, payload },
      this.dependencies,
    )
  }
}
