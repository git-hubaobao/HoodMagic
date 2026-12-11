import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { retryAtomicJsonRename } from '../persistence/atomicJson'
import { dirname, join } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { AnimateAnyoneTemplateCreateRequest, AnimateAnyoneTemplateDto, AnimateAnyoneTemplateList } from '../../shared/ipc/animateAnyoneResources'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Service'
import { recordProviderResourceUsage } from '../usage/ProviderResourceUsage'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { assertAnimateAnyoneTemplateFacts, type AnimateAnyoneTemplateSource } from './AnimateAnyoneTemplateSource'

type Binding = MainOnlyResolvedProviderRuntimeBinding
type State = AnimateAnyoneTemplateDto['state']
type UsageStatus = 'submission_unknown' | 'queued' | 'succeeded' | 'failed'
type Row = {
  receiptId: string; requestId: string; scope: string; name: string; state: State
  sourceContentIdentity: string; durationSeconds: number; createdAt: number
  taskId?: string; templateId?: string; hidden?: boolean
  usageAcceptedAt?: string; usageObservedAt?: string; usageSequence?: number; usageStatus?: UsageStatus; pendingUsage?: boolean; usageModelConfigId?: string
}
const states: readonly State[] = ['preparing', 'submitted', 'processing', 'ready', 'failed', 'submission_unknown', 'unavailable']
const object = (v: unknown): Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(v)
const text = (v: unknown, max = 256): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && v === v.trim() && !/[\u0000-\u001f\u007f]/u.test(v)
const remoteId = (v: unknown): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/u.test(v)) throw new Error('animate_template_response_invalid')
  return v
}
const duration = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 2 && v <= 60
const normalizedRoot = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('animate_template_connection_required')
  let url: URL
  try { url = new URL(value) } catch { throw new Error('animate_template_connection_required') }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash ||
      (url.hostname !== 'dashscope.aliyuncs.com' && !/^[a-z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com$/u.test(url.hostname)) ||
      !['/', '/api/v1', '/api/v1/', '/compatible-mode/v1', '/compatible-mode/v1/'].includes(url.pathname))
    throw new Error('animate_template_beijing_required')
  return url.origin + url.pathname.replace(/\/$/u, '')
}
const root = (binding: Binding): string => {
  if (binding.providerDefinitionId !== 'bailian' || binding.adapterId !== 'bailian.wan' ||
      binding.upstreamModel !== 'animate-anyone-gen2' || binding.contractVersion !== 1 ||
      !text(binding.credentials.apiKey, 4096) || !text(binding.providerConnectionId)) throw new Error('animate_template_connection_required')
  return normalizedRoot(binding.transport?.endpoint ?? binding.endpointConfig.baseUrl)
}
export const animateAnyoneTemplateScope = (binding: Binding): string =>
  createHash('sha256').update(JSON.stringify(['bailian.animate-anyone-template.v1', root(binding),
    normalizedRoot(binding.endpointConfig.baseUrl), binding.providerConnectionId, binding.credentials.apiKey,
    binding.credentialBindingId ?? ''])).digest('hex')

/** Durable private IDs and source provenance. No automatic submission, polling, remote listing or deletion. */
export class AnimateAnyoneTemplateResourceService {
  private rows: Row[] = []
  private loaded: Promise<void> | undefined
  private queue: Promise<unknown> = Promise.resolve()
  private scopes = new Map<string, string>()
  private readonly file: string
  constructor(private readonly options: Readonly<{
    dataDirectory: string; httpClient: ProviderHttpClient
    resolveRuntimeBinding(modelConfigId: string): Promise<Binding>
    now?: () => number
    recordUsage?: typeof recordProviderResourceUsage
  }>) { this.file = join(options.dataDirectory, 'animate-anyone-template-resources.json') }
  private now(): number { return this.options.now?.() ?? Date.now() }
  private token(scope: string): string {
    let token = this.scopes.get(scope)
    if (!token) { token = randomBytes(32).toString('hex'); this.scopes.set(scope, token) }
    return token
  }
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation); this.queue = next.catch(() => undefined); return next
  }
  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try { await stat(this.file) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        throw new Error('animate_template_storage_unavailable')
      }
      let doc: Record<string, unknown>
      try { doc = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBoundedRegularFile(this.file, 8 * 1024 * 1024)))) }
      catch { throw new Error('animate_template_storage_unavailable') }
      if (doc.version !== 1 || !Array.isArray(doc.rows) || doc.rows.length > 10000) throw new Error('animate_template_storage_invalid')
      this.rows = doc.rows.map(value => {
        const row = object(value)
        if (!uuid(row.receiptId) || !uuid(row.requestId) || typeof row.scope !== 'string' || !/^[a-f0-9]{64}$/u.test(row.scope) ||
            !text(row.name, 100) || !states.includes(row.state as State) || !duration(row.durationSeconds) ||
            typeof row.sourceContentIdentity !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(row.sourceContentIdentity) ||
            !Number.isSafeInteger(row.createdAt) || Number(row.createdAt) < 0 ||
            (row.hidden !== undefined && typeof row.hidden !== 'boolean')) throw new Error('animate_template_storage_invalid')
        if (row.usageAcceptedAt !== undefined && (typeof row.usageAcceptedAt !== 'string' || !Number.isFinite(Date.parse(row.usageAcceptedAt)) ||
            !text(row.usageModelConfigId) || (row.usageSequence !== undefined && (!Number.isSafeInteger(row.usageSequence) || Number(row.usageSequence) < 0)) ||
            (row.usageStatus !== undefined && !['submission_unknown','queued','succeeded','failed'].includes(String(row.usageStatus))) ||
            (row.pendingUsage !== undefined && typeof row.pendingUsage !== 'boolean') ||
            (row.usageStatus !== undefined && (!Number.isSafeInteger(row.usageSequence) || typeof row.usageObservedAt !== 'string' || !Number.isFinite(Date.parse(row.usageObservedAt)))))) throw new Error('animate_template_storage_invalid')
        const taskId = row.taskId === undefined ? undefined : remoteId(row.taskId)
        const templateId = row.templateId === undefined ? undefined : remoteId(row.templateId)
        if ((['submitted','processing','unavailable','ready'].includes(String(row.state)) && !taskId) ||
            (row.state === 'ready' && !templateId)) throw new Error('animate_template_storage_invalid')
        return { receiptId: row.receiptId, requestId: row.requestId, scope: row.scope, name: row.name,
          state: row.state === 'preparing' ? 'submission_unknown' : row.state as State,
          durationSeconds: row.durationSeconds, sourceContentIdentity: row.sourceContentIdentity, createdAt: Number(row.createdAt),
          ...(row.usageAcceptedAt !== undefined ? { usageAcceptedAt: row.usageAcceptedAt as string, usageModelConfigId: row.usageModelConfigId as string,
            ...(typeof row.usageObservedAt === 'string' ? { usageObservedAt: row.usageObservedAt } : {}),
            ...(row.usageSequence !== undefined ? { usageSequence: Number(row.usageSequence) } : {}),
            ...(row.usageStatus !== undefined ? { usageStatus: row.usageStatus as UsageStatus } : {}),
            ...(row.pendingUsage !== undefined ? { pendingUsage: row.pendingUsage as boolean } : {}) } : {}),
          ...(taskId ? { taskId } : {}), ...(templateId ? { templateId } : {}), ...(row.hidden === true ? { hidden: true } : {}) }
      })
      if (new Set(this.rows.map(row => row.receiptId)).size !== this.rows.length ||
          new Set(this.rows.map(row => row.scope + ':' + row.requestId)).size !== this.rows.length) throw new Error('animate_template_storage_invalid')
    })()
    return this.loaded
  }
  private async persist(): Promise<void> {
    const contents = JSON.stringify({ version: 1, rows: this.rows })
    if (this.rows.length > 10000 || Buffer.byteLength(contents) > 8 * 1024 * 1024) throw new Error('animate_template_storage_full')
    await mkdir(dirname(this.file), { recursive: true })
    const temporary = this.file + '.' + randomUUID() + '.tmp'
    await writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await retryAtomicJsonRename(temporary, this.file)
  }
  private async recordUsage(row: Row, binding: Binding): Promise<void> {
    if (!row.usageAcceptedAt || !row.usageModelConfigId) return
    const status: UsageStatus = row.state === 'ready' ? 'succeeded' : row.state === 'failed' ? 'failed' :
      row.state === 'submission_unknown' ? 'submission_unknown' : 'queued'
    if (row.usageStatus === status && !row.pendingUsage) return
    if (row.usageStatus !== status) { row.usageSequence = (row.usageSequence ?? -1) + 1; row.usageStatus = status; row.usageObservedAt = new Date(this.now()).toISOString() }
    row.pendingUsage = true; await this.persist()
    await (this.options.recordUsage ?? recordProviderResourceUsage)(this.options.dataDirectory, {
      id: row.receiptId, operation: 'animate_anyone_template_create', connectionId: binding.providerConnectionId,
      modelConfigId: row.usageModelConfigId, acceptedAt: row.usageAcceptedAt, observedAt: row.usageObservedAt!,
      sequence: row.usageSequence!, status,
    })
    row.pendingUsage = false; await this.persist()
  }
  private async binding(modelConfigId: string, expectedScope?: string): Promise<Binding> {
    if (!text(modelConfigId)) throw new Error('animate_template_request_invalid')
    await this.load()
    const binding = await this.options.resolveRuntimeBinding(modelConfigId)
    const scope = animateAnyoneTemplateScope(binding)
    if (expectedScope !== undefined && expectedScope !== this.token(scope)) throw new Error('animate_template_account_changed')
    return binding
  }
  private view(scope: string): AnimateAnyoneTemplateList {
    return { scope: this.token(scope), resources: this.rows.filter(row => row.scope === scope && !row.hidden).map(row => ({
      receiptId: row.receiptId, name: row.name, state: row.state, durationSeconds: row.durationSeconds,
      canRefresh: !!row.taskId && row.state !== 'ready' && row.state !== 'failed',
      canForget: ['ready','failed','unavailable'].includes(row.state),
    })) }
  }
  list(modelConfigId: string): Promise<AnimateAnyoneTemplateList> {
    return this.exclusive(async () => {
      const binding = await this.binding(modelConfigId), scope = animateAnyoneTemplateScope(binding)
      // Repair a missing local usage publication after a crash without ever repeating a provider request.
      for (const row of this.rows.filter(item => item.scope === scope)) await this.recordUsage(row, binding)
      return this.view(scope)
    })
  }
  private async request(binding: Binding, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
    const response = await this.options.httpClient.request({
      method, url: new URL(path, new URL(root(binding)).origin),
      headers: { Authorization: 'Bearer ' + binding.credentials.apiKey, ...(method === 'POST' ? { 'Content-Type': 'application/json', 'X-DashScope-Async': 'enable' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      timeoutMs: 60000, correlationId: randomUUID(), expectedContent: 'json', maxResponseBytes: 1024 * 1024,
    })
    // No POST retry or invented upstream idempotency guarantee.
    if (response.status < 200 || response.status >= 300) throw new Error('animate_template_provider_failed')
    const result = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body)))
    if (result.code) throw new Error('animate_template_provider_failed')
    return result
  }
  private ingest(row: Row, result: Record<string, unknown>): void {
    const output = object(result.output), id = remoteId(output.task_id)
    if (row.taskId && row.taskId !== id) throw new Error('animate_template_task_mismatch')
    const status = output.task_status
    if (!['PENDING','RUNNING','SUCCEEDED','FAILED','UNKNOWN'].includes(String(status))) throw new Error('animate_template_response_invalid')
    const templateId = status === 'SUCCEEDED' ? remoteId(output.template_id) : undefined
    const seconds = object(result.usage).video_duration
    if (seconds !== undefined && !duration(seconds)) throw new Error('animate_template_response_invalid')
    row.taskId = id
    row.state = status === 'SUCCEEDED' ? 'ready' : status === 'FAILED' ? 'failed' : status === 'UNKNOWN' ? 'unavailable' : status === 'RUNNING' ? 'processing' : 'submitted'
    if (templateId) row.templateId = templateId
    if (typeof seconds === 'number') row.durationSeconds = seconds
  }
  create(request: AnimateAnyoneTemplateCreateRequest, source: AnimateAnyoneTemplateSource, upload: () => Promise<string>): Promise<AnimateAnyoneTemplateList> {
    return this.exclusive(async () => {
      const binding = await this.binding(request.modelConfigId, request.expectedScope), scope = animateAnyoneTemplateScope(binding)
      if (!uuid(request.requestId) || !text(request.name, 100) || request.consentConfirmed !== true) throw new Error('animate_template_request_invalid')
      assertAnimateAnyoneTemplateFacts(source.facts)
      if (source.facts.sizeBytes !== source.bytes.length || !/^[a-f0-9]{64}$/u.test(source.contentHash) || createHash('sha256').update(source.bytes).digest('hex') !== source.contentHash) throw new Error('animate_template_source_invalid')
      const identity = 'sha256:' + source.contentHash
      const known = this.rows.find(row => row.scope === scope && (row.requestId === request.requestId ||
        (row.sourceContentIdentity === identity && row.state !== 'failed')))
      if (known) {
        // Reopening/repeated clicks cannot manufacture another paid create, even with a new request ID.
        if (known.hidden) { delete known.hidden; await this.persist() }
        await this.recordUsage(known, binding)
        return this.view(scope)
      }
      const row: Row = { receiptId: randomUUID(), requestId: request.requestId, scope, name: request.name,
        state: 'preparing', sourceContentIdentity: identity, durationSeconds: source.facts.durationSeconds!, createdAt: this.now() }
      this.rows.push(row); await this.persist()
      let videoUrl: string
      try {
        videoUrl = await upload()
        const url = new URL(videoUrl)
        if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) throw new Error('Invalid source URL')
        await this.binding(request.modelConfigId, request.expectedScope)
      } catch { row.state = 'failed'; await this.persist(); throw new Error('animate_template_source_failed') }
      row.state = 'submission_unknown'; row.usageAcceptedAt = new Date(this.now()).toISOString(); row.usageModelConfigId = request.modelConfigId
      await this.persist(); await this.recordUsage(row, binding)
      try {
        const result = await this.request(binding, 'POST', '/api/v1/services/aigc/image2video/aa-template-generation/', {
          model: 'animate-anyone-template-gen2', input: { video_url: videoUrl },
        })
        // Keep a valid accepted ID even if the rest of the response is malformed.
        row.taskId = remoteId(object(result.output).task_id); row.state = 'submitted'; await this.persist(); await this.recordUsage(row, binding)
        this.ingest(row, result); await this.persist(); await this.recordUsage(row, binding)
      } catch { await this.persist(); throw new Error('animate_template_submission_pending') }
      await this.binding(request.modelConfigId, request.expectedScope)
      return this.view(scope)
    })
  }
  refresh(modelConfigId: string, expectedScope: string, receiptId: string): Promise<AnimateAnyoneTemplateList> {
    return this.exclusive(async () => {
      const binding = await this.binding(modelConfigId, expectedScope), scope = animateAnyoneTemplateScope(binding)
      const row = this.rows.find(item => item.receiptId === receiptId && item.scope === scope && !item.hidden)
      if (!uuid(receiptId) || !row?.taskId) throw new Error('animate_template_known_task_required')
      if (row.state === 'ready' || row.state === 'failed') return this.view(scope)
      const result = await this.request(binding, 'GET', '/api/v1/tasks/' + encodeURIComponent(row.taskId))
      await this.binding(modelConfigId, expectedScope)
      this.ingest(row, result); await this.persist(); await this.recordUsage(row, binding); return this.view(scope)
    })
  }
  forget(modelConfigId: string, expectedScope: string, receiptId: string, confirmed: boolean): Promise<AnimateAnyoneTemplateList> {
    return this.exclusive(async () => {
      const binding = await this.binding(modelConfigId, expectedScope), scope = animateAnyoneTemplateScope(binding)
      const row = this.rows.find(item => item.receiptId === receiptId && item.scope === scope)
      if (!uuid(receiptId) || !row || confirmed !== true || !['ready','failed','unavailable'].includes(row.state)) throw new Error('animate_template_forget_invalid')
      row.hidden = true; await this.persist(); return this.view(scope)
    })
  }
  async resolveTemplateReceipt(modelConfigId: string, receiptId: string, expected: Readonly<{ providerConnectionId: string; apiKey: string; baseUrl: string }>): Promise<Readonly<{ templateId: string; durationSeconds: number; sourceContentIdentity: string }>> {
    const binding = await this.binding(modelConfigId), scope = animateAnyoneTemplateScope(binding)
    if (!uuid(receiptId) || binding.providerConnectionId !== expected.providerConnectionId || binding.credentials.apiKey !== expected.apiKey || root(binding) !== normalizedRoot(expected.baseUrl)) throw new Error('animate_template_account_changed')
    const row = this.rows.find(item => item.receiptId === receiptId && item.scope === scope && !item.hidden)
    if (!row || row.state !== 'ready' || !row.templateId) throw new Error('animate_template_not_ready')
    return Object.freeze({ templateId: row.templateId, durationSeconds: row.durationSeconds, sourceContentIdentity: row.sourceContentIdentity })
  }
}
