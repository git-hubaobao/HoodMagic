import { createHash, randomUUID } from 'node:crypto'
import type { ArkPortraitRequest, ArkPortraitResponse, ArkPortraitSnapshot, ArkPortraitMediaKind, ArkPortraitRole } from '../../../shared/ipc/arkPortraits'
import type { SafeStorageLike } from '../../credentials/credentialStoreContracts'
import type { VideoInputMediaFacts } from '../../assets/VideoInputMediaFacts'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../mediaConfigurationV5Contracts'
import { ArkPortraitStore, type PortraitConnectionRow, type PortraitRegistrationRow } from './ArkPortraitStore'
import { ArkPortraitError, safeArkCode, type ArkManagementTransport } from './ArkPortraitTransport'

export type PortraitOriginal = { entryId: string; title: string; contentIdentity: string; mediaKind: ArkPortraitMediaKind; mediaFacts: VideoInputMediaFacts }
export type ArkPortraitResolvedReference = Readonly<{
  registrationId: string; assetId: string; contentIdentity: string; mediaKind: ArkPortraitMediaKind; role: ArkPortraitRole
  scope: { connectionId: string; managementScope: string; projectName: string; region: 'cn-beijing' }
  mediaFacts: VideoInputMediaFacts; verifiedAt: string
}>
/** Proof is supplied by a trusted Main integration, never by Renderer or a saved checkbox. */
export type ArkInferenceOwnershipProof = Readonly<{ managementScope: string; inferenceConnectionId: string; projectName: string; credentialFingerprint: string; managementAccountId?: string; source: 'official_account_response' | 'verified_generation_receipt'; verifiedAt: string }>
export type ArkWritableGroupProof = Readonly<{ connectionId: string; managementScope: string; projectName: string; groupId: string; source: 'official_permission_response' | 'verified_own_group_receipt'; verifiedAt: string }>
export type ArkPortraitServiceOptions = {
  dataDirectory: string; cipher: SafeStorageLike; transport: ArkManagementTransport
  resolveRuntimeBinding(id: string): Promise<MainOnlyResolvedProviderRuntimeBinding>
  listModels(): Promise<ArkPortraitSnapshot['models']>
  inspectOriginal(entryId: string, purpose: 'upload' | 'reference'): Promise<PortraitOriginal>
  publishOriginal(original: PortraitOriginal, storageConnectionId: string, operationId: string): Promise<{ url: string; validUntil?: string }>
  openExternal(url: string): Promise<void>
  verifyInferenceOwnership?(connection: PortraitConnectionRow, binding: MainOnlyResolvedProviderRuntimeBinding, credentials: import('./ArkPortraitTransport').ArkManagementCredentials, context?: { fresh: boolean }): Promise<ArkInferenceOwnershipProof | undefined>
  verifyWritableGroup?(connection: PortraitConnectionRow, groupId: string, credentials: import('./ArkPortraitTransport').ArkManagementCredentials, context?: { fresh: boolean; timeoutMs?: number }): Promise<ArkWritableGroupProof | undefined>
  now?(): Date
}
export const ARK_PORTRAIT_MODELS = ['doubao-seedance-2-0-260128', 'doubao-seedance-2-5-260628'] as const
const text = (value: unknown, max = 240) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) throw new ArkPortraitError('ark_portrait_invalid_input')
  return value.trim()
}
const id = (value: unknown) => text(value)
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const typeName = (kind: ArkPortraitMediaKind) => kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio'
const fail = (code: string): never => { throw new ArkPortraitError(code) }
export function validatePortraitFacts(kind: ArkPortraitMediaKind, facts: VideoInputMediaFacts, model?: string): void {
  if (!Number.isSafeInteger(facts.sizeBytes) || facts.sizeBytes <= 0 || !facts.mimeType.startsWith(`${kind}/`)) fail('ark_portrait_media_facts_missing')
  if (kind === 'image') {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/tiff', 'image/gif', 'image/heic', 'image/heif'].includes(facts.mimeType) || facts.sizeBytes >= 30 * 1024 * 1024) fail('ark_portrait_media_unsupported')
    if (!(facts.width! > 300 && facts.height! > 300 && facts.width! < 6000 && facts.height! < 6000 && facts.width! / facts.height! > 0.4 && facts.width! / facts.height! < 2.5)) fail('ark_portrait_media_dimensions')
  } else {
    const maximum = model === 'doubao-seedance-2-0-260128' ? 15 : 30
    if (!(facts.durationSeconds! >= 2 && facts.durationSeconds! <= maximum)) fail('ark_portrait_media_duration')
    if (kind === 'video') {
      if (!['video/mp4', 'video/quicktime'].includes(facts.mimeType) || facts.sizeBytes > 200 * 1024 * 1024 || !(facts.width! >= 300 && facts.height! >= 300 && facts.width! <= 6000 && facts.height! <= 6000 && facts.width! / facts.height! >= .4 && facts.width! / facts.height! <= 2.5 && facts.width! * facts.height! >= 407696 && facts.width! * facts.height! <= 8295044 && facts.framesPerSecond! >= 24 && facts.framesPerSecond! <= 60)) fail('ark_portrait_media_unsupported')
    } else if (!['audio/wav', 'audio/mpeg'].includes(facts.mimeType) || facts.sizeBytes > 15 * 1024 * 1024) fail('ark_portrait_media_unsupported')
  }
}
export class ArkPortraitService {
  readonly store: ArkPortraitStore
  private recovery?: Promise<void>
  private readonly pending = new Map<string, Promise<void>>()
  constructor(readonly options: ArkPortraitServiceOptions) { this.store = new ArkPortraitStore(options.dataDirectory) }
  private now() { return (this.options.now?.() ?? new Date()).toISOString() }
  private async connection(connectionId: string) { const row = (await this.store.read()).connections.find(item => item.id === connectionId); return row ?? fail('ark_portrait_connection_missing') }
  private credentials(row: PortraitConnectionRow) {
    if (!this.options.cipher.isEncryptionAvailable()) fail('ark_portrait_encryption_unavailable')
    try { return JSON.parse(this.options.cipher.decryptString(Buffer.from(row.encryptedCredentials, 'base64'))) as { accessKeyId: string; secretAccessKey: string } }
    catch { return fail('ark_portrait_credentials_unavailable') }
  }
  private async call(connection: PortraitConnectionRow, action: Parameters<ArkManagementTransport>[0], body: Record<string, unknown>) {
    const current = await this.connection(connection.id)
    if (current.managementScope !== connection.managementScope) fail('ark_portrait_account_changed')
    return this.options.transport(action, { ...body, ProjectName: connection.projectName }, this.credentials(connection))
  }
  async recover(): Promise<void> {
    if (!this.recovery) this.recovery = (async () => {
      await this.store.transact(catalog => { for (const row of catalog.registrations) if (row.status === 'submitting' && !this.pending.has(row.operationId)) row.status = row.remoteAssetId ? 'processing' : 'submission_unknown' })
      for (const row of (await this.store.read()).registrations) {
        if (row.status !== 'processing' || !row.remoteAssetId) continue
        try { await this.refresh(row.registrationId) } catch (error) { await this.store.transact(catalog => { const current = catalog.registrations.find(item => item.registrationId === row.registrationId); if (current) current.errorCode = error instanceof ArkPortraitError ? safeArkCode(error.code) : 'provider_failure' }) }
      }
    })()
    return this.recovery
  }
  private async writableGroup(connection: PortraitConnectionRow, groupId: string, fresh = false, timeoutMs = 15000): Promise<boolean> {
    if (timeoutMs <= 0) return false
    if ((await this.connection(connection.id)).managementScope !== connection.managementScope) return false
    let timer: ReturnType<typeof setTimeout> | undefined
    const expired = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), timeoutMs) })
    const proof = await Promise.race([this.options.verifyWritableGroup?.(connection, groupId, this.credentials(connection), { fresh, timeoutMs }), expired]).finally(() => { if (timer) clearTimeout(timer) })
    return (await this.connection(connection.id)).managementScope === connection.managementScope && !!proof && proof.connectionId === connection.id && proof.managementScope === connection.managementScope && proof.projectName === connection.projectName && proof.groupId === groupId && Number.isFinite(Date.parse(proof.verifiedAt))
  }
  async snapshot(modelConfigId?: string): Promise<ArkPortraitSnapshot> {
    const catalog = await this.store.read()
    let binding: MainOnlyResolvedProviderRuntimeBinding | undefined
    if (modelConfigId) { try { binding = await this.options.resolveRuntimeBinding(modelConfigId) } catch { /* Saved selections remain visible but unavailable. */ } }
    const registrations: ArkPortraitSnapshot['registrations'][number][] = []
    for (const row of catalog.registrations) {
      const connection = catalog.connections.find(item => item.id === row.connectionId)
      if (binding && connection?.inferenceConnectionId !== binding.providerConnectionId) continue
      let restriction = row.status === 'active' ? connection?.inferenceConnectionId ? 'ark_portrait_account_unverified' : 'ark_portrait_inference_connection_required' : `ark_portrait_${row.status}`
      if (binding) { try { await this.validateReference(row, binding, { mediaKind: row.mediaKind, role: `reference_${row.mediaKind}` as ArkPortraitRole }, false); restriction = '' } catch (error) { restriction = error instanceof ArkPortraitError ? error.code : 'ark_portrait_unavailable' } }
      const { registrationId, entryId, title, connectionId, groupId, mediaKind, status, remoteAssetId, verifiedAt, errorCode } = row
      registrations.push({ registrationId, entryId, title, connectionId, groupId, mediaKind, status: status === 'submitting' && !this.pending.has(row.operationId) ? 'submission_unknown' : status, ...(remoteAssetId ? { remoteAssetId } : {}), ...(verifiedAt ? { verifiedAt } : {}), ...(errorCode ? { errorCode } : {}), executionEligible: !restriction, ...(restriction ? { restriction } : {}) })
    }
    const groups: ArkPortraitSnapshot['groups'][number][] = []
    const groupDeadline = Date.now() + 15000
    for (const group of catalog.groups) {
      const connection = catalog.connections.find(item => item.id === group.connectionId)
      let writable = false
      try { writable = !!connection && await this.writableGroup(connection, group.id, false, groupDeadline - Date.now()) } catch { /* A verifier failure is unknown, never writable. */ }
      const { restriction: _restriction, ...saved } = group
      groups.push({ ...saved, ownership: writable ? 'own_management' : 'unknown', writable, ...(!writable ? { restriction: 'ark_portrait_group_ownership_unverified' } : {}) })
    }
    return { uploadFailures: catalog.uploadFailures ?? [], connections: catalog.connections.map(({ encryptedCredentials, managementScope: _scope, callbackUrl, ...row }) => ({ ...row, credentialsConfigured: !!encryptedCredentials, callbackConfigured: !!callbackUrl })), groups, registrations, models: await this.options.listModels() }
  }
  async operate(input: ArkPortraitRequest): Promise<ArkPortraitResponse> {
    if (!input || typeof input !== 'object') fail('ark_portrait_invalid_input')
    let session: ArkPortraitResponse['session']
    switch (input.operation) {
      case 'list': await this.recover(); return { snapshot: await this.snapshot(input.modelConfigId ? id(input.modelConfigId) : undefined) }
      case 'saveConnection': await this.saveConnection(input); break
      case 'syncGroups': await this.syncGroups(id(input.connectionId)); break
      case 'upload': {
        const operationId = id(input.operationId)
        if (!Array.isArray(input.entryIds) || !input.entryIds.length || input.entryIds.length > 100) fail('ark_portrait_invalid_input')
        const entryIds = [...new Set(input.entryIds.map(id))]
        if (!this.pending.has(operationId)) {
          const work = this.upload(operationId, id(input.connectionId), id(input.groupId), entryIds, id(input.storageConnectionId))
          this.pending.set(operationId, work)
          void work.finally(() => this.pending.delete(operationId)).catch(() => {})
        }
        await this.pending.get(operationId); break
      }
      case 'refresh': await this.refresh(id(input.registrationId)); break
      case 'openAuthorization': await this.options.openExternal('https://ark.volcengine.com/region:cn-beijing/experience/gen_video?model=doubao-seedance-2-0-260128'); break
      case 'createSession': session = await this.createSession(id(input.connectionId)); break
      case 'checkSession': session = await this.checkSession(id(input.connectionId), id(input.sessionId)); break
      default: fail('ark_portrait_invalid_input')
    }
    return { snapshot: await this.snapshot(), ...(session ? { session } : {}) }
  }
  private async saveConnection(input: Extract<ArkPortraitRequest, { operation: 'saveConnection' }>) {
    if (!this.options.cipher.isEncryptionAvailable()) fail('ark_portrait_encryption_unavailable')
    const name = text(input.name, 100), projectName = text(input.projectName, 100), inferenceConnectionId = input.inferenceConnectionId?.trim() ? id(input.inferenceConnectionId) : undefined
    let callbackUrl: string | undefined
    if (input.callbackUrl?.trim()) { const url = new URL(input.callbackUrl); if (url.protocol !== 'https:' || url.username || url.password || url.hostname === 'localhost' || !url.hostname.includes('.')) fail('ark_portrait_callback_invalid'); callbackUrl = url.toString() }
    await this.store.transact(catalog => {
      const previous = input.id ? catalog.connections.find(row => row.id === input.id) : undefined
      if (input.id && !previous) fail('ark_portrait_connection_missing')
      const priorCredentials = previous ? this.credentials(previous) : undefined
      const credentials = { accessKeyId: text(input.accessKeyId?.trim() || priorCredentials?.accessKeyId, 512), secretAccessKey: text(input.secretAccessKey?.trim() || priorCredentials?.secretAccessKey, 1024) }
      const managementScope = fingerprint([credentials, 'cn-beijing', projectName])
      const row: PortraitConnectionRow = { id: previous?.id ?? randomUUID(), name, region: 'cn-beijing', projectName, ...(inferenceConnectionId ? { inferenceConnectionId } : {}), managementScope, encryptedCredentials: this.options.cipher.encryptString(JSON.stringify(credentials)).toString('base64'), ...(callbackUrl || previous?.callbackUrl ? { callbackUrl: (callbackUrl ?? previous?.callbackUrl)! } : {}) }
      catalog.connections = [...catalog.connections.filter(item => item.id !== row.id), row]
      if (previous && (previous.managementScope !== managementScope || previous.inferenceConnectionId !== inferenceConnectionId)) {
        catalog.groups = catalog.groups.filter(item => item.connectionId !== row.id)
        for (const registration of catalog.registrations.filter(item => item.connectionId === row.id)) registration.status = 'stale'
      }
    })
  }
  async syncGroups(connectionId: string) {
    const connection = await this.connection(connectionId), groups: ArkPortraitSnapshot['groups'][number][] = [], seen = new Set<string>()
    const groupDeadline = Date.now() + 15000
    let next: string | undefined
    do {
      const page = await this.call(connection, 'ListAssetGroups', { Filter: { GroupType: 'LivenessFace' }, MaxResults: 100, ...(next ? { NextToken: next } : {}) })
      if (!Array.isArray(page.Items) || page.Items.length > 100) fail('ark_portrait_response_invalid')
      for (const item of page.Items as Record<string, unknown>[]) {
        if (item.GroupType !== 'LivenessFace' || item.ProjectName !== connection.projectName) continue
        const groupId = id(item.Id)
        let writable = false
        try { writable = await this.writableGroup(connection, groupId, false, groupDeadline - Date.now()) } catch { /* Keep the visible group while ownership is unknown. */ }
        groups.push({ id: groupId, name: typeof item.Name === 'string' ? text(item.Name, 64) : id(item.Id), connectionId, projectName: connection.projectName, ownership: writable ? 'own_management' : 'unknown', writable, verifiedAt: this.now(), ...(!writable ? { restriction: 'ark_portrait_group_ownership_unverified' } : {}) })
      }
      next = typeof page.NextToken === 'string' && page.NextToken ? text(page.NextToken, 2048) : undefined
      if (next && seen.has(next) || groups.length > 10000) fail('ark_portrait_pagination_invalid')
      if (next) seen.add(next)
    } while (next)
    await this.store.transact(catalog => {
      if (catalog.connections.find(row => row.id === connectionId)?.managementScope !== connection.managementScope) fail('ark_portrait_account_changed')
      catalog.groups = [...catalog.groups.filter(row => row.connectionId !== connectionId), ...groups]
      catalog.connections.find(row => row.id === connectionId)!.managementVerifiedAt = this.now()
    })
  }
  private async upload(operationId: string, connectionId: string, groupId: string, entryIds: string[], storageConnectionId: string) {
    const connection = await this.connection(connectionId)
    await this.syncGroups(connectionId)
    const group = (await this.store.read()).groups.find(row => row.connectionId === connectionId && row.id === groupId) ?? fail('ark_portrait_group_not_writable')
    if (!group.writable || group.ownership !== 'own_management' || !await this.writableGroup(connection, groupId, true)) fail('ark_portrait_group_ownership_unverified')
    const detail = await this.call(connection, 'GetAssetGroup', { Id: groupId })
    if (detail.Id !== groupId || detail.GroupType !== 'LivenessFace' || detail.ProjectName !== connection.projectName) fail('ark_portrait_group_not_writable')
    for (const entryId of entryIds) {
      try {
      const original = await this.options.inspectOriginal(entryId, 'upload')
      validatePortraitFacts(original.mediaKind, original.mediaFacts)
      if (!/^sha256:[a-f0-9]{64}$/u.test(original.contentIdentity)) fail('ark_portrait_media_facts_missing')
      const existing = (await this.store.read()).registrations.find(row => row.managementScope === connection.managementScope && row.groupId === groupId && row.contentIdentity === original.contentIdentity && row.status !== 'failed')
      if (existing) { if (existing.remoteAssetId && existing.status === 'processing') await this.refresh(existing.registrationId); continue }
      if (!await this.writableGroup(connection, groupId, true)) fail('ark_portrait_group_ownership_unverified')
      const published = await this.options.publishOriginal(original, storageConnectionId, `${operationId}:${entryId}`)
      const url = new URL(published.url)
      if (url.protocol !== 'https:' || url.username || url.password || url.hash || (published.validUntil !== undefined && (!Number.isFinite(Date.parse(published.validUntil)) || Date.parse(published.validUntil) - Date.parse(this.now()) < 24 * 60 * 60 * 1000)) || (!published.validUntil && !!url.search)) fail('ark_portrait_url_invalid')
      if ((await this.options.inspectOriginal(entryId, 'upload')).contentIdentity !== original.contentIdentity) fail('ark_portrait_content_changed')
      if (!await this.writableGroup(connection, groupId, true)) fail('ark_portrait_group_ownership_unverified')
      const row: PortraitRegistrationRow = { registrationId: randomUUID(), entryId, title: original.title, connectionId, groupId, mediaKind: original.mediaKind, status: 'submitting', operationId, managementScope: connection.managementScope, projectName: connection.projectName, contentIdentity: original.contentIdentity, mediaFacts: original.mediaFacts, createdAt: this.now(), source: 'own_upload', attempt: 1 }
      const accepted = await this.store.transact(catalog => {
        const duplicate = catalog.registrations.find(item => item.managementScope === row.managementScope && item.groupId === groupId && item.contentIdentity === row.contentIdentity && item.status !== 'failed')
        if (duplicate) return false
        catalog.registrations.push(row); return true
      })
      if (!accepted) continue
      try {
        const result = await this.call(connection, 'CreateAsset', { GroupId: groupId, URL: published.url, AssetType: typeName(original.mediaKind), Name: original.title.slice(0, 64) })
        const remoteAssetId = id(result.Id)
        if (!/^asset-[A-Za-z0-9_-]+$/u.test(remoteAssetId)) fail('ark_portrait_response_invalid')
        await this.store.transact(catalog => Object.assign(catalog.registrations.find(item => item.registrationId === row.registrationId)!, { remoteAssetId, status: 'processing' }))
        await this.refresh(row.registrationId)
      } catch (error) {
        await this.store.transact(catalog => {
          const current = catalog.registrations.find(item => item.registrationId === row.registrationId)!
          if (!current.remoteAssetId) current.status = error instanceof ArkPortraitError && error.definitive ? 'failed' : 'submission_unknown'
          current.errorCode = error instanceof ArkPortraitError ? safeArkCode(error.code) : 'provider_failure'
        })
      }
      await this.store.transact(catalog => { catalog.uploadFailures = (catalog.uploadFailures ?? []).filter(item => item.entryId !== entryId) })
      } catch (error) {
        await this.store.transact(catalog => {
          catalog.uploadFailures = [...(catalog.uploadFailures ?? []).filter(item => item.entryId !== entryId), { operationId, entryId, errorCode: error instanceof ArkPortraitError ? safeArkCode(error.code) : 'ark_portrait_local_original_required' }].slice(-1000)
        })
      }
    }
  }
  async refresh(registrationId: string): Promise<void> {
    const row = (await this.store.read()).registrations.find(item => item.registrationId === registrationId) ?? fail('ark_portrait_registration_missing')
    if (!row.remoteAssetId) fail('ark_portrait_submission_unknown')
    const connection = await this.connection(row.connectionId)
    if (connection.managementScope !== row.managementScope) fail('ark_portrait_account_changed')
    const result = await this.call(connection, 'GetAsset', { Id: row.remoteAssetId })
    const valid = result.Id === row.remoteAssetId && result.GroupId === row.groupId && result.ProjectName === row.projectName && result.AssetType === typeName(row.mediaKind)
    const status = valid ? result.Status === 'Active' ? 'active' : result.Status === 'Processing' ? 'processing' : result.Status === 'Failed' ? 'failed' : 'stale' : 'stale'
    await this.store.transact(catalog => {
      const current = catalog.registrations.find(item => item.registrationId === registrationId)!
      current.status = status; current.verifiedAt = this.now()
      if (status === 'failed') current.errorCode = safeArkCode((result.Error as { Code?: unknown } | undefined)?.Code)
      else delete current.errorCode
    })
  }
  async resolveRegistration(registrationId: string, binding: MainOnlyResolvedProviderRuntimeBinding, expected: { mediaKind: ArkPortraitMediaKind; role: ArkPortraitRole }): Promise<ArkPortraitResolvedReference> {
    await this.refresh(registrationId)
    const row = (await this.store.read()).registrations.find(item => item.registrationId === registrationId) ?? fail('ark_portrait_registration_missing')
    return this.validateReference(row, binding, expected, true)
  }
  private async validateReference(row: PortraitRegistrationRow, binding: MainOnlyResolvedProviderRuntimeBinding, expected: { mediaKind: ArkPortraitMediaKind; role: ArkPortraitRole }, inspect: boolean): Promise<ArkPortraitResolvedReference> {
    if (binding.providerDefinitionId !== 'volcengine' || binding.adapterId !== 'volcengine.seedance' || binding.mediaKind !== 'video' || !(ARK_PORTRAIT_MODELS as readonly string[]).includes(binding.upstreamModel)) fail('ark_portrait_model_unsupported')
    const connection = await this.connection(row.connectionId)
    if (!connection.inferenceConnectionId) fail('ark_portrait_inference_connection_required')
    if (row.managementScope !== connection.managementScope || row.projectName !== connection.projectName || connection.inferenceConnectionId !== binding.providerConnectionId) fail('ark_portrait_account_changed')
    if (row.status !== 'active' || !row.remoteAssetId || !row.verifiedAt) fail('ark_portrait_not_active')
    if (expected.mediaKind !== row.mediaKind || expected.role !== `reference_${row.mediaKind}`) fail('ark_portrait_role_unsupported')
    validatePortraitFacts(row.mediaKind, row.mediaFacts, binding.upstreamModel)
    const proof = await this.options.verifyInferenceOwnership?.(connection, binding, this.credentials(connection), { fresh: inspect })
    if (!proof || proof.managementScope !== row.managementScope || proof.projectName !== row.projectName || proof.inferenceConnectionId !== binding.providerConnectionId || proof.credentialFingerprint !== fingerprint(binding.credentials) || !Number.isFinite(Date.parse(proof.verifiedAt))) fail('ark_portrait_account_unverified')
    if (inspect && (await this.options.inspectOriginal(row.entryId, 'reference')).contentIdentity !== row.contentIdentity) fail('ark_portrait_content_changed')
    return { registrationId: row.registrationId, assetId: row.remoteAssetId!, contentIdentity: row.contentIdentity, mediaKind: row.mediaKind, role: expected.role, scope: { connectionId: binding.providerConnectionId, managementScope: row.managementScope, projectName: row.projectName, region: 'cn-beijing' }, mediaFacts: structuredClone(row.mediaFacts), verifiedAt: row.verifiedAt! }
  }
  private async createSession(connectionId: string): Promise<NonNullable<ArkPortraitResponse['session']>> {
    const connection = await this.connection(connectionId)
    if (!connection.callbackUrl) fail('ark_portrait_callback_missing')
    const result = await this.call(connection, 'CreateVisualValidateSession', { CallbackURL: connection.callbackUrl })
    const url = new URL(text(result.H5Link, 16000))
    if (url.protocol !== 'https:' || url.hostname !== 'ark.volcengine.com' || url.username || url.password) fail('ark_portrait_response_invalid')
    const session = { sessionId: randomUUID(), connectionId, managementScope: connection.managementScope, token: this.options.cipher.encryptString(text(result.BytedToken, 4096)).toString('base64'), expiresAt: new Date(Date.parse(this.now()) + 30 * 60 * 1000).toISOString(), status: 'pending' as const }
    await this.store.transact(catalog => { catalog.sessions = catalog.sessions.filter(item => Date.parse(item.expiresAt) > Date.parse(this.now())); catalog.sessions.push(session) })
    await this.options.openExternal(url.toString())
    return { sessionId: session.sessionId, expiresAt: session.expiresAt, status: session.status }
  }
  private async checkSession(connectionId: string, sessionId: string): Promise<NonNullable<ArkPortraitResponse['session']>> {
    const connection = await this.connection(connectionId)
    const session = (await this.store.read()).sessions.find(item => item.sessionId === sessionId && item.connectionId === connectionId && item.managementScope === connection.managementScope) ?? fail('ark_portrait_session_missing')
    if (session.status === 'verified') return { sessionId, expiresAt: session.expiresAt, status: session.status }
    if (Date.parse(session.expiresAt) <= Date.parse(this.now())) session.status = 'expired'
    else {
      const result = await this.call(connection, 'GetVisualValidateResult', { BytedToken: this.options.cipher.decryptString(Buffer.from(session.token, 'base64')) })
      const groupId = id(result.GroupId)
      await this.syncGroups(connectionId)
      if (!(await this.store.read()).groups.some(item => item.id === groupId && item.connectionId === connectionId)) fail('ark_portrait_group_not_writable')
      session.status = 'verified'
    }
    await this.store.transact(catalog => { catalog.sessions.find(item => item.sessionId === sessionId)!.status = session.status })
    return { sessionId, expiresAt: session.expiresAt, status: session.status }
  }
}
