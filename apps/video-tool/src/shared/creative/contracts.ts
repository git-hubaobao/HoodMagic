/** Product identities deliberately do not reuse workflow.projectId or folderId. */
export type CreativeToolTarget = { kind:'photocraft'|'director_scene'|'storyboard'|'edit_project'|'animation'; id:string; revision:number }
export type ProductionMode = 'generation' | 'vibe_motion'
export type LocalAssistantSession = Readonly<{ projectId: string; sessionId: string }>
export type CreationMode = 'canvas' | 'chat' | 'mixed'
export type CreativeEntityKind = 'project' | 'workspace' | 'session' | 'task' | 'link' | 'document' | 'work' | 'operation' | 'extension' | 'settings' | 'lease' | 'continuation' | 'observation'
export type CreativeRecord<T = Record<string, unknown>> = Readonly<{
  id: string; kind: CreativeEntityKind; projectId?: string | undefined; revision: number
  value: T; createdAt: string; updatedAt: string
}>
export type CreativeProject = CreativeRecord<{ title: string; creationMode: CreationMode; lifecycle: 'active' | 'archived' | 'trashed'; brief: string; modelId?:string; sortOrder?:number; contextRevision?:number }>
export type CreativeSession = CreativeRecord<{ agentWork?: Pick<CreativeToolTarget,'kind'|'id'> | {kind:'canvas';id:string}; productionMode?: ProductionMode; title: string; workspaceId: string; role: 'primary' | 'worker'; runtimeSessionId?: string; runtimeBinding?: string; runtimeHistoryInvalidationId?: string; lifecycle?: 'active' | 'archived'; modelId?: string; paused?: boolean; queueStopPending?: string; messages: readonly CreativeMessage[]; messageCount?:number; draft: string; draftContext?:readonly import('./assistant').CreativeInputReference[] }>
export type CreativeMessage = Readonly<{ toolTarget?: CreativeToolTarget; productionMode?: ProductionMode; id: string; role: 'user' | 'assistant' | 'system'; text: string; createdAt: string; refs?: readonly CreativeTarget[]; inputReferences?:readonly import('./assistant').CreativeInputReference[]; turnId?:string; editOfMessageId?:string; answerSourceTurnId?:string; parts?:readonly Readonly<{type:'text';text:string}>[]; status?:'queued'|'running'|'completed'|'cancelled'|'failed_before_submit'|'reconciliation_required' }>
export type CreativeTarget = Readonly<{ kind: string; id: string; revision?: number; parentId?: string; workspaceItemId?: string }>
export type CreativeTask = CreativeRecord<{ workspaceItemId: string; taskKind: 'chat' | 'canvas'; sortOrder: number; operationId: string; phase: 'prepared' | 'committed'; title?: string; sessionId?: string }>
export type CreativeEvent = Readonly<{ sequence: number; projectId: string; sessionId?: string | undefined; workItemId?: string | undefined; operationId?: string | undefined; type: string; data: unknown; createdAt: string }>
export type CreativeSnapshot = Readonly<{ projects: readonly CreativeProject[]; sessions: readonly CreativeSession[]; tasks: readonly CreativeTask[]; documents: readonly CreativeRecord[]; work: readonly CreativeRecord[]; links: readonly CreativeRecord[]; events: readonly CreativeEvent[]; lastSequence: number }>
export type CreativeMutation = Readonly<{ kind: CreativeEntityKind; id: string; projectId?: string | undefined; expectedRevision: number; value: Record<string, unknown> }>
/** Main read dependencies are checked in the same SQLite transaction as writes.
 * Collection checks detect a new lease/grant as well as changed existing rows. */
export type CreativeReadCheck = Readonly<{ kind: CreativeEntityKind; id: string; projectId?: string; expectedRevision: number } | { kind: CreativeEntityKind; projectId: string; expectedCollectionHash: string }>
export type CreativeCommit = Readonly<{ operationId: string; fingerprint: string; mutations: readonly CreativeMutation[]; readChecks?: readonly CreativeReadCheck[]; result: unknown; event?: Omit<CreativeEvent, 'sequence' | 'createdAt'> }>
/** The array is the complete active-project set in its requested order. Search,
 * archived and trash projections must never be submitted as ordering scopes. */
export type CreativeProjectReorderRequest = Readonly<{ type: 'reorderProjects'; operationId: string; scope: 'active'; projects: readonly Readonly<{ projectId: string; expectedRevision: number }>[] }>
export type CreativeProjectReorderResult = Readonly<{ scope: 'active'; projects: readonly Readonly<{ projectId: string; revision: number; sortOrder: number }>[] }>
export type CreativeQueuedInputChangeRequest = Readonly<{ type: 'updateQueuedInput'; operationId: string; sessionId: string; inputOperationId: string; expectedRevision: number; text?: string; remove?: boolean }>
export type CreativeQueuedInputChangeReceipt = Readonly<{ operationId: string; state: 'withdrawn' | 'queued' }>
export type CreativeQueuedInputChangeRead = Readonly<{ state: 'applied'; receipt: CreativeQueuedInputChangeReceipt } | { state: 'not_recorded' }>
export type CreativeSettings = Readonly<{ modelId: string; providerId: string; runtimeExecutable: string; inferenceConcurrency: number; mediaConcurrency?: number; generationBudget: number; renderConcurrency: number; reviewPolicy?: import('./approvals').CreativeReviewPolicy }>
export type CreativeAgentModelProbeStatus = Readonly<{ state: 'passed' | 'retest_required' | 'untested' | 'unavailable'; evidenceVersion?: number }>
/** Main validates incoming control requests into this scope before any effect.
 * An omitted scope is retained only for old clients/receipts; an explicit scope
 * never falls back to a broader scope when its required identity is missing. */
export type CreativeScopedControl =
  | Readonly<{ scope: 'project'; action: 'pause' | 'resume' | 'stop' }>
  | Readonly<{ scope: 'session'; sessionId: string; action: 'pause' | 'resume' | 'stop' }>
  | Readonly<{ scope: 'work'; workItemId: string; sessionId?: string; action: 'pause' | 'resume' | 'stop' }>
  | Readonly<{ scope: 'object'; targetId: string; sessionId?: string; workItemId?: string; action: 'takeover' | 'release' }>
export type CanvasOriginalRetryEntry = Readonly<{ originalOperationId:string; turnId:string; operationRevision:number; workflowId:string; graphRevision:number }>
export type CreativeRequest =
  | import('./legacyMigration').LegacyMigrationRequest
  | import('../nativeTools/mcp').NativeMcpRequest
  | { type: 'nativeCapabilities' }
  | { type: 'nativeContinuations'; projectId: string; sessionId: string }
  | { type: 'reconcileNativeContinuation'; projectId: string; sessionId: string; continuationId: string; expectedRevision: number; runtimeInputOperationId: string; dispatchClaimId: string }
  | { type: 'resolveCurrentInput'; operationId: string; projectId: string; sessionId: string; objectKind: string; objectId: string }
  | { type: 'readiness'; projectId?: string; sessionId?: string; modelId?: string }
  | { type: 'conversationEvents'; sessionId: string; afterSequence?: number; limit?: number }
  | { type: 'inputReferences'; projectId: string }
  | { type: 'inspectCanvasOriginal'; projectId:string; sessionId:string; originalOperationId?:string }
  | { type: 'retryCanvasOriginal'; projectId:string; sessionId:string; originalOperationId:string; expectedOperationRevision:number }
  | { type: 'inputReferencePreview'; projectId: string; sessionId: string; reference: import('./assistant').CreativeInputReference }
  | { type: 'importInputFiles'; operationId: string; projectId: string }
  | { type: 'inputQueue'; sessionId: string; includeWithdrawn?: boolean }
  | CreativeQueuedInputChangeRequest
  | { type: 'readQueuedInputChange'; original: CreativeQueuedInputChangeRequest }
  | { type: 'restoreQueuedDraft'; operationId: string; sessionId: string; inputOperationId: string; expectedSessionRevision: number; expectedInputRevision: number }
  | { type: 'snapshot'; projectId?: string; agentSessionId?: string; afterSequence?: number }
  | { type: 'openToolAgent'; target: CreativeToolTarget; projectId?:string }
  | { type: 'sessionMessages'; sessionId:string; beforeId?:string; limit?:number }
  | import('./canvasIntent').CanvasIntentRequest
  | { type: 'openCanvasAgent'; boardId: string }
  | import('./canvasWorker').CanvasWorkerRequest
  | import('../plugins/catalog').UndoPluginAdoption
  | import('./storyboardPlan').StoryboardPlanRequest
  | import('./shotAssembly').ShotRequest
  | import('./canvasPlan').CanvasPlanRequest
  | import('./projectMaterial').MaterialRequest
  | import('./projectTemplate').ProjectTemplateRequest
  | import('../plugins/catalog').PluginRequest
  | { type: 'copyProjectFile'; operationId: string; projectId: string }
  | { type: 'createProjectFolder'; operationId: string; title: string }
  | { type: 'openProjectFolder'; operationId: string }
  | { type: 'bindProjectFolder'; operationId: string; projectId: string }
  | { type: 'recentProjectFolders' }
  | { type: 'reopenProjectFolder'; operationId: string; key: string }
  | { type: 'revealProjectFolder'; projectId: string }
  | { type: 'createProjectFile'; operationId: string; title: string }
  | { type: 'startLocalAssistant'; operationId: string }
  | { type: 'recentProjectFiles' }
  | { type: 'reopenProjectFile'; key: string; operationId: string }
  | { type: 'openProjectFile'; operationId: string }
  | { type: 'saveProjectFile'; operationId: string; projectId: string }
  | { type: 'createProject'; operationId: string; title: string; creationMode: CreationMode }
  | { type: 'sessionDeletionImpact'; projectId: string; sessionId: string }
  | ({ type: 'deleteSession' } & import('./sessionDeletion').CreativeSessionDeletionRequest)
  | { type: 'projectDeletionImpact'; projectId: string }
  | ({ type: 'deleteProject' } & import('./projectDeletion').CreativeProjectDeletionRequest)
  | { type: 'updateProject'; operationId: string; projectId: string; expectedRevision: number; title?: string; brief?: string; modelId?:string; sortOrder?:number; creationMode?: CreationMode; lifecycle?: 'active' | 'archived' | 'trashed' }
  | CreativeProjectReorderRequest
  | { type: 'sessionTools'; projectId:string; sessionId:string }
  | { type: 'sessionToolTarget'; projectId:string; sessionId:string; kind:import('./sessionTools').CreativeSessionToolKind; id:string }
  | { type: 'locateObject'; projectId:string; objectKind:string; objectId:string; parentId?:string; revision?:number }
  | { type: 'artifactPresentation'; projectId: string; refs: readonly import('./artifacts').CreativeArtifactRef[] }
  | { type: 'createSession'; operationId: string; projectId: string; title: string }
  | { type: 'updateSession'; operationId: string; sessionId: string; expectedRevision: number; title?: string; modelId?: string; lifecycle?: 'active' | 'archived' }
  | { type: 'saveSessionDraft'; operationId: string; sessionId: string; expectedRevision: number; draft: string; context?: readonly import('./assistant').CreativeInputReference[] }
  | { type: 'createTask'; operationId: string; projectId: string; sessionId?: string; kind: 'chat' | 'canvas'; title: string }
  | { type: 'moveTask'; operationId: string; workspaceItemId: string; projectId?: string; expectedRevision: number }
  | { type: 'send'; toolTarget?: CreativeToolTarget; productionMode?: ProductionMode; operationId: string; sessionId: string; text: string; context?: readonly import('./assistant').CreativeInputReference[]; editOfMessageId?: string }
  | { type: 'reanswer'; operationId: string; sessionId: string; sourceTurnId: string }
  | { type: 'continueAnswer'; operationId: string; sessionId: string; sourceAnswerId: string }
  | { type: 'control'; operationId: string; projectId: string; sessionId?: string; scope?: CreativeScopedControl['scope']; workItemId?: string; targetId?: string; action: CreativeScopedControl['action'] }
  | { type: 'effectGates'; projectId:string; sessionId?:string; includeResolved?:boolean }
  | { type: 'reviewLocations'; projectId:string; sessionId:string }
  | { type: 'toolApprovals'; projectId: string; sessionId: string; includeResolved?: boolean }
  | ({ type: 'resolveToolApproval' } & import('./approvals').CreativeToolApprovalResolution)
  | { type: 'readToolApprovalResolution'; original: import('./approvals').CreativeToolApprovalResolution }
  | { type: 'resolveEffectGate'; operationId:string; projectId:string; gateId:string; expectedRevision:number; reason:string }
  | { type: 'readEffectGateRelease'; operationId:string; projectId:string; gateId:string; expectedRevision:number; reason:string }
  | { type: 'answerDecision'; operationId:string; projectId:string; decisionId:string; expectedRevision:number; answer:string }
  | { type: 'reviseDecision'; operationId:string; projectId:string; decisionId:string; expectedRevision:number; answer:string }
  | { type: 'resolveDecisionReview'; operationId:string; projectId:string; decisionId:string; expectedRevision:number; reason:string }
  | { type: 'settings' }
  | { type: 'saveSettings'; operationId: string; expectedRevision: number; settings: CreativeSettings }
  | { type: 'runtimeCheck'; install?: boolean; action?: 'check_update' | 'repair' }
  | { type: 'testAgentModel'; modelId?: string }
  | { type: 'cancelRuntimeInstall' }
  | { type: 'grantDirectory'; operationId:string; projectId:string }
  | { type: 'directoryGrants'; projectId:string }
  | { type: 'directoryEntries'; projectId:string; grantId:string; directory?:string; after?:string; limit?:number }
  | { type: 'importDirectoryFiles'; operationId:string; projectId:string; grantId:string; relativePaths:readonly string[] }
  | { type: 'revokeDirectory'; operationId:string; projectId:string; grantId:string; expectedRevision:number }
  | { type: 'cloudUploadPermission'; operationId:string; projectId:string; enabled:boolean }
  | { type: 'linkObject'; operationId:string; projectId:string; objectKind:'animation'|'storyboard_book'|'director_scene'|'library_entry'; objectId:string }
  | { type: 'unlinkObject'; operationId:string; projectId:string; linkId:string; expectedRevision:number }
  | { type: 'saveDocument'; operationId:string; projectId:string; documentId:string; expectedRevision:number; title:string; text:string }
  | { type: 'listImportedChatHistory'; workspaceItemId:string }
  | { type: 'adoptAnimation'; request:import('../animation/adoption').AnimationAdoptionRequest }
  | { type: 'extensions' }
  | { type: 'installSkill'; operationId: string; directory?: string; repository?: string; ref?: string; skillSubdirectory?:string }
  | { type: 'configureMcp'; operationId: string; id?: string; expectedRevision?:number; name: string; transport: 'stdio' | 'http'; executable?: string; args?: readonly string[]; url?: string; token?: string; authMode?: 'token' | 'oauth'; projectIds: readonly string[] }
  | { type: 'extensionControl'; operationId: string; id: string; expectedRevision: number; action: 'enable' | 'disable' | 'uninstall' | 'test' | 'oauth_connect' | 'oauth_disconnect' | 'oauth_cancel'; projectIds?: readonly string[] }
  | { type: 'exportProject'; operationId: string; projectId: string }
  | { type: 'importProject'; operationId: string }
export type CreativeResponse = Readonly<{ snapshot?: CreativeSnapshot; result?: unknown; error?: import('./assistant').CreativeAssistantError }>
export interface CreativeApi { readonly projectFileWindow?: boolean; creative(request: CreativeRequest): Promise<CreativeResponse>; onCreativeConversation?(listener:(event:{sessionId:string})=>void):()=>void }
export const CREATIVE_CHANNEL = 'hoodmagic:creative:request'
export type { CreativeArtifactPresentation, CreativeArtifactRef } from './artifacts'
export type { CreativeReviewPolicy, CreativeToolApproval, CreativeToolApprovalResolution } from './approvals'
export type { CanvasSelectionTarget, CreativeCanvasSelectionReference, CreativeAssistantError, CreativeModelState, CreativeModelChoice, CreativeInputReference, CreativeInputReferencePreview, CreativeRunState, CreativeQueuedInput, CreativeReadiness, CreativeConversationEvent } from './assistant'
