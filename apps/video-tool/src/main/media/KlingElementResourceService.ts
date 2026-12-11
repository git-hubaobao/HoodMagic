import { recordProviderResourceUsage } from '../usage/ProviderResourceUsage'
import type { CanonicalUsageRecord } from '../../shared/usage/canonicalUsageTypes'
import { assertVoiceResourceScope, voiceBindingScope } from '../features/generation/audio/VoiceResourceCatalog'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { KlingElementProvider, klingElementId, klingOfficialEndpoint, type KlingElementCreateInput } from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { KlingElementCreateRequest, KlingElementResourceDto, KlingElementResourceList } from '../../shared/ipc/klingElements'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Service'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'

type Binding = MainOnlyResolvedProviderRuntimeBinding
type State = KlingElementResourceDto['state']
type Usage = { connectionId: string; modelConfigId: string; acceptedAt: string; sequence: number; pending?: boolean; status?: CanonicalUsageRecord['status']; observedAt?: string }
type Row = { usage?: Usage; deletionUsage?: Usage; receiptId: string; scope: string; name: string; description: string; referenceType: 'image_refer' | 'video_refer'; kind: 'custom' | 'official'; state: State; seenAt: number; elementId?: string; taskId?: string; requestId?: string }
const states: readonly State[] = ['preparing','submitted','processing','ready','failed','submission_unknown','deletion_pending','deletion_unknown','deleted']
const usageStatus = (state: State): CanonicalUsageRecord['status'] => state === 'ready' || state === 'deleted' ? 'succeeded' : state === 'failed' ? 'failed' : ['submitted','processing','deletion_pending'].includes(state) ? 'queued' : 'submission_unknown'
const safe = (value: unknown, max = 256): value is string => typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value)
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const taskId = (value: unknown): string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/u.test(value) ? value : (() => { throw new Error('Kling element task identity is invalid.') })()
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(value)
const endpoint = (binding: Binding): string => {
  const value = binding.transport?.endpoint ?? binding.endpointConfig.baseUrl
  if (binding.providerDefinitionId !== 'kling' || !['kling.images','kling.image-expand','kling.subject-completion','kling.video','kling.motion-control','kling.lip-sync','kling.avatar'].includes(binding.adapterId) ||
      binding.contractVersion !== 1 || typeof value !== 'string' || typeof binding.credentials.apiKey !== 'string' || !binding.credentials.apiKey.trim()) throw new Error('A configured official Kling connection is required.')
  return klingOfficialEndpoint(value, '/').origin
}
export const klingElementBindingScope = (binding: Binding): string =>
  createHash('sha256').update(JSON.stringify(['kling.elements.v1', endpoint(binding), binding.providerConnectionId, binding.credentials.apiKey])).digest('hex')

/** Local receipts hold remote IDs privately; UI and frozen recipes only receive opaque UUIDs. */
export class KlingElementResourceService {
  private rows: Row[] = []
  private scopeTokens = new Map<string, string>()
  private publicScope(scope: string): string {
    let token = this.scopeTokens.get(scope)
    if (!token) { token = randomBytes(32).toString('hex'); this.scopeTokens.set(scope, token) }
    return token
  }
  private loaded: Promise<void> | undefined
  private queue: Promise<unknown> = Promise.resolve()
  private readonly provider: KlingElementProvider
  private readonly file: string
  constructor(private readonly options: Readonly<{
    dataDirectory: string; httpClient: ProviderHttpClient
    resolveRuntimeBinding(modelConfigId: string): Promise<Binding>
    now?: () => number
    recordUsage?: typeof recordProviderResourceUsage
  }>) {
    this.provider = new KlingElementProvider(options.httpClient)
    this.file = join(options.dataDirectory, 'kling-element-resources.json')
  }
  private now(): number { return this.options.now?.() ?? Date.now() }
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation); this.queue = next.catch(() => undefined); return next
  }
  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try { await stat(this.file) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw new Error('Kling element receipt storage is unavailable.') }
      let document: Record<string, unknown>
      try { document = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBoundedRegularFile(this.file, 8 * 1024 * 1024)))) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw new Error('Kling element receipt storage is unavailable.') }
      if (document.version !== 1 || !Array.isArray(document.rows) || document.rows.length > 10000) throw new Error('Kling element receipt storage is invalid.')
      this.rows = document.rows.map(item => {
        const row = object(item)
        if (!uuid(row.receiptId) || typeof row.scope !== 'string' || !/^[a-f0-9]{64}$/u.test(row.scope) || !safe(row.name, 100) ||
            typeof row.description !== 'string' || row.description.length > 1000 || !['image_refer','video_refer'].includes(String(row.referenceType)) ||
            !['official','custom'].includes(String(row.kind)) || !states.includes(row.state as State) || !Number.isSafeInteger(row.seenAt) || Number(row.seenAt) < 0 ||
            (row.requestId !== undefined && !uuid(row.requestId))) throw new Error('Kling element receipt storage is invalid.')
        const usage = (value: unknown): Usage | undefined => {
          if (value === undefined) return undefined
          const data=object(value)
          if (!safe(data.connectionId) || !safe(data.modelConfigId) || typeof data.acceptedAt !== 'string' || !Number.isFinite(Date.parse(data.acceptedAt)) || !Number.isSafeInteger(data.sequence) || Number(data.sequence)<0) throw new Error('Invalid resource usage identity.')
          if (data.pending !== undefined && typeof data.pending !== 'boolean') throw new Error('Invalid pending resource usage.')
          if (data.pending && (!['submission_unknown','queued','succeeded','failed'].includes(String(data.status)) || typeof data.observedAt !== 'string' || !Number.isFinite(Date.parse(data.observedAt)))) throw new Error('Invalid pending resource usage.')
          return { connectionId:data.connectionId, modelConfigId:data.modelConfigId, acceptedAt:data.acceptedAt, sequence:Number(data.sequence), ...(data.pending ? { pending:true, status:data.status as CanonicalUsageRecord['status'], observedAt:data.observedAt as string } : {}) }
        }
        return { ...(row.usage ? { usage:usage(row.usage)! } : {}), ...(row.deletionUsage ? { deletionUsage:usage(row.deletionUsage)! } : {}), receiptId: row.receiptId, scope: row.scope, name: row.name, description: row.description, referenceType: row.referenceType as Row['referenceType'],
          kind: row.kind as Row['kind'], state: row.state === 'preparing' ? 'submission_unknown' : row.state as State, seenAt: Number(row.seenAt),
          ...(row.elementId !== undefined ? { elementId: klingElementId(row.elementId) } : {}),
          ...(row.taskId !== undefined ? { taskId: taskId(row.taskId) } : {}),
          ...(row.requestId !== undefined ? { requestId: row.requestId as string } : {}) }
      })
      if (new Set(this.rows.map(row => row.receiptId)).size !== this.rows.length) throw new Error('Duplicate element receipt identity.')
    })()
    return this.loaded
  }
  private async persist(): Promise<void> {
    if (this.rows.length > 10000) throw new Error('The local element receipt limit was reached.')
    const contents = JSON.stringify({ version: 1, rows: this.rows })
    if (Buffer.byteLength(contents) > 8 * 1024 * 1024) throw new Error('The local element receipt limit was reached.')
    await mkdir(dirname(this.file), { recursive: true })
    const temporary = this.file + '.' + randomUUID() + '.tmp'
    await writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await rename(temporary, this.file)
  }
  private async observe(row: Row, operation: 'create' | 'delete', status: CanonicalUsageRecord['status']): Promise<void> {
    const usage=operation==='create'?row.usage:row.deletionUsage
    if (!usage) return
    usage.sequence++; usage.pending=true; usage.status=status; usage.observedAt=new Date(this.now()).toISOString(); await this.persist()
    await this.flushUsage(row,operation)
  }
  private async flushUsage(row: Row, operation: 'create' | 'delete'): Promise<void> {
    const usage=operation==='create'?row.usage:row.deletionUsage
    if (!usage?.pending || !usage.status || !usage.observedAt) return
    await (this.options.recordUsage ?? recordProviderResourceUsage)(this.options.dataDirectory, { id:row.receiptId, operation:operation==='create'?'kling_element_create':'kling_element_delete',
      connectionId:usage.connectionId, modelConfigId:usage.modelConfigId, acceptedAt:usage.acceptedAt,
      observedAt:usage.observedAt, sequence:usage.sequence, status:usage.status })
    delete usage.pending; delete usage.status; delete usage.observedAt; await this.persist()
  }
  private async observeResolved(scope: string): Promise<void> {
    for (const row of this.rows.filter(item=>item.scope===scope)) {
      if (row.state==='ready') await this.observe(row,'create','succeeded')
      else if (row.state==='failed') await this.observe(row,'create','failed')
      else if (row.state==='deleted') await this.observe(row,'delete','succeeded')
    }
  }
  private async binding(modelConfigId: string, expectedScope?: string): Promise<Binding> {
    if (!safe(modelConfigId)) throw new Error('Invalid model selection.')
    await this.load()
    const binding = await this.options.resolveRuntimeBinding(modelConfigId)
    const scope = klingElementBindingScope(binding)
    if (expectedScope !== undefined && expectedScope !== this.publicScope(scope)) throw new Error('The Kling account changed. Reopen element management.')
    return binding
  }
  private view(scope: string): KlingElementResourceList {
    return { scope: this.publicScope(scope), resources: this.rows.filter(row => row.scope === scope).map(row => ({
      receiptId: row.receiptId, name: row.name, description: row.description, referenceType: row.referenceType,
      kind: row.kind, state: row.state, canDelete: row.kind === 'custom' && row.state === 'ready',
      stale: row.state === 'ready' && this.now() - row.seenAt > 15 * 60 * 1000,
    })) }
  }
  list(modelConfigId: string): Promise<KlingElementResourceList> {
    return this.exclusive(async () => {
      const scope=klingElementBindingScope(await this.binding(modelConfigId))
      for (const row of this.rows.filter(item=>item.scope===scope)) { await this.flushUsage(row,'create'); await this.flushUsage(row,'delete') }
      return this.view(scope)
    })
  }
  private ingest(scope: string, task: Record<string, unknown>, kind: Row['kind']): void {
    const id = taskId(task.task_id)
    const status = task.task_status
    if (!['submitted','processing','succeed','failed'].includes(String(status))) throw new Error('Invalid element task status.')
    const external = object(task.task_info).external_task_id
    const pending = this.rows.find(row => row.scope === scope && (row.taskId === id || (uuid(external) && row.requestId === external)))
    if (status !== 'succeed') {
      if (pending) {
        pending.taskId = id
        if (!['deletion_pending','deletion_unknown','deleted'].includes(pending.state)) pending.state = status as State
      }
      return
    }
    const values = object(task.task_result).elements
    if (!Array.isArray(values) || values.length < 1 || values.length > 100) throw new Error('Element task has no complete resources.')
    // Validate the whole result before mutating any receipt.
    const validated = values.map(value => {
      const element = object(value), elementId = klingElementId(element.element_id)
      if (!safe(element.element_name, 100) || typeof element.element_description !== 'string' || element.element_description.length > 1000 ||
          !['image_refer','video_refer'].includes(String(element.reference_type)) || !['succeed','deleted'].includes(String(element.status)) ||
          !safe(element.owned_by, 256)) throw new Error('Invalid element resource.')
      return { element, elementId }
    })
    if (new Set(validated.map(value => value.elementId)).size !== validated.length) throw new Error('Duplicate element identity.')
    for (const { element, elementId } of validated) {
      const known = this.rows.find(row => row.scope === scope && row.elementId === elementId) ?? (values.length === 1 ? pending : undefined)
      const state: State = element.status === 'deleted' ? 'deleted' : known && ['deletion_pending','deletion_unknown','deleted'].includes(known.state) ? known.state : 'ready'
      const updated: Row = { ...(known ?? {}), receiptId: known?.receiptId ?? randomUUID(), scope, elementId, taskId: id,
        name: element.element_name as string, description: element.element_description as string, referenceType: element.reference_type as Row['referenceType'],
        kind: kind === 'official' || element.owned_by === 'kling' ? 'official' : 'custom', state, seenAt: this.now() }
      if (known) Object.assign(known, updated); else this.rows.push(updated)
    }
  }
  sync(modelConfigId: string, expectedScope: string, kind: 'custom' | 'official', page: number): Promise<KlingElementResourceList> {
    return this.exclusive(async () => {
      const binding = await this.binding(modelConfigId, expectedScope)
      const scope = klingElementBindingScope(binding)
      const body = await this.provider.list(endpoint(binding), String(binding.credentials.apiKey), kind, page, 100)
      await this.binding(modelConfigId, expectedScope)
      if (!Array.isArray(body.data) || body.data.length > 100) throw new Error('Invalid element list.')
      for (const task of body.data) this.ingest(scope, object(task), kind)
      await this.persist(); await this.observeResolved(scope); return this.view(scope)
    })
  }
  create(request: KlingElementCreateRequest, prepare: () => Promise<Pick<KlingElementCreateInput, 'images' | 'videoUrl'>>): Promise<KlingElementResourceList> {
    return this.exclusive(async () => {
      const binding = await this.binding(request.modelConfigId, request.expectedScope)
      const scope = klingElementBindingScope(binding)
      if (request.consentConfirmed !== true || !uuid(request.requestId) || !safe(request.name, 40) || [...request.name].length > 20 ||
          !safe(request.description, 200) || [...request.description].length > 100 || !['image_refer','video_refer'].includes(request.referenceType) ||
          !Array.isArray(request.tags) || request.tags.length > 8 || request.tags.some(tag => !/^o_10[1-8]$/u.test(tag))) throw new Error('Invalid element creation request.')
      const assertVoice = () => {
        if (!request.voice) return
        if (binding.adapterId !== 'kling.video' || request.referenceType !== 'image_refer' ||
            createHash('sha256').update(voiceBindingScope(binding)).digest('hex') !== request.voice.expectedScope) throw new Error('Select a synchronized voice from this same Kling video account.')
        assertVoiceResourceScope(binding, request.voice.voiceId)
      }
      assertVoice()
      if (this.rows.some(row => row.scope === scope && row.requestId === request.requestId)) return this.view(scope)
      const row: Row = { receiptId: randomUUID(), scope, requestId: request.requestId, name: request.name, description: request.description, referenceType: request.referenceType, kind: 'custom', state: 'preparing', seenAt: 0 }
      this.rows.push(row); await this.persist()
      let source: Awaited<ReturnType<typeof prepare>>
      try { source = await prepare(); await this.binding(request.modelConfigId, request.expectedScope) }
      catch { row.state = 'failed'; await this.persist(); throw new Error('Element source validation or upload failed; no Kling creation was submitted.') }
      assertVoice()
      row.usage={connectionId:binding.providerConnectionId,modelConfigId:request.modelConfigId,acceptedAt:new Date(this.now()).toISOString(),sequence:0}
      row.state = 'submission_unknown'; await this.persist(); await this.observe(row,'create','submission_unknown')
      try {
        const body = await this.provider.create(endpoint(binding), String(binding.credentials.apiKey), { name: request.name, description: request.description,
          referenceType: request.referenceType, tags: request.tags, externalTaskId: request.requestId, ...(source.images ? { images: source.images } : {}), ...(source.videoUrl ? { videoUrl: source.videoUrl } : {}), ...(request.voice ? { voiceId: request.voice.voiceId } : {}) })
        const data = object(body.data)
        row.taskId = taskId(data.task_id); row.state = 'submitted'
        // Persist the provider task ID before any subsequent GET or UI completion.
        await this.persist()
        await this.binding(request.modelConfigId, request.expectedScope)
        this.ingest(scope, data, 'custom'); await this.persist()
        await this.observe(row,'create',usageStatus(row.state))
        return this.view(scope)
      } catch {
        await this.persist()
        throw new Error('Element creation is pending or its acceptance is unknown. Refresh or synchronize; do not repeat creation.')
      }
    })
  }
  refresh(modelConfigId: string, expectedScope: string, receiptId: string): Promise<KlingElementResourceList> {
    return this.exclusive(async () => {
      const binding = await this.binding(modelConfigId, expectedScope)
      const scope = klingElementBindingScope(binding)
      const row = this.rows.find(item => item.receiptId === receiptId && item.scope === scope)
      if (!row?.taskId || row.kind !== 'custom') throw new Error('Synchronize the official element list or the unknown submission instead.')
      const body = await this.provider.query(endpoint(binding), String(binding.credentials.apiKey), row.taskId)
      if (object(body.data).task_id !== row.taskId) throw new Error('Element query returned another task.')
      await this.binding(modelConfigId, expectedScope)
      this.ingest(scope, object(body.data), 'custom'); await this.persist(); await this.observeResolved(scope); return this.view(scope)
    })
  }
  deleteRemote(modelConfigId: string, expectedScope: string, receiptId: string, confirmed: boolean): Promise<KlingElementResourceList> {
    return this.exclusive(async () => {
      const binding = await this.binding(modelConfigId, expectedScope)
      const scope = klingElementBindingScope(binding)
      const row = this.rows.find(item => item.receiptId === receiptId && item.scope === scope)
      if (confirmed !== true || !row?.elementId || row.kind !== 'custom' || row.state !== 'ready') throw new Error('Only an explicitly confirmed ready custom element can be deleted.')
      row.deletionUsage={connectionId:binding.providerConnectionId,modelConfigId,acceptedAt:new Date(this.now()).toISOString(),sequence:0}
      row.state = 'deletion_pending'; await this.persist(); await this.observe(row,'delete','submission_unknown')
      try {
        const result = object((await this.provider.delete(endpoint(binding), String(binding.credentials.apiKey), row.elementId)).data)
        await this.binding(modelConfigId, expectedScope)
        if (result.task_status === 'succeed') row.state = 'deleted'
        else if (!['submitted','processing'].includes(String(result.task_status))) row.state = 'deletion_unknown'
      } catch { row.state = 'deletion_unknown' }
      await this.persist(); await this.observe(row,'delete',usageStatus(row.state)); return this.view(scope)
    })
  }
  async resolveElementReceipts(modelConfigId: string, receiptIds: readonly string[], expected?: Readonly<{ providerConnectionId: string; apiKey: string; baseUrl: string }>): Promise<readonly Readonly<{ elementId: string; referenceType: Row['referenceType'] }>[]> {
    if (!Array.isArray(receiptIds) || receiptIds.length > 10 || new Set(receiptIds).size !== receiptIds.length || receiptIds.some(id => !uuid(id))) throw new Error('Invalid element receipt selection.')
    const binding = await this.binding(modelConfigId)
    const scope = klingElementBindingScope(binding)
    if (expected && (binding.providerConnectionId !== expected.providerConnectionId || binding.credentials.apiKey !== expected.apiKey || endpoint(binding) !== klingOfficialEndpoint(expected.baseUrl, '/').origin)) throw new Error('Element account changed since the generation was frozen.')
    const publicScope = this.publicScope(scope)
    for (const receiptId of receiptIds) {
      const row = this.rows.find(item => item.scope === scope && item.receiptId === receiptId)
      if (!row || row.state !== 'ready' || !row.elementId) throw new Error('The element is unavailable for this account.')
      if (row.kind === 'custom') await this.refresh(modelConfigId, publicScope, receiptId)
    }
    await this.binding(modelConfigId, publicScope)
    return Object.freeze(receiptIds.map(receiptId => {
      const row = this.rows.find(item => item.scope === scope && item.receiptId === receiptId)
      if (!row?.elementId || row.state !== 'ready' || this.now() - row.seenAt > 15 * 60 * 1000) throw new Error('Refresh the element resources before generation.')
      return Object.freeze({ elementId: row.elementId, referenceType: row.referenceType })
    }))
  }
}
