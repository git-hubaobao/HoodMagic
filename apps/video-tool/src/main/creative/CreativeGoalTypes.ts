import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { StoryboardDocument } from '../../shared/workbench/storyboardContracts'
import type { DirectorScene } from '../../shared/workbench/director'
import type { AnimationDocument } from '../../shared/animation/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { CreativeDeliveryProof } from './tools/CreativeDeliveryVerifier'

/** Main-only DTOs. Move the model-visible proposal/schema to shared at integration;
 * never expose confirmation, slot binding, authority or these reader ports as tools. */
export type * from '../../shared/creative/goals'
import type { GoalNativeRef, GoalSlotBinding, GoalProposal, GoalRef, GoalRequirement } from '../../shared/creative/goals'

export type GoalContract = Readonly<{
  version: 1 | 2; rootTurnId: string; projectId: string; sessionId: string; generation: number
  userMessageId: string; userTextHash: string; hash: string; proposal: GoalProposal
  status: 'pending_confirmation' | 'confirmed' | 'needs_revision'; decisionId: string
  bindings: Readonly<Record<string, GoalSlotBinding>>
  confirmation?: Readonly<{ humanOperationId: string; decisionId: string; decisionRevision: number; confirmedAt: string }>
  admission?: Readonly<{ kind: 'policy_admitted'; policyVersion: 'autonomy-2026-11-17.1'; operationId: string; inputId: string; permissionHash: string; admittedAt: string }>
}>
export type GoalPolicyAdmissionResult = Readonly<{ state: 'policy_admitted'; projectId: string; sessionId: string; goalRef: GoalRef; source: 'Main_policy'; policyVersion: 'autonomy-2026-11-17.1'; contractVersion: 2 }>
export type GoalNativeSnapshot = Readonly<{ token: string; ref: GoalNativeRef }> & (
  | Readonly<{ kind: 'canvas'; value: WorkflowDocument }>
  | Readonly<{ kind: 'storyboard'; value: StoryboardDocument }>
  | Readonly<{ kind: 'director'; value: DirectorScene }>
  | Readonly<{ kind: 'photocraft'; value: import('../../shared/photo-editor').PhotoDocument; action: string }>
  | Readonly<{ kind: 'animation'; value: AnimationDocument }>
  | Readonly<{ kind: 'text'; text: string }>
)
export type GoalOriginal = Readonly<{ id: string; sha256: string; sizeBytes: number }>
export type GoalDeliverySnapshot = Readonly<{
  token: string; sourceOperationId: string; sourceRef: GoalNativeRef
  nativeStates: readonly Readonly<{ ref: GoalNativeRef; state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'outcome_unknown' }>[]
  /** The existing production delivery verifier must read original bytes/hash. */
  proofs: readonly CreativeDeliveryProof[]
}>
/** Derived from CURRENT saved destination selection and its exact native
 * adoption receipt; a successful generation or a Library link is insufficient. */
export type GoalAdoptionSnapshot = Readonly<{
  token: string; targetRef: GoalNativeRef
  selections: readonly Readonly<{ sourceOperationId: string; original: GoalOriginal; nativeAdoptionOperationId: string }>[]
}>
/** This port contains actual stored transport/review facts, never a supplied
 * "observed=true" or an LLM completion Boolean. Frame hashes must appear in the
 * SAME acknowledged model input. Audio support must stay unavailable while the
 * adapter forwards only text metadata. */
export type GoalObservationSnapshot = Readonly<{
  token: string; sourceSha256: string; modality: 'image' | 'video_frames' | 'audio'
  observationOperationId: string; rootTurnId: string; sourceOperationId: string
  state: 'prepared' | 'submitted_to_transport'; actualFrameTimesMs: readonly number[]
  /** Main-derived ordered requests from the original native observation
   * receipt, verified against these actual frames/hashes and admitted input. */
  requestedFrameTimesMs?: readonly number[]
  /** An identified native sampling journal is missing/invalid. It must not
   * fall back to legacy exact-time evidence even if times happen to match. */
  frameRequestProofUnavailable?: true
  contentHashes: readonly string[]; wireContentHashes: readonly string[]
  acknowledgedInputId?: string; conclusion?: Readonly<{
    actor: 'model'; inputId: string; observationOperationId: string; text: string
  }>
}>
export type GoalReadContext = Readonly<{ projectId: string; sessionId: string; rootTurnId: string; hash: string; assessmentId?: string }>
export interface GoalNativeReader {
  /** Reuse Main authority/save barrier. Existing references must be saved,
   * readable, authorized and exact; this returns an identity, never completion. */
  resolveExisting(context: GoalReadContext, ref: GoalNativeRef): Promise<GoalSlotBinding>
  /** Must inspect an actual same-root CREATE operation and immutable native
   * assignments, not receipt.artifacts for arbitrary modify/read operations.
   * Main supplies root lineage; the model may select only an ordinal. */
  created(context: GoalReadContext, sourceOperationId: string): Promise<Readonly<{
    sourceOperationId: string; rootTurnId: string; refs: readonly GoalNativeRef[]
  }>>
  read(context: GoalReadContext, ref: GoalNativeRef): Promise<GoalNativeSnapshot>
  delivery(context: GoalReadContext, binding: GoalSlotBinding): Promise<GoalDeliverySnapshot>
  adoption(context: GoalReadContext, ref: GoalNativeRef): Promise<GoalAdoptionSnapshot>
  observations(context: GoalReadContext, sourceOperationId: string): Promise<readonly GoalObservationSnapshot[]>
  /** Authoritative versions for every token read above. Return the CURRENT
   * token for each requested key, including changed/missing identities. */
  versions(context: GoalReadContext, reads: readonly Readonly<{ key: string; token: string }>[]): Promise<Readonly<Record<string, string>>>
}
export type GoalConditionResult = Readonly<{
  id: string; status: 'Passed' | 'Failed' | 'Blocked' | 'Unrun'; code: string
  refs: readonly GoalNativeRef[]; details?: string
}>
export type GoalEvaluation = Readonly<{
  goal: 'unresolved' | 'discussion' | 'native'; status: 'Passed' | 'Failed' | 'Blocked' | 'Unrun'
  replyEnded: boolean; complete: boolean; conditions: readonly GoalConditionResult[]
  code: string; goalRef?: GoalRef
}>
export type GoalTrustedScope = CreativeToolScope
