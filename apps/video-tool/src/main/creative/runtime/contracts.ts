/** Private Main/runtime contracts. Never expose server tokens or filesystem locators in preload. */
export const NATIVE_AGENT_VERSION = 'hoodmagic-1' as const
export const LEGACY_AGENT_VERSION = '1.19.5' as const
export type AgentProtocol = 'chat_completions' | 'responses'
export type AgentModelBinding = Readonly<{
  providerId: string; modelId: string; protocol: AgentProtocol; toolCallingVerified: boolean
  maxOutputTokens: number; contextTokens: number; supportsImages?: boolean
  tokenParameter?: 'max_tokens' | 'max_completion_tokens' | 'max_output_tokens'
  configuredMaxOutputTokens?: number
  maxInputChars?: number
  outputLimitSource?: 'conservative' | 'connection' | 'model' | 'application'
  contextPolicy?: Readonly<{ version: 1; source: 'conservative_application'; contextTokens: number; reservedTokens: number; estimator: 'utf8_bytes_div_2' }>
}>
export type RuntimeToolDefinition = Readonly<{
  name: string; description: string; parameters: Record<string, unknown>
  outputSchema?: Record<string, unknown>
  contractVersion?: string; schemaHash?: string; nativeEntry?: string; access?: 'read' | 'write'
  /** Main-pinned installation identity. Visibility never grants execution. */
  capability?: Readonly<{ kind: 'native' | 'skill' | 'mcp'; installationId?: string; installationRevision?: number; version?: string; contentHash?: string; schemaHash?: string }>
}>
export type RuntimeProgressEntry = Readonly<{ toolName: string; argsHash: string; outcomeHash: string; token: string }>
/** Bounded Main-only continuation data. It contains hashes, not user content. */
export type RuntimeProgressState = Readonly<{
  version: 1; sessionId: string; inputId: string; sequence: number
  phase: 'active' | 'stopping' | 'stopped' | 'unconfirmed'
  observations: number; recent: readonly RuntimeProgressEntry[]
  outcomes: readonly Readonly<{ key: string; hash: string }>[]
  /** Complete schema identities observed in Main load receipts. Their finite
   * domain is the accepted input's frozen registered tool catalog. */
  loadedSchemas?: readonly string[]
  correction?: Readonly<{ factsHash: string; atObservation: number; requestFingerprint?: string; protocol?: AgentProtocol; transportedAt?: string }>
  reason: 'repeated_known_rejection' | 'repeated_native_outcome'
  afterCorrection: readonly RuntimeProgressEntry[]
}>
export type RuntimeNoProgressProof = Readonly<{
  version: 1; sessionId: string; inputId: string; code: 'runtime_no_progress_stopped'
  observations: number; repeatedCycles: number; afterCorrectionCycles: number
  reason: RuntimeProgressState['reason']; toolNames: readonly string[]
  recent: readonly RuntimeProgressEntry[]; correction: NonNullable<RuntimeProgressState['correction']>
  knownOutcomesOnly: true; stateHash: string
}>
export type RuntimeNoProgressCommit = Readonly<{ operationId: string; revision: number }>
export type RuntimeProgressPort = Readonly<{
  restore?(sessionId: string, inputId: string): Promise<RuntimeProgressState | undefined>
  persist(sessionId: string, inputId: string, state: RuntimeProgressState): Promise<void>
  /** Main must atomically reread original input/epoch, operations, workers,
   * continuations and gates before saving this proof AND its terminal input.
   * undefined is a refusal to certify; it never authorizes retry or clears a gate. */
  commitStop(proof: RuntimeNoProgressProof): Promise<RuntimeNoProgressCommit | undefined>
}>
export type RuntimeToolInvocation = Readonly<{
  sessionId: string; messageId: string; callId: string; toolName: string; args: unknown
  /** Gateway-owned active input; never accepted from the tool HTTP body. */
  inputId?: string
}>
export type RuntimeToolReceipt = Readonly<{
  operationId: string; state: string; targetRefs: readonly unknown[]; [key: string]: unknown
}>
export type RuntimeFilePart = Readonly<{ type: 'file'; mime: 'image/png' | 'image/jpeg' | 'image/webp'; url: string; filename?: string }>
export type RuntimeToolPort = Readonly<{
  /** A Main-issued fixed catalog replaces discovery and any prior selection. */
  fixedToolNames?(sessionId: string): readonly string[] | undefined
  /** Main may keep required tools available alongside discovery and dynamic module selections. */
  pinnedToolNames?(sessionId: string): readonly string[] | undefined
  definitions: readonly RuntimeToolDefinition[]
  execute(invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt>
}>
/** The host transport binds to an already validated provider connection and adds its secret in Main. */
export type AgentModelTransport = (request: Readonly<{
  binding: AgentModelBinding; body: Record<string, unknown>; signal: AbortSignal
  /** Gateway-owned input binding; never forwarded to provider JSON. */
  runtimeInput?: Readonly<{ sessionId: string; inputId: string }>
}>) => Promise<Response>
/** Trusted runtime metadata stays in Main. A compaction summary is runtime
 * context, never a reply to the user, even when it contains ordinary text. */
export type RuntimeMessage = Readonly<{ id: string; role: string; parts: readonly unknown[]; completed?: boolean; error?: unknown; summary?: boolean; mode?: string; agent?: string; parentId?: string }>
export function isInternalRuntimeMessage(message: Readonly<{ summary?: unknown; mode?: unknown; agent?: unknown }>): boolean {
  return message.summary === true || message.mode === 'compaction' || message.agent === 'compaction'
}
export type RuntimeEvent = Readonly<{ type: string; sessionId?: string; payload: unknown; reconciliationRequired: boolean }>
export type RuntimeNativeToolSelection = Readonly<{ operationId: string; toolNames: readonly string[] }>
export interface CreativeRuntimeAdapter {
  start(): Promise<void>
  health(): Promise<{ healthy: boolean; version: string }>
  createSession(input: { title: string; parentId?: string }): Promise<string>
  listSessions(): Promise<readonly { id: string; parentId?: string; title: string }[]>
  messages(sessionId: string, signal?: AbortSignal): Promise<readonly RuntimeMessage[]>
  send(sessionId: string, text: string, inputId?: string, files?: readonly RuntimeFilePart[]): Promise<readonly RuntimeMessage[]>
  stop(sessionId: string): Promise<void>
  events(signal: AbortSignal): AsyncIterable<RuntimeEvent>
  answerPermission?(requestId: string, response: 'once' | 'always' | 'reject'): Promise<void>
  answerQuestion?(requestId: string, answers: readonly (readonly string[])[]): Promise<void>
  close(): Promise<void>
}

/** Main supplies the same scoped tool, model and recovery ports to every loop.
 * An adapter selects visible tools; permission and effects remain in Main. */
export interface CreativeHarnessRuntimeAdapter extends CreativeRuntimeAdapter {
  selectNativeModules(sessionId: string, modules: readonly string[], toolNames?: readonly string[], operationId?: string): readonly string[]
  nativeToolSelection(sessionId: string): RuntimeNativeToolSelection | undefined
}
export type CreativeHarnessRuntimeOptions = Readonly<{
  profileDirectory: string
  binding: AgentModelBinding
  transport: AgentModelTransport
  tools: RuntimeToolPort
  maxConcurrency: number
  progress: RuntimeProgressPort
  moduleForTool: Readonly<Record<string, string>>
}>
/** Construction only: begin work after Main calls start. This port is not IPC-configurable. */
export type CreativeHarnessRuntimeFactory = (options: CreativeHarnessRuntimeOptions) => Promise<CreativeHarnessRuntimeAdapter> | CreativeHarnessRuntimeAdapter
