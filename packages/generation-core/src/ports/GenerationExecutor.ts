import type { GenerationArtifact } from '../artifact'
import type { GenerationModelCapabilities } from '../capabilities'
import type { JsonObject } from '../json'
import type { GenerationRun, GenerationRunError, GenerationRunOutputSummary, MediaKind } from '../run'
import type { Clock } from './Clock'
import type { IdGenerator } from './IdGenerator'

export interface CancellationSignal {
  readonly aborted: boolean
  /** Optional live signal for transports that can abort an in-flight request. */
  readonly signal?: AbortSignal
  throwIfAborted(): void
}

export type ExecutorContext = Readonly<{
  clock: Clock
  ids: IdGenerator
  cancellation: CancellationSignal
}>

export type PrepareContext = ExecutorContext & Readonly<{ run: GenerationRun }>
export type SubmitContext = ExecutorContext & Readonly<{ run: GenerationRun }>
export type ReconcileContext = ExecutorContext
export type CancelContext = ExecutorContext
export type MaterializeContext = ExecutorContext & Readonly<{ output?: JsonObject }>

export type SubmitResult = Readonly<{
  disposition: 'cancelled' | 'completed' | 'failed' | 'provider_accepted' | 'submission_unknown'
  providerTaskId?: string
  provider?: string
  accountScope?: string
  /** Main-private routing data; never copied into GenerationRun or events. */
  providerTaskRoutingSnapshot?: JsonObject
  output?: JsonObject
  artifacts?: readonly GenerationArtifact[]
  error?: GenerationRunError
  cancellationReason?: 'shutdown' | 'superseded' | 'user'
}>

export type ReconcileResult = Readonly<{
  status: 'queued' | 'running' | 'submission_unknown' | 'provider_succeeded' | 'failed' | 'cancelled' | 'unknown'
  output?: JsonObject
  /** A normalized 0..100 provider observation, never a timer-derived estimate. */
  providerPercent?: number
  /** Safe, provider-independent output-loss telemetry persisted with a successful run. */
  outputSummary?: GenerationRunOutputSummary
  artifacts?: readonly GenerationArtifact[]
  error?: GenerationRunError
  cancellationReason?: 'shutdown' | 'superseded' | 'user'
}>

export type CancelResult = Readonly<{
  disposition: 'cancelled' | 'already_terminal' | 'unsupported' | 'unknown'
}>

export interface GenerationExecutor<TPrepared = unknown> {
  readonly mediaKind: MediaKind
  readonly capabilities: GenerationModelCapabilities
  prepare(context: PrepareContext): Promise<TPrepared>
  discardPrepared?(prepared: TPrepared, context: PrepareContext): Promise<void>
  submit(prepared: TPrepared, context: SubmitContext): Promise<SubmitResult>
  reconcile(run: GenerationRun, context: ReconcileContext): Promise<ReconcileResult>
  /** Reads a verified local response checkpoint only; must never submit or contact a provider. */
  recoverLocalOutput?(run: GenerationRun, context: ReconcileContext): Promise<ReconcileResult>
  /** Verifies a local checkpoint only. Must not submit or contact a provider. */
  hasLocalOutput?(run: GenerationRun): Promise<boolean>
  cancel(run: GenerationRun, context: CancelContext): Promise<CancelResult>
  materialize?(run: GenerationRun, context: MaterializeContext): Promise<readonly GenerationArtifact[]>
}
