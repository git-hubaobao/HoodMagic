import { spawn, type ChildProcess } from 'node:child_process'
import { appendFile, cp, mkdir, readFile, readdir, realpath, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { createOpencodeClient, type OpencodeClient } from '@opencode-ai/sdk/v2/client'
import type { Event as OpenCodeEvent } from '@opencode-ai/sdk/v2/types'
import { AgentModelGateway } from './AgentModelGateway'
import { openCodeAgentModelConfiguration } from './AgentModelPolicy'
import { AgentInputRejectedBeforeSubmitError } from './AgentModelInputOutcome'
import { RuntimeInputNoProgressError } from './RuntimeToolLoopGuard'
import { OpenCodeRuntimeConnection } from './OpenCodeRuntimeConnection'
import { compactRuntimeToolSchema } from './CompactRuntimeToolSchema'
import { isKnownOpenCodeRuntimeEvent } from '../CreativeRuntimeEvents'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256, type AgentModelBinding, type AgentModelTransport, type CreativeHarnessRuntimeAdapter, type CreativeHarnessRuntimeFactory, type RuntimeEvent, type RuntimeMessage, type RuntimeProgressPort, type RuntimeToolPort } from './contracts'

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const BUILTIN_TOOLS = ['bash', 'shell', 'read', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'webfetch', 'websearch', 'task', 'question', 'todowrite', 'todoread', 'lsp', 'skill', 'plan_enter', 'plan_exit']
/** fs.cp cannot traverse Electron's virtual ASAR directory. Resolve its real
 * unpacked sibling before inspecting/copying the fixed official helper. */
export function openCodePluginRootCandidates(searchPaths: readonly string[]): readonly string[] {
  return [...new Set(searchPaths.map(candidate => path.join(candidate.replace(/(^|[\\/])app\.asar(?=[\\/]|$)/iu, '$1app.asar.unpacked'), '@opencode-ai', 'plugin')))]
}
export async function resolvePinnedOpenCodePluginRoot(searchPaths: readonly string[]): Promise<string> {
  for (const root of openCodePluginRootCandidates(searchPaths)) {
    try {
      const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version?: string }
      if (pkg.version === OPENCODE_VERSION) return root
    } catch { /* Continue through physical unpacked and development package paths. */ }
  }
  throw new Error('pinned_opencode_plugin_package_missing')
}
/** CreateProcess reserves a trailing separator and NUL inside MAX_PATH for
 * cwd. Node can create longer directories but spawning from them fails with
 * ENOENT and unconnected stdio pipes. Preserve every usable legacy cwd. */
export function openCodeWorkingDirectory(profileDirectory: string, shortWorkDirectory?: string, platform = process.platform): string {
  const legacy = path.join(path.resolve(profileDirectory), 'work')
  if (platform !== 'win32' || legacy.length <= 258) return legacy
  const work = shortWorkDirectory ? path.resolve(shortWorkDirectory) : undefined
  if (!work || work.length > 258) throw new Error('opencode_work_directory_too_long')
  return work
}
export function openCodeTemporaryDirectory(profileDirectory: string, workDirectory: string, platform = process.platform): string {
  const legacy = path.join(path.resolve(profileDirectory), 'tmp')
  if (platform !== 'win32' || legacy.length <= 258) return legacy
  // The official runtime's first project discovery also needs a Win32-usable
  // TEMP. Keep durable config/database/receipts at their original profile paths.
  const temporary = path.join(path.resolve(workDirectory), 'tmp')
  if (temporary.length > 258) throw new Error('opencode_work_directory_too_long')
  return temporary
}
export type OpenCodeRuntimeOptions = Readonly<{
  executablePath: string; profileDirectory: string; binding: AgentModelBinding
  /** Main-owned stable fallback only for a legacy cwd exceeding Windows limits. */
  workDirectory?: string
  transport: AgentModelTransport; tools: RuntimeToolPort
  authorizeSession?: (sessionId: string) => Promise<boolean>
  maxConcurrency?: number
  moduleForTool?: Readonly<Record<string,string>>
  progress?: RuntimeProgressPort
}>

/** A thin adapter: the official runtime performs the complete model/tool loop. */
/** OpenCode wraps legacy tool arguments in an input property. Compact repeated
 * schemas without dropping constraints, then rebase pointers to that wrapper.
 * Annotation/const/default payloads are data, and $id starts a separate resource. */
export function wrapNativeRuntimeToolSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const maps = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies'])
  const arrays = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems'])
  const singles = new Set(['items', 'additionalItems', 'additionalProperties', 'unevaluatedItems', 'unevaluatedProperties', 'propertyNames', 'contains', 'not', 'if', 'then', 'else', 'contentSchema'])
  const rebase = (value: unknown, parentResourceIsWrapped: boolean): unknown => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const node = value as Record<string, unknown>
    const wrapped = parentResourceIsWrapped && !(typeof node.$id === 'string' && node.$id.length > 0)
    return Object.fromEntries(Object.entries(node).map(([key, item]) => {
      if (wrapped && ['$ref', '$dynamicRef', '$recursiveRef'].includes(key) && typeof item === 'string') {
        if (item.startsWith('#')) {
          let fragment: string | undefined
          try { fragment = decodeURIComponent(item.slice(1)) } catch { /* Keep malformed URI fragments for the native schema validator. */ }
          if (fragment === '' || fragment?.startsWith('/')) return [key, `#/properties/input${item.slice(1)}`]
        }
      }
      if (maps.has(key) && item && typeof item === 'object' && !Array.isArray(item)) {
        return [key, Object.fromEntries(Object.entries(item).map(([name, child]) => [name, rebase(child, wrapped)]))]
      }
      if ((arrays.has(key) || key === 'items') && Array.isArray(item)) return [key, item.map(child => rebase(child, wrapped))]
      if (singles.has(key)) return [key, rebase(item, wrapped)]
      return [key, item]
    }))
  }
  return { input: rebase(compactRuntimeToolSchema(schema), true) }
}
export const createOpenCodeHarnessRuntime: CreativeHarnessRuntimeFactory = async ({ resolveExecutablePath, ...options }) =>
  new OpenCodeRuntimeAdapter({ ...options, executablePath: await resolveExecutablePath() })

export class OpenCodeRuntimeAdapter implements CreativeHarnessRuntimeAdapter {
  private child: ChildProcess | undefined
  private sdk: OpencodeClient | undefined
  private gateway: AgentModelGateway | undefined
  private serverUrl: string | undefined
  private connection: OpenCodeRuntimeConnection | undefined
  private starting: Promise<void> | undefined
  private disposal: Promise<void> | undefined
  private closing = false
  private readonly password = randomBytes(32).toString('hex')
  private stderr = ''
  private readonly sessions = new Set<string>()
  private readonly submittedInputs = new Set<string>()
  private readonly modelAdmissions = new Set<string>()
  constructor(private readonly options: OpenCodeRuntimeOptions) {}
  get diagnostics(): { version: string; stderr: string; running: boolean } {
    return { version: OPENCODE_VERSION, stderr: this.stderr.replaceAll(this.password, '[redacted]'), running: !!this.child && this.child.exitCode === null }
  }
  async start(): Promise<void> {
    if (this.closing) throw new Error('runtime_closed')
    this.connection?.assertHealthy()
    if (this.starting) return this.starting
    const starting = this.startInternal(); this.starting = starting
    try { await starting } catch (error) { await this.disposeRuntime().catch(() => undefined); throw error }
    finally { if (this.starting === starting) this.starting = undefined }
  }
  private async startInternal(): Promise<void> {
    if (this.sdk) return
    this.disposal = undefined
    if (!this.options.binding.toolCallingVerified) throw new Error('agent_model_tool_calling_not_verified: 请在设置 → 创作助手重新测试模型工具能力；已有旧测试记录保留，但不能用于本版授权。 / Retest model tools in Settings → Creative Assistant. Historical evidence is preserved and cannot authorize this version.')
    if (createHash('sha256').update(await readFile(this.options.executablePath)).digest('hex') !== OPENCODE_WINDOWS_EXE_SHA256) throw new Error('opencode_executable_hash_mismatch')
    const profile = path.resolve(this.options.profileDirectory)
    const work = openCodeWorkingDirectory(profile, this.options.workDirectory), temporary = openCodeTemporaryDirectory(profile, work); const config = path.join(profile, 'config', 'opencode')
    await Promise.all([work, config, path.join(profile, 'home'), temporary].map(dir => mkdir(dir, { recursive: true })))
    const ledgerFile = path.join(profile, 'model-admissions.jsonl')
    try { for (const line of (await readFile(ledgerFile, 'utf8')).split('\n').filter(Boolean)) this.modelAdmissions.add((JSON.parse(line) as { fingerprint: string }).fingerprint) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    this.gateway = new AgentModelGateway({ binding: this.options.binding, transport: this.options.transport, tools: this.options.tools, ...(this.options.progress?{progress:this.options.progress}:{}), onInputFrozen: async sessionId => {
      // Internal input termination aborts only the original runtime prompt.
      // Main owns session pause/queue withdrawal; this never invokes that path.
      const stopController = new AbortController(), timer = setTimeout(() => stopController.abort(new Error('runtime_input_stop_timeout')), 5000)
      try { await this.request((client, signal) => client.session.abort({ sessionID: sessionId }, { signal }), stopController.signal) }
      finally { clearTimeout(timer) }
    }, ...(this.options.moduleForTool?{moduleForTool:this.options.moduleForTool}:{}), ...(this.options.maxConcurrency ? { maxConcurrency: this.options.maxConcurrency } : {}), ...(this.options.authorizeSession ? { authorizeSession: this.options.authorizeSession } : {}), admitRequest: async fingerprint => {
      if (this.modelAdmissions.has(fingerprint)) return false
      this.modelAdmissions.add(fingerprint)
      try { await appendFile(ledgerFile, `${JSON.stringify({ fingerprint, admittedAt: new Date().toISOString() })}\n`, { flush: true }); return true } catch (error) { this.modelAdmissions.delete(fingerprint); throw error }
    } })
    await this.gateway.start()
    const gatewayConnection = this.gateway.connection
    await this.prepareEnvironment(config, gatewayConnection)
    const toolPermission = Object.fromEntries(this.options.tools.definitions.map(tool => [tool.name, 'allow']))
    const permission = { '*': 'deny', ...toolPermission }
    const runtimeConfig = {
      $schema: 'https://opencode.ai/config.json', autoupdate: false, share: 'disabled', snapshot: false,
      default_agent: 'hoodmagic', model: 'hoodmagic/creative-agent', small_model: 'hoodmagic/creative-agent',
      enabled_providers: ['hoodmagic'], plugin: [], mcp: {}, lsp: false, formatter: false,
      permission, tools: { ...Object.fromEntries(BUILTIN_TOOLS.map(name => [name, false])), ...Object.fromEntries(this.options.tools.definitions.map(tool => [tool.name, true])) },
      agent: {
        build: { disable: true }, plan: { disable: true }, general: { disable: true }, explore: { disable: true },
        hoodmagic: { mode: 'primary', description: 'HoodMagic project creative agent', prompt: 'Use only the granted HoodMagic tools. Deliver editable project objects and identify their real receipts. Read current revisions before mutations. Never claim a missing delivery is complete.', permission },
      },
      provider: { hoodmagic: {
        name: 'HoodMagic Main gateway', npm: this.options.binding.protocol === 'responses' ? '@ai-sdk/openai' : '@ai-sdk/openai-compatible',
        options: { baseURL: `${gatewayConnection.origin}/v1`, apiKey: gatewayConnection.token },
        models: { 'creative-agent': openCodeAgentModelConfiguration(this.options.binding) },
      } },
    }
    await writeFile(path.join(config, 'opencode.json'), JSON.stringify(runtimeConfig, null, 2))
    const env: NodeJS.ProcessEnv = {}
    for (const key of ['SystemRoot', 'WINDIR', 'COMSPEC', 'PATH', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS']) if (process.env[key]) env[key] = process.env[key]
    Object.assign(env, {
      HOME: path.join(profile, 'home'), USERPROFILE: path.join(profile, 'home'), OPENCODE_TEST_HOME: path.join(profile, 'home'),
      APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'localappdata'),
      XDG_CONFIG_HOME: path.join(profile, 'config'), XDG_DATA_HOME: path.join(profile, 'data'), XDG_CACHE_HOME: path.join(profile, 'cache'), XDG_STATE_HOME: path.join(profile, 'state'),
      TEMP: temporary, TMP: temporary, OPENCODE_CONFIG_DIR: config,
      OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1',
      OPENCODE_PURE: '1', OPENCODE_DISABLE_DEFAULT_PLUGINS: '1', OPENCODE_DISABLE_EXTERNAL_SKILLS: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1',
      OPENCODE_DISABLE_LSP_DOWNLOAD: '1', OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER: '1', OPENCODE_DISABLE_EMBEDDED_WEB_UI: '1',
      OPENCODE_SERVER_USERNAME: 'hoodmagic', OPENCODE_SERVER_PASSWORD: this.password, NO_PROXY: '127.0.0.1,localhost',
    })
    if (this.closing) throw new Error('runtime_closed')
    const child = spawn(this.options.executablePath, ['serve', '--hostname', '127.0.0.1', '--port', '0', '--pure', '--log-level', 'WARN'], { cwd: work, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    this.child = child
    const connection = new OpenCodeRuntimeConnection(child, () => { void this.disposeRuntime().catch(() => undefined) })
    this.connection = connection
    child.stderr?.on('data', chunk => { this.stderr = (this.stderr + String(chunk)).slice(-12_000) })
    let output = ''
    child.stdout?.on('data', chunk => { output += String(chunk); const match = output.match(/http:\/\/127\.0\.0\.1:\d+/); if (match) this.serverUrl = match[0] })
    for (let i = 0; i < 300 && !this.serverUrl; i++) {
      await connection.run(() => delay(100))
    }
    connection.assertHealthy()
    if (!this.serverUrl) throw new Error('opencode_start_timeout')
    this.sdk = createOpencodeClient({ baseUrl: this.serverUrl, directory: work, headers: { authorization: `Basic ${Buffer.from(`hoodmagic:${this.password}`).toString('base64')}` }, throwOnError: true })
    const health = await this.health()
    if (!health.healthy || health.version !== OPENCODE_VERSION) throw new Error('opencode_version_mismatch')
    connection.ready()
  }
  private async prepareEnvironment(config: string, gateway: { origin: string; token: string }): Promise<void> {
    const names = new Set(this.options.tools.definitions.map(tool => {
      if (!/^[a-z][a-z0-9_]{0,79}$/.test(tool.name)) throw new Error(`runtime_tool_name_invalid:${tool.name}`)
      return `${tool.name}.js`
    }))
    const toolsDirectory = path.join(config, 'tools')
    await mkdir(toolsDirectory, { recursive: true })
    const profileRoot = await realpath(path.resolve(this.options.profileDirectory)), actualTools = await realpath(toolsDirectory)
    const expectedTools = path.join(profileRoot, 'config', 'opencode', 'tools')
    const normalized = (value: string) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)
    if (normalized(actualTools) !== normalized(expectedTools)) throw new Error('runtime_managed_tools_path_invalid')
    for (const entry of await readdir(toolsDirectory, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[a-z][a-z0-9_]{0,79}\.js$/.test(entry.name)) throw new Error('runtime_unmanaged_tool_entry_rejected')
      // Only this verified, Main-owned tools directory is cleaned. The global
      // OpenCode environment and all other profile contents remain untouched.
      if (!names.has(entry.name)) await unlink(path.join(actualTools, entry.name))
    }
    // Pre-seed the exact official helper package. OpenCode's verified npm check uses
    // this root lock to avoid undeclared background installation on first tool load.
    const candidates = createRequire(import.meta.url).resolve.paths('@opencode-ai/plugin') ?? []
    const pluginRoot = await resolvePinnedOpenCodePluginRoot(candidates)
    await cp(pluginRoot, path.join(config, 'node_modules', '@opencode-ai', 'plugin'), { recursive: true, dereference: true })
    const manifest = { private: true, type: 'module', dependencies: { '@opencode-ai/plugin': OPENCODE_VERSION } }
    await writeFile(path.join(config, 'package.json'), JSON.stringify(manifest))
    await writeFile(path.join(config, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: manifest.dependencies } } }))
    for (const tool of this.options.tools.definitions) {
      // The 1.19.5 legacy JSON-schema bridge marks every top-level argument required.
      // A single input object preserves the original nested schema and optional fields.
      const parameters = wrapNativeRuntimeToolSchema(tool.parameters)
      const source = `export default {description:${JSON.stringify(tool.description)},args:${JSON.stringify(parameters)},async execute(args,context){
        if(typeof context.callID!=="string"||!context.callID)throw new Error("runtime_call_identity_unavailable");
        const result=await fetch(${JSON.stringify(`${gateway.origin}/tools/execute`)},{method:"POST",headers:{"content-type":"application/json",authorization:${JSON.stringify(`Bearer ${gateway.token}`)}},body:JSON.stringify({sessionId:context.sessionID,messageId:context.messageID,callId:context.callID,toolName:${JSON.stringify(tool.name)},args:args.input}),signal:context.abort});
        const body=await result.json();if(!result.ok)throw new Error(JSON.stringify(body));
        if(${JSON.stringify(tool.name==='native_observe')}&&body.result&&Array.isArray(body.result.media)){
          const attachments=[],limitations=[...(body.result.observation?.limitations??[])];
          for(const media of body.result.media){if(media.type==='image'&&${JSON.stringify(this.options.binding.supportsImages===true)}&&['image/png','image/jpeg','image/webp'].includes(media.mimeType)&&typeof media.data==='string'&&media.data.length<=12*1024*1024&&/^[A-Za-z0-9+/]+={0,2}$/.test(media.data))attachments.push({type:'file',mime:media.mimeType,url:'data:'+media.mimeType+';base64,'+media.data,filename:media.method+'-'+media.contentHash});else limitations.push(media.type==='audio'?'Audio content is not adapted for this runtime model; it has not heard the audio.':'This model does not receive visual content.');}
          const output={...body,result:{...body.result,observation:{...body.result.observation,limitations},media:body.result.media.map(({data,...metadata})=>({...metadata,deliveredToModel:metadata.type==='image'&&${JSON.stringify(this.options.binding.supportsImages===true)}}))}};
          return {output:JSON.stringify(output),attachments};
        }
        return JSON.stringify(body);
      }};`
      await writeFile(path.join(config, 'tools', `${tool.name}.js`), source)
    }
  }
  private client(): OpencodeClient { this.connection?.assertHealthy(); if (!this.sdk) throw new Error('runtime_not_started'); return this.sdk }
  selectNativeModules(sessionId:string,modules:readonly string[],toolNames?:readonly string[],operationId?:string):readonly string[]{if(!this.gateway)throw new Error('runtime_not_started');return this.gateway.selectToolModules(sessionId,modules,toolNames,operationId)}
  nativeToolSelection(sessionId:string){return this.gateway?.nativeToolSelection(sessionId)}
  private request<T>(action: (client: OpencodeClient, signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!this.connection) return Promise.reject(new Error('runtime_not_started'))
    return this.connection.run(abort => action(this.client(), abort), signal)
  }
  async health(): Promise<{ healthy: boolean; version: string }> {
    const result = await this.request((client, signal) => client.global.health({ signal })); return result.data ?? { healthy: false, version: 'unknown' }
  }
  async createSession(input: { title: string; parentId?: string }): Promise<string> {
    await this.start()
    // Instance/config bootstrap can stall with a live, healthy child. No input
    // has been submitted here; bound only this setup request, never generation.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('opencode_session_start_timeout')), 30_000)
    try {
      const result = await this.request((client, signal) => client.session.create({ title: input.title, agent: 'hoodmagic', ...(input.parentId ? { parentID: input.parentId } : {}) }, { signal }), controller.signal)
      if (!result.data) throw new Error('runtime_session_create_failed')
      this.sessions.add(result.data.id); this.gateway?.registerSession(result.data.id); return result.data.id
    } finally { clearTimeout(timer) }
  }
  async listSessions(): Promise<readonly { id: string; parentId?: string; title: string }[]> {
    const result = await this.request((client, signal) => client.session.list(undefined, { signal }))
    return (result.data ?? []).map(session => { this.sessions.add(session.id); this.gateway?.registerSession(session.id); return { id: session.id, title: session.title, ...(session.parentID ? { parentId: session.parentID } : {}) } })
  }
  async messages(sessionId: string, signal?: AbortSignal): Promise<readonly RuntimeMessage[]> {
    const result = await this.request((client, abort) => client.session.messages({ sessionID: sessionId, limit: 200 }, { signal: abort, throwOnError: true }), signal)
    return (result.data ?? []).map(message => ({ id: message.info.id, role: message.info.role, parts: message.parts, agent: message.info.agent, ...(message.info.role === 'assistant' ? { completed: !!message.info.time.completed, summary: message.info.summary === true, mode: message.info.mode, parentId: message.info.parentID } : {}), ...('error' in message.info && message.info.error ? { error: message.info.error } : {}) }))
  }
  async send(sessionId: string, text: string, inputId?: string, files: readonly import('./contracts').RuntimeFilePart[] = []): Promise<readonly RuntimeMessage[]> {
    if (files.length > 12 || files.some(file => !this.options.binding.supportsImages || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u.test(file.url)) || files.reduce((size, file) => size + file.url.length, 0) > 24 * 1024 * 1024) throw new Error('runtime_media_input_rejected_before_submit')
    if (!this.sessions.has(sessionId)) throw new Error('runtime_session_not_authorized')
    const inputKey = `${sessionId}:${inputId}`
    if (inputId && this.submittedInputs.has(inputKey)) return this.messages(sessionId)
    if (inputId) { const existing = await this.messages(sessionId); if (existing.some(message => message.id === inputId)) return existing }
    // Claim before HTTP submission. An ambiguous response must reconcile the existing message.
    if (inputId) this.submittedInputs.add(inputKey)
    await this.gateway?.prepareInput(sessionId, inputId)
    let promptError: unknown
    try { await this.request((client, signal) => client.session.prompt({ sessionID: sessionId, agent: 'hoodmagic', model: { providerID: 'hoodmagic', modelID: 'creative-agent' }, ...(inputId ? { messageID: inputId } : {}), parts: [{ type: 'text', text }, ...files.map(file => ({ ...file }))] }, { signal })) }
    catch (error) { promptError = error }
    const termination = inputId ? await this.gateway?.inputSettlement(sessionId, inputId) : undefined
    if (termination) {
      if ('unknown' in termination) throw new Error('runtime_no_progress_stop_unconfirmed')
      await appendFile(path.join(this.options.profileDirectory, 'input-no-progress-stops.jsonl'), `${JSON.stringify({ ...termination, recordedAt: new Date().toISOString() })}\n`, { flush: true })
      throw new RuntimeInputNoProgressError(termination.proof, termination.commit)
    }
    if (promptError) throw promptError
    const messages = await this.messages(sessionId)
    const observation = inputId ? this.gateway?.inputObservation(sessionId, inputId) : undefined
    const inputIndex = inputId ? messages.findIndex(message => message.id === inputId) : -1
    const latestAssistant = inputIndex >= 0 ? messages.slice(inputIndex + 1).filter(message => message.role === 'assistant').at(-1) : undefined
    if (latestAssistant?.completed && latestAssistant.error && observation?.localRejections.length && !observation.modelAdmissions && !observation.toolInvocations) {
      // Persist the exact Main-owned proof before exposing a known rejection.
      // Runtime/vendor error text alone can never clear an unknown outcome.
      await appendFile(path.join(this.options.profileDirectory, 'input-local-rejections.jsonl'), `${JSON.stringify({ ...observation, state: 'rejected_before_submit', recordedAt: new Date().toISOString() })}\n`, { flush: true })
      throw new AgentInputRejectedBeforeSubmitError(observation)
    }
    return messages
  }
  async stop(sessionId: string): Promise<void> {
    // Retire this input's recovery token before aborting the official runtime.
    // A late Main tool result must not repopulate context after a user stop.
    this.gateway?.endInput(sessionId)
    await this.request((client, signal) => client.session.abort({ sessionID: sessionId }, { signal }))
  }
  async answerPermission(requestId: string, response: 'once' | 'always' | 'reject'): Promise<void> { await this.request((client, signal) => client.permission.reply({ requestID: requestId, reply: response }, { signal })) }
  async answerQuestion(requestId: string, answers: readonly (readonly string[])[]): Promise<void> { await this.request((client, signal) => client.question.reply({ requestID: requestId, answers: answers.map(answer => [...answer]) }, { signal })) }
  async *events(signal: AbortSignal): AsyncIterable<RuntimeEvent> {
    // Main owns bounded read-only reconnect and message calibration; the SDK
    // must not hide an unbounded reconnect loop inside a single subscription.
    const connection = this.connection
    if (!connection) throw new Error('runtime_not_started')
    let iterator: AsyncIterator<OpenCodeEvent> | undefined
    try {
      const stream = await connection.run(abort => this.client().event.subscribe(undefined, { signal: abort, sseMaxRetryAttempts: 1 }), signal)
      iterator = stream.stream[Symbol.asyncIterator]()
      while (!signal.aborted) {
        const next = await connection.run(() => iterator!.next(), signal)
        if (next.done) return
        const event = next.value, properties = event.properties as Record<string, unknown>
        const sessionId = typeof properties.sessionID === 'string' ? properties.sessionID : undefined
        yield { type: event.type, ...(sessionId ? { sessionId } : {}), payload: event, reconciliationRequired: !isKnownOpenCodeRuntimeEvent(event.type) }
      }
    } catch (error) { if (!signal.aborted) throw error }
    finally { void iterator?.return?.().catch(() => undefined) }
  }
  private disposeRuntime(): Promise<void> {
    if (this.disposal) return this.disposal
    this.connection?.close()
    this.sdk = undefined; this.serverUrl = undefined
    const child = this.child; this.child = undefined
    const gateway = this.gateway; this.gateway = undefined
    return this.disposal = (async () => {
      try {
        if (child && child.exitCode === null && child.pid) {
          if (process.platform === 'win32') await new Promise<void>(resolve => { const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); killer.once('exit', () => resolve()); killer.once('error', () => { child.kill(); resolve() }) })
          else child.kill('SIGTERM')
        }
      } finally { await gateway?.close() }
    })()
  }
  async close(): Promise<void> {
    this.closing = true
    this.connection?.close()
    try { await this.starting?.catch(() => undefined); await this.disposeRuntime() }
    finally { this.connection = undefined; this.closing = false }
  }
}
