import { KnownToolRejectionError } from '../CreativeToolRejection'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import type { AgentModelBinding, AgentModelTransport, RuntimeNoProgressCommit, RuntimeNoProgressProof, RuntimeProgressPort, RuntimeProgressState, RuntimeToolPort } from './contracts'
import { assertAgentModelInputBudget } from './AgentModelPolicy'
import type { AgentModelInputObservation } from './AgentModelInputOutcome'
import { hoistRuntimeWireTool } from './HoistRuntimeToolSchema'
import { RuntimeRecoveryContext } from './RuntimeRecoveryContext'
import { RUNTIME_NO_PROGRESS_POLICY, RuntimeToolLoopGuard } from './RuntimeToolLoopGuard'

// Discovery and refreshed Main authority remain reachable in every selection.
export const NATIVE_DISCOVERY_TOOLS = ['native_modules', 'native_load_modules', 'native_schema_read', 'project_context'] as const
// A static tool set must leave useful room for the current input, receipts and
// compaction summary. This does not change the frozen model context ceiling.
export const NATIVE_SELECTION_CONTEXT_RESERVE_TOKENS = 16384

const MAX_BODY = 32 * 1024 * 1024
async function boundedProgress<T>(operation: Promise<T>, code: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try { return await Promise.race([operation, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(code)), RUNTIME_NO_PROGRESS_POLICY.drainTimeoutMs) })]) }
  finally { if (timer) clearTimeout(timer) }
}
type GatewayInput = {
  animationAttempts?: Map<string, number>
  inputId: string; active: boolean; modelAdmissions: number; toolInvocations: number; localRejections: string[]
  guard: RuntimeToolLoopGuard; progressWrite: Promise<void>
  stopping?: Promise<void>; termination?: Readonly<{ proof: RuntimeNoProgressProof; commit: RuntimeNoProgressCommit }> | Readonly<{ unknown: true }>
}
// Windows may assign one of fetch's forbidden service ports to listen(0).
// A locally bound gateway still needs a port accepted by the upstream client.
const UNSAFE_EPHEMERAL_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080])
async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []; let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > MAX_BODY) throw new Error('gateway_request_too_large')
    chunks.push(Buffer.from(chunk))
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('gateway_invalid_object')
  return value as Record<string, unknown>
}
function json(response: ServerResponse, code: number, value: unknown): void {
  response.writeHead(code, { 'content-type': 'application/json' }); response.end(JSON.stringify(value))
}

export class GatewayFailure extends Error {
  constructor(readonly status: number, readonly payload: Record<string, unknown>) {
    super(typeof payload.error === 'string' ? payload.error : 'gateway_failed')
  }
}

/** Direct admission for the embedded agent. Only compatibility tests need the HTTP bridge. */
export class AgentModelGateway {
  private server: Server | undefined
  private readonly token = randomBytes(32).toString('hex')
  private origin: string | undefined
  private readonly sessions = new Set<string>()
  private readonly requests = new Set<AbortController>()
  private activeModels = 0
  private readonly modelQueue: Array<() => void> = []
  private readonly inputs = new Map<string, GatewayInput>()
  private readonly retirementUnconfirmed = new Set<string>()
  private readonly activeToolSelections = new Map<string, { names: ReadonlySet<string>; operationId?: string }>()
  private readonly wireToolCatalogs = new Map<string, ReadonlyMap<string, unknown>>()
  private readonly recoveryContext = new RuntimeRecoveryContext()
  constructor(private readonly options: {
    binding: AgentModelBinding; transport: AgentModelTransport; tools: RuntimeToolPort
    authorizeSession?: (sessionId: string) => Promise<boolean>
    admitRequest?: (fingerprint: string) => Promise<boolean>
    maxConcurrency?: number
    moduleForTool?: Readonly<Record<string,string>>
    progress?: RuntimeProgressPort
    onInputFrozen?: (sessionId: string, inputId: string) => void | Promise<void>
  }) {}
  /** A slot spans admission, upstream headers, and the entire response body. */
  private async acquireModel(signal: AbortSignal): Promise<() => void> {
    const limit = Math.max(1, Math.min(8, this.options.maxConcurrency ?? 2))
    if (signal.aborted) throw new Error('gateway_request_cancelled_before_submission')
    return new Promise<() => void>((resolve, reject) => {
      const abort = () => { const index = this.modelQueue.indexOf(grant); if (index >= 0) this.modelQueue.splice(index, 1); reject(new Error('gateway_request_cancelled_before_submission')) }
      const grant = () => {
        signal.removeEventListener('abort', abort)
        if (signal.aborted) { this.modelQueue.shift()?.(); reject(new Error('gateway_request_cancelled_before_submission')); return }
        this.activeModels++
        let released = false
        resolve(() => { if (released) return; released = true; this.activeModels--; this.modelQueue.shift()?.() })
      }
      if (this.activeModels < limit) grant()
      else { signal.addEventListener('abort', abort, { once: true }); this.modelQueue.push(grant); if (signal.aborted) abort() }
    })
  }
  registerSession(sessionId: string): void { this.sessions.add(sessionId) }
  private defaultToolNames(sessionId: string) {
    return [...NATIVE_DISCOVERY_TOOLS, ...this.options.tools.pinnedToolNames?.(sessionId) ?? []]
  }
  /** Explicit model discovery updates only which registered definitions are
   * projected upstream. It never creates or grants a native capability. */
  selectToolModules(sessionId:string,modules:readonly string[],toolNames?:readonly string[],operationId?:string):readonly string[] {
    if(!this.sessions.has(sessionId))throw new KnownToolRejectionError('runtime_session_not_authorized','The runtime session is unavailable.')
    if (this.options.tools.fixedToolNames?.(sessionId)) throw new KnownToolRejectionError('native_module_not_granted', 'This worker has a fixed catalog.')
    const mapping=this.options.moduleForTool??{},known=new Set(Object.values(mapping))
    const refuse=(code:string,message:string,path:string):never=>{throw new KnownToolRejectionError(code,message,'not_executed',[{code,category:'parameter',messageZh:'请按当前步骤选择更少的已注册工具；之前的合法选集保持。',messageEn:message,effect:'none',path,recovery:'after_correction'}])}
    if(modules.length>6||new Set(modules).size!==modules.length||modules.some(module=>!known.has(module)))refuse('native_module_unsupported','Select distinct modules returned by native_modules.','$.modules')
    const selected=new Set(modules),registered=new Set(this.options.tools.definitions.map(tool=>tool.name))
    if(toolNames&&(toolNames.length===0||toolNames.length>128||new Set(toolNames).size!==toolNames.length))refuse('native_tool_selection_invalid','Select 1–128 distinct registered tool names.','$.toolNames')
    for(const [index,name] of toolNames?.entries()??[])if(!registered.has(name)||mapping[name]&&!selected.has(mapping[name]!))refuse('native_tool_selection_invalid','Select registered tools belonging to the requested modules, or selectable host tools returned by native_modules.',`$.toolNames[${index}]`)
    if(!modules.length&&!toolNames?.length)refuse('native_module_unsupported','Select modules or an explicit toolNames subset.','$.modules')
    const defaults = new Set(this.defaultToolNames(sessionId))
    const requested = toolNames && new Set(toolNames)
    const names=this.options.tools.definitions.filter(tool=>defaults.has(tool.name)||(requested?requested.has(tool.name):!!mapping[tool.name]&&selected.has(mapping[tool.name]!))).map(tool=>tool.name)
    if(names.length>128)refuse('native_module_limit','This selection exceeds the adapted model tool limit. Select fewer tools for the next step.','$.toolNames')
    const wire=this.wireToolCatalogs.get(sessionId)
    if(this.options.binding.contextPolicy){
      // Module loading runs after the native adapter supplied
      // its complete tool catalog. Use its real envelope, not source bytes.
      if(!wire||names.some(name=>!wire.has(name)))refuse('native_tool_catalog_unavailable','Read native_modules in this runtime before changing the selected tools.','$.toolNames')
      try{assertAgentModelInputBudget({tools:names.map(name=>wire!.get(name))},this.options.binding,this.options.binding.maxOutputTokens+NATIVE_SELECTION_CONTEXT_RESERVE_TOKENS)}
      catch(error){if(error instanceof Error&&error.message==='agent_context_budget_exceeded')refuse('native_module_budget_exceeded','The complete selected schemas leave insufficient room for input and receipts. Use toolNames to select only the tools needed for this step.','$.toolNames');throw error}
    }
    this.activeToolSelections.set(sessionId,{names:new Set(names),...(operationId?{operationId}:{})})
    return names
  }
  nativeToolSelection(sessionId:string):Readonly<{operationId:string;toolNames:readonly string[]}>|undefined {
    const selection=this.activeToolSelections.get(sessionId)
    return selection?.operationId?{operationId:selection.operationId,toolNames:[...selection.names]}:undefined
  }
  beginInput(sessionId: string, inputId?: string, restored?: RuntimeProgressState): void {
    if (!inputId) { this.inputs.delete(sessionId); this.recoveryContext.clear(sessionId); return }
    const guard = new RuntimeToolLoopGuard(sessionId, inputId, restored)
    this.inputs.set(sessionId, { inputId, active: !guard.frozen, modelAdmissions: 0, toolInvocations: 0, localRejections: [], guard, progressWrite: Promise.resolve() })
    this.recoveryContext.beginInput(sessionId, inputId)
  }
  async prepareInput(sessionId: string, inputId?: string): Promise<void> {
    const previous = this.inputs.get(sessionId)
    if (previous?.stopping) await previous.stopping
    if (this.retirementUnconfirmed.has(sessionId)) throw new KnownToolRejectionError('runtime_input_retirement_unconfirmed', 'The original runtime prompt retirement is unconfirmed. Reconcile it before another input.')
    const restored = inputId && this.options.progress?.restore ? await boundedProgress(this.options.progress.restore(sessionId, inputId), 'runtime_progress_restore_timeout') : undefined
    this.beginInput(sessionId, inputId, restored)
  }
  inputTermination(sessionId: string, inputId: string) {
    const tracked = this.inputs.get(sessionId)
    return tracked?.inputId === inputId ? tracked.termination : undefined
  }
  async inputSettlement(sessionId: string, inputId: string) {
    const tracked = this.inputs.get(sessionId)
    if (!tracked || tracked.inputId !== inputId) return undefined
    await tracked.stopping
    return tracked.termination
  }
  private persistProgress(tracked: GatewayInput): Promise<void> {
    const snapshot = tracked.guard.snapshot()
    tracked.progressWrite = tracked.progressWrite.then(() => this.options.progress ? boundedProgress(this.options.progress.persist(snapshot.sessionId, snapshot.inputId, snapshot), 'runtime_progress_persist_timeout') : undefined).catch(error => {
      tracked.guard.markUnconfirmed(); tracked.active = false
      throw error
    })
    return tracked.progressWrite
  }
  private async settleStop(tracked: GatewayInput): Promise<void> {
    if (tracked.stopping) return tracked.stopping
    if (!tracked.guard.shouldStop()) return
    tracked.active = false; tracked.guard.freeze()
    tracked.stopping = (async () => {
      try {
        await this.persistProgress(tracked)
        const deadline = Date.now() + RUNTIME_NO_PROGRESS_POLICY.drainTimeoutMs
        while (tracked.guard.draining && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
        const state = tracked.guard.snapshot()
        if (this.inputs.get(state.sessionId) !== tracked) return
        const proof = tracked.guard.stopProof()
        const commit = proof && this.options.progress ? await boundedProgress(this.options.progress.commitStop(proof), 'runtime_progress_commit_timeout') : undefined
        if (proof && commit) {
          tracked.termination = { proof, commit }; tracked.guard.stopped()
          // commitStop already saved the authoritative terminal input and proof.
          // A later projection write cannot turn it into a second execution.
          await this.persistProgress(tracked)
        } else { tracked.guard.markUnconfirmed(); tracked.termination = { unknown: true }; await this.persistProgress(tracked) }
      } catch {
        tracked.guard.markUnconfirmed(); tracked.termination ??= { unknown: true }
      } finally {
        // A failed abort must not allow a surviving old prompt to acquire a new
        // input identity in this gateway. Recovery starts a fresh managed runtime.
        if (this.inputs.get(tracked.guard.sessionId) === tracked) {
          try { if (this.options.onInputFrozen) await boundedProgress(Promise.resolve(this.options.onInputFrozen(tracked.guard.sessionId, tracked.inputId)), 'runtime_input_retirement_timeout') }
          catch { this.retirementUnconfirmed.add(tracked.guard.sessionId); tracked.guard.markUnconfirmed(); tracked.termination = { unknown: true } }
        }
      }
    })()
    return tracked.stopping
  }
  endInput(sessionId: string): void {
    const input = this.inputs.get(sessionId)
    if (input) input.active = false
    this.recoveryContext.clear(sessionId)
  }
  inputObservation(sessionId: string, inputId: string): AgentModelInputObservation | undefined {
    const input = this.inputs.get(sessionId)
    if (!input || input.inputId !== inputId) return undefined
    return { sessionId, inputId, modelAdmissions: input.modelAdmissions, toolInvocations: input.toolInvocations, localRejections: [...input.localRejections] }
  }
  get connection(): { origin: string; token: string } {
    if (!this.origin) throw new Error('gateway_not_started')
    return { origin: this.origin, token: this.token }
  }
  async start(): Promise<void> {
    if (this.server) return
    for (let attempt = 0; attempt < 16; attempt++) {
      const server = createServer((req, res) => { void this.handle(req, res) }); this.server = server
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('gateway_invalid_address')
      if (address.port >= 1024 && !UNSAFE_EPHEMERAL_PORTS.has(address.port)) { this.origin = `http://127.0.0.1:${address.port}`; return }
      await new Promise<void>(resolve => server.close(() => resolve())); this.server = undefined
    }
    throw new Error('gateway_safe_port_unavailable')
  }
  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.headers.authorization !== `Bearer ${this.token}`) { json(response, 401, { error: 'unauthorized' }); return }
    if (request.method !== 'POST') { json(response, 405, { error: 'method_not_allowed' }); return }
    const controller = new AbortController()
    response.once('close', () => { if (!response.writableEnded) controller.abort() })
    try {
      const session = request.headers['x-hoodmagic-session-id']
      const receipt = await this.dispatch(request.url ?? '', typeof session === 'string' ? session : undefined, await readJson(request), controller, async upstream => {
        // Forward bytes and finish reason unchanged, including streaming tool deltas and usage.
        response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' })
        if (upstream.body) {
          await new Promise<void>((resolve, reject) => {
            const stream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream<Uint8Array>)
            const abort = () => stream.destroy(new Error('gateway_stream_cancelled'))
            controller.signal.addEventListener('abort', abort, { once: true })
            const finish = (error?: Error) => { controller.signal.removeEventListener('abort', abort); if (error) reject(error); else resolve() }
            stream.once('error', finish); response.once('error', finish); response.once('finish', () => finish()); stream.pipe(response)
            if (controller.signal.aborted) abort()
          })
        } else response.end()
      })
      if (receipt) json(response, 200, receipt)
    } catch (error) {
      if (response.headersSent) response.destroy()
      else if (error instanceof GatewayFailure) json(response, error.status, error.payload)
      else json(response, 400, { error: error instanceof Error ? error.message : 'gateway_failed' })
    }
  }
  /** Consume the model stream before releasing its inference slot. No socket or credentials. */
  async model(session: string, body: Record<string, unknown>, signal: AbortSignal, consume: (response: Response) => Promise<void>): Promise<void> {
    const url = this.options.binding.protocol === 'responses' ? '/v1/responses' : '/v1/chat/completions'
    await this.direct(url, session, body, signal, consume)
  }
  async invoke(body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    try { return await this.direct('/tools/execute', undefined, body, signal, async () => {}) }
    catch (error) {
      // Preserve Main's unknown-outcome receipt for reconciliation. Its gate still blocks replay.
      if (error instanceof GatewayFailure) return error.payload
      throw error
    }
  }
  private async direct(url: string, session: string | undefined, body: Record<string, unknown>, signal: AbortSignal, consume: (response: Response) => Promise<void>) {
    signal.throwIfAborted()
    if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY) throw new Error('gateway_request_too_large')
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort, { once: true })
    try { return await this.dispatch(url, session, body, controller, consume) }
    finally { signal.removeEventListener('abort', abort) }
  }
  private async dispatch(url: string, session: string | undefined, body: Record<string, unknown>, controller: AbortController, consume: (response: Response) => Promise<void>) {
    this.requests.add(controller)
    let releaseModel: (() => void) | undefined
    let authorizedModelSession: string | undefined
    let authorizedModelInput: GatewayInput | undefined
    let localRejectionCode: string | undefined
    let modelGuard: RuntimeToolLoopGuard | undefined
    let modelSubmitted = false
    const rejectLocal = (code: string): never => { localRejectionCode = code; throw new Error(code) }
    try {
      if (url === '/tools/execute') {
        const { sessionId, messageId, callId, toolName, args } = body
        if (![sessionId, messageId, callId, toolName].every(x => typeof x === 'string' && x.length > 0)) throw new Error('runtime_tool_identity_missing')
        if (!this.sessions.has(sessionId as string) && !await this.options.authorizeSession?.(sessionId as string)) throw new Error('runtime_session_not_authorized')
        if (!this.options.tools.definitions.some(x => x.name === toolName)) throw new Error('runtime_unknown_tool')
        const fixed = this.options.tools.fixedToolNames?.(sessionId as string)
        const selected=this.activeToolSelections.get(sessionId as string)
        const tracked = this.inputs.get(sessionId as string)
        if (tracked && !tracked.active) throw new KnownToolRejectionError('runtime_input_retired', 'This runtime input was stopped. No new native tool invocation was executed.')
        const recoveryInput = this.recoveryContext.captureInput(sessionId as string)
        if (tracked) tracked.toolInvocations++
        const invocation = { sessionId: sessionId as string, messageId: messageId as string, callId: callId as string, toolName: toolName as string, args, ...(tracked ? { inputId: tracked.inputId } : {}) }
        tracked?.guard.toolStarted()
        try {
          if(fixed ? !fixed.includes(toolName as string) : this.options.moduleForTool&&(selected?!selected.names.has(toolName as string):!this.defaultToolNames(sessionId as string).includes(toolName as string)))throw new KnownToolRejectionError('native_module_not_loaded','Discover and select this exact tool with native_load_modules before calling it.')
          if (tracked && toolName === 'animation_save') {
            const target = (args as {animationId?: unknown})?.animationId
            if (typeof target === 'string') {
              const attempts = tracked.animationAttempts ??= new Map<string, number>()
              const count = attempts.get(target) ?? 0
              if (count >= 3) throw new KnownToolRejectionError('animation_repair_limit',
                'Stop editing this animation for this request. Report the last saved revision and any unresolved issue.')
              attempts.set(target, count + 1)
            }
          }
          const receipt = await this.options.tools.execute(invocation, controller.signal)
          if (recoveryInput) this.recoveryContext.remember(recoveryInput, invocation, receipt)
          tracked?.guard.returned(invocation, receipt, this.options.tools.definitions.find(definition => definition.name === toolName))
          if (tracked) await this.persistProgress(tracked)
          return receipt
        } catch (error) {
          if (tracked) {
            if (error instanceof KnownToolRejectionError) { this.recoveryContext.rememberRefusal(recoveryInput, invocation, error); tracked.guard.rejected(invocation, error) }
            else tracked.guard.markUnconfirmed()
            await this.persistProgress(tracked)
          }
          throw error
        } finally {
          tracked?.guard.toolFinished()
          if (tracked) void this.settleStop(tracked)
        }
      }
      const binding = this.options.binding
      const expectedPath = binding.protocol === 'responses' ? '/v1/responses' : '/v1/chat/completions'
      if (url !== expectedPath) throw new GatewayFailure(404, { error: 'protocol_not_selected' })
      const runtimeSessionId = session
      if (typeof runtimeSessionId !== 'string' || (!this.sessions.has(runtimeSessionId) && !await this.options.authorizeSession?.(runtimeSessionId))) throw new Error('runtime_session_not_authorized')
      authorizedModelSession = runtimeSessionId
      authorizedModelInput = this.inputs.get(runtimeSessionId)
      if (authorizedModelInput && !authorizedModelInput.active) rejectLocal('gateway_input_retired_before_submission')
      if (body.model !== 'creative-agent') throw new Error('agent_model_alias_mismatch')
      let projectedBody:Record<string,unknown>={...body}
      const fixed = this.options.tools.fixedToolNames?.(runtimeSessionId)
      const available = fixed ?? this.activeToolSelections.get(runtimeSessionId)?.names ?? this.defaultToolNames(runtimeSessionId)
      if((fixed || this.options.moduleForTool)&&Array.isArray(body.tools)){
        const visible=new Set(available),registered=new Set(this.options.tools.definitions.map(tool=>tool.name))
        const catalog=new Map<string,unknown>()
        for(const tool of body.tools){const value=tool as {name?:string;function?:{name?:string}},name=value.function?.name??value.name;if(name&&registered.has(name))catalog.set(name,hoistRuntimeWireTool(tool))}
        // Compaction requests have no tools. They must not erase this catalog.
        if(!fixed && catalog.size)this.wireToolCatalogs.set(runtimeSessionId,catalog)
        projectedBody.tools=body.tools.filter(tool=>{const value=tool as {name?:string;function?:{name?:string}},name=value.function?.name??value.name;return !!name&&registered.has(name)&&visible.has(name)})
      }
      if (Array.isArray(projectedBody.tools)) projectedBody.tools = projectedBody.tools.map(hoistRuntimeWireTool)
      if (Array.isArray(projectedBody.tools) && projectedBody.tools.length > 128) rejectLocal('agent_tool_limit')
      const correction = authorizedModelInput?.guard.correction()
      if (correction) this.recoveryContext.activate(this.recoveryContext.captureInput(runtimeSessionId))
      const selectedBody = projectedBody
      const project = (bounded: boolean) => {
        projectedBody = this.recoveryContext.project(runtimeSessionId, selectedBody, binding.protocol, bounded)
        if (authorizedModelInput) projectedBody = authorizedModelInput.guard.project(projectedBody, binding.protocol, [...available])
      }
      try { project(false) }
      catch (error) {
        if (error instanceof Error && ['runtime_recovery_context_identity_budget_exceeded', 'runtime_recovery_context_request_shape_invalid'].includes(error.message)) rejectLocal(error.message)
        throw error
      }
      const tokenFields = ['max_tokens', 'max_completion_tokens', 'max_output_tokens'] as const
      const suppliedLimits = tokenFields.filter(key => body[key] !== undefined).map(key => body[key])
      if (suppliedLimits.some(value => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > binding.maxOutputTokens)) rejectLocal('agent_token_budget_exceeded')
      if (new Set(suppliedLimits).size > 1) rejectLocal('agent_token_parameters_conflict')
      const tokenLimit = (suppliedLimits[0] as number | undefined) ?? binding.maxOutputTokens
      const tokenParameter = binding.tokenParameter ?? (binding.protocol === 'responses' ? 'max_output_tokens' : 'max_tokens')
      if (binding.protocol === 'responses' ? tokenParameter !== 'max_output_tokens' : tokenParameter === 'max_output_tokens') throw new Error('agent_token_parameter_protocol_mismatch')
      try {
        try { assertAgentModelInputBudget(projectedBody, binding, tokenLimit) }
        catch (error) {
          if (!(error instanceof Error) || error.message !== 'agent_context_budget_exceeded' ||
              !this.activeToolSelections.has(runtimeSessionId) || !Array.isArray(projectedBody.tools) || !projectedBody.tools.length) throw error
          project(true)
          assertAgentModelInputBudget(projectedBody, binding, tokenLimit)
        }
      }
      catch (error) {
        if (error instanceof Error && error.message === 'agent_context_budget_exceeded') {
          const recoveryInput = this.recoveryContext.captureInput(runtimeSessionId)
          if (recoveryInput) this.recoveryContext.activate(recoveryInput)
          rejectLocal(error.message)
        }
        if (error instanceof Error && error.message === 'agent_input_character_budget_exceeded') rejectLocal(error.message)
        throw error
      }
      const actualBody: Record<string, unknown> = { ...projectedBody, model: binding.modelId }
      for (const key of tokenFields) delete actualBody[key]
      actualBody[tokenParameter] = tokenLimit
      const fingerprint = createHash('sha256').update(JSON.stringify({ session: runtimeSessionId, provider: binding.providerId, protocol: binding.protocol, body: actualBody })).digest('hex')
      releaseModel = await this.acquireModel(controller.signal)
      if (controller.signal.aborted) throw new Error('gateway_request_cancelled_before_submission')
      // A queued request retains its exact original input. Stop/new-input may
      // retire it while another session owns the inference slot; it must not
      // be admitted or relabelled with the replacement input's identity.
      if (this.inputs.get(runtimeSessionId) !== authorizedModelInput || authorizedModelInput && !authorizedModelInput.active) rejectLocal('gateway_input_retired_before_submission')
      if (this.options.admitRequest && !await this.options.admitRequest(fingerprint)) throw new Error('submission_already_recorded_reconciliation_required')
      if (controller.signal.aborted) throw new Error('gateway_request_cancelled_before_submission')
      // Durable admission can yield while flushing the existing ledger. Keep
      // that original reservation, but never send a retired input afterwards.
      if (this.inputs.get(runtimeSessionId) !== authorizedModelInput || authorizedModelInput && !authorizedModelInput.active) rejectLocal('gateway_input_retired_before_submission')
      const tracked = authorizedModelInput
      if (tracked) tracked.modelAdmissions++
      modelGuard = tracked?.guard
      modelGuard?.modelStarted()
      modelSubmitted = true
      // This is after the inference slot, durable admission and final original
      // input check. Local budget refusals and slot waiting never count.
      const transmission = this.options.transport({ binding, body: actualBody, signal: controller.signal, ...(tracked ? { runtimeInput: { sessionId: runtimeSessionId, inputId: tracked.inputId } } : {}) })
      // Progress persistence can yield after transport submission. Keep an
      // immediate rejection observed even if that durable write then fails.
      void transmission.catch(() => undefined)
      // The trusted transport has actually received this exact request body.
      // Persisting a prepared correction before this call would be false proof.
      if (correction && tracked) { tracked.guard.transported(fingerprint, binding.protocol); await this.persistProgress(tracked) }
      const upstream = await transmission
      await consume(upstream)
    } catch (error) {
      const code = error instanceof Error ? error.message : 'gateway_failed'
      if (authorizedModelSession && localRejectionCode) {
        authorizedModelInput?.localRejections.push(localRejectionCode)
      }
      if (modelSubmitted && modelGuard) modelGuard.markUnconfirmed()
      if (error instanceof GatewayFailure) throw error
      if (localRejectionCode === 'agent_context_budget_exceeded') {
        // The native runtime recognizes 413/context_length_exceeded
        // and compacts this session before continuing. This rejection happened
        // before durable model admission/transport; no supplier call is replayed.
        throw new GatewayFailure(413, { error: { code: 'context_length_exceeded', type: 'invalid_request_error', message: 'agent_context_budget_exceeded: maximum context length exceeded' } })
      }
      throw new GatewayFailure(400, url !== '/tools/execute' ? {error:code} : error instanceof KnownToolRejectionError ? {error:error.message,code:error.code,effect:error.outcome==='not_executed'?'none':'committed',recovery:error.outcome==='not_executed'?'after_correction':'none',diagnostics:error.diagnostics} : {error:'The Main operation did not return a confirmed result. Inspect the original operation identity.',code:'tool_outcome_unknown',effect:'unknown',recovery:'inspect_original'})
    } finally { modelGuard?.modelFinished(); releaseModel?.(); this.requests.delete(controller) }
  }
  async close(): Promise<void> {
    this.recoveryContext.clearAll()
    for (const request of this.requests) request.abort()
    const server = this.server; this.server = undefined; this.origin = undefined
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
  }
}
