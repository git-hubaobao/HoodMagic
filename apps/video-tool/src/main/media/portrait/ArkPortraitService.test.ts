import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../mediaConfigurationV5Contracts'
import { ArkPortraitService, validatePortraitFacts, type PortraitOriginal, type ArkPortraitServiceOptions } from './ArkPortraitService'
import { ArkPortraitError, type ArkManagementAction } from './ArkPortraitTransport'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))) })
const binding = { providerDefinitionId: 'volcengine', adapterId: 'volcengine.seedance', mediaKind: 'video', upstreamModel: 'doubao-seedance-2-5-260628', providerConnectionId: 'inference-A', credentials: { apiKey: 'test-inference-key' } } as unknown as MainOnlyResolvedProviderRuntimeBinding
async function fixture() {
  const base = resolve('../../tmp/portrait-service'); await mkdir(base, { recursive: true }); const directory = await mkdtemp(join(base, 'test-')); directories.push(directory)
  let remoteStatus = 'Processing', unknownCreate = false, ownership = true, currentTime = new Date('2026-10-28T00:00:00Z'), originalHash = 'a'.repeat(64), listed = true
  const calls: { action: ArkManagementAction; body: Record<string, unknown> }[] = []
  const transport = vi.fn(async (action: ArkManagementAction, body: Record<string, unknown>) => {
    calls.push({ action, body })
    if (action === 'ListAssetGroups') return { Items: listed ? [{ Id: 'group-owned', Name: 'Actor', GroupType: 'LivenessFace', ProjectName: 'default' }] : [] }
    if (action === 'GetAssetGroup') return { Id: body.Id, GroupType: 'LivenessFace', ProjectName: 'default' }
    if (action === 'CreateAsset') { if (unknownCreate) throw Error('simulated disconnect after create'); return { Id: 'asset-owned' } }
    if (action === 'GetAsset') return { Id: body.Id, GroupId: 'group-owned', ProjectName: 'default', AssetType: 'Image', Status: remoteStatus, Error: { Code: 'FaceMismatch', Message: 'secret-sensitive-response' } }
    if (action === 'CreateVisualValidateSession') return { BytedToken: 'secret-token', H5Link: 'https://ark.volcengine.com/verification?token=sensitive' }
    return { GroupId: 'group-owned' }
  })
  const inspectOriginal = vi.fn(async (entryId: string): Promise<PortraitOriginal> => ({ entryId, title: 'Local portrait', contentIdentity: `sha256:${originalHash}`, mediaKind: 'image', mediaFacts: { mimeType: 'image/png', sizeBytes: 2048, width: 1024, height: 1024 } }))
  const cipher = { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(Buffer.from(value).map(v => v ^ 91)), decryptString: (value: Buffer) => Buffer.from(value.map(v => v ^ 91)).toString() }
  const options = { dataDirectory: directory, cipher, transport, resolveRuntimeBinding: async () => binding, listModels: async () => [{ id: 'model', label: 'Seedance', providerConnectionId: 'inference-A' }], inspectOriginal, publishOriginal: vi.fn(async () => ({ url: 'https://public.example.test/portrait.png' })), openExternal: vi.fn(async () => {}), now: () => currentTime,
    verifyWritableGroup: async (connection: { id: string; managementScope: string; projectName: string }, groupId: string) => ({ connectionId: connection.id, managementScope: connection.managementScope, projectName: connection.projectName, groupId, source: 'official_permission_response' as const, verifiedAt: currentTime.toISOString() }),
    verifyInferenceOwnership: async (connection: { managementScope: string }, runtime: MainOnlyResolvedProviderRuntimeBinding) => ownership ? { managementScope: connection.managementScope, inferenceConnectionId: 'inference-A', projectName: 'default', credentialFingerprint: createHash('sha256').update(JSON.stringify(runtime.credentials)).digest('hex'), source: 'official_account_response' as const, verifiedAt: currentTime.toISOString() } : undefined }
  const service = new ArkPortraitService(options)
  const response = await service.operate({ operation: 'saveConnection', name: 'Official', accessKeyId: 'test-management-ak', secretAccessKey: 'test-management-secret', projectName: 'default', inferenceConnectionId: 'inference-A' })
  const connectionId = response.snapshot.connections[0]!.id
  const upload = () => service.operate({ operation: 'upload', operationId: 'upload-1', connectionId, groupId: 'group-owned', entryIds: ['entry-1'], storageConnectionId: 'storage-A' })
  return { service, options, directory, connectionId, calls, upload, setStatus: (value: string) => { remoteStatus = value }, setUnknown: () => { unknownCreate = true }, setOwnership: (value: boolean) => { ownership = value }, setHash: () => { originalHash = 'b'.repeat(64) }, setListed: (value: boolean) => { listed = value }, advance: () => { currentTime = new Date(currentTime.getTime() + 31 * 60 * 1000) } }
}

describe('official portrait registration ownership and recovery', () => {
  it('bounds all slow group checks in each sync/snapshot to one budget and leaves later groups unknown', async () => {
    const f = await fixture()
    const entries = ['group-a', 'group-b', 'group-c'].map(Id => ({ Id, GroupType: 'LivenessFace', ProjectName: 'default' }))
    const transport = vi.fn(async (action: ArkManagementAction) => action === 'ListAssetGroups' ? { Items: entries } : {})
    const verifyWritableGroup = vi.fn<NonNullable<ArkPortraitServiceOptions['verifyWritableGroup']>>(() => new Promise(() => {}))
    const service = new ArkPortraitService({ ...f.options, transport, verifyWritableGroup })
    vi.useFakeTimers()
    try {
      const syncing = service.syncGroups(f.connectionId)
      // SQLite/catalog access is asynchronous filesystem work, independent of fake timers.
      await vi.waitFor(() => expect(verifyWritableGroup).toHaveBeenCalledOnce())
      await vi.advanceTimersByTimeAsync(15000); await syncing
      expect(verifyWritableGroup).toHaveBeenCalledOnce()
      expect((await service.store.read()).groups).toEqual(entries.map(row => expect.objectContaining({ id: row.Id, writable: false, ownership: 'unknown' })))
      const snapshot = service.snapshot()
      await vi.waitFor(() => expect(verifyWritableGroup).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(15000)
      expect((await snapshot).groups).toHaveLength(3)
      expect(verifyWritableGroup).toHaveBeenCalledTimes(2)
      expect(verifyWritableGroup.mock.calls[0]?.[3]?.timeoutMs).toBeLessThanOrEqual(15000)
      expect(f.options.publishOriginal).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })
  it('rechecks fresh permission after slow publication and before any CreateAsset/submitting receipt', async () => {
    const f = await fixture(); let revoked = false
    const verifier = vi.fn<NonNullable<ArkPortraitServiceOptions['verifyWritableGroup']>>(async (connection, groupId) => revoked ? undefined : f.options.verifyWritableGroup(connection, groupId))
    const service = new ArkPortraitService({ ...f.options, verifyWritableGroup: verifier })
    f.options.publishOriginal.mockImplementation(async () => { f.advance(); revoked = true; return { url: 'https://public.example.test/portrait.png' } })
    const response = await service.operate({ operation: 'upload', operationId: 'revoke-after-publish', connectionId: f.connectionId, groupId: 'group-owned', entryIds: ['entry-1'], storageConnectionId: 'storage-A' })
    expect(f.options.publishOriginal).toHaveBeenCalledOnce()
    expect(verifier.mock.calls.filter(row => row[3]?.fresh === true)).toHaveLength(3)
    expect(verifier.mock.calls.at(-2)?.[2]).toEqual({ accessKeyId: 'test-management-ak', secretAccessKey: 'test-management-secret' })
    expect(f.calls.some(row => row.action === 'CreateAsset')).toBe(false)
    expect(response.snapshot.registrations).toHaveLength(0)
    expect(response.snapshot.uploadFailures).toEqual([expect.objectContaining({ errorCode: 'ark_portrait_group_ownership_unverified' })])
  })
  it('saves and manages official credentials independently of an inference connection or synchronized model', async () => {
    const f = await fixture(), service = new ArkPortraitService({ ...f.options, listModels: async () => [] })
    const saved = await service.operate({ operation: 'saveConnection', name: 'Management only', accessKeyId: 'separate-ak', secretAccessKey: 'separate-sk', projectName: 'default' })
    const connectionId = saved.snapshot.connections.find(row => row.name === 'Management only')!.id
    expect(saved.snapshot.connections.find(row => row.id === connectionId)).not.toHaveProperty('inferenceConnectionId')
    expect((await service.operate({ operation: 'syncGroups', connectionId })).snapshot.groups.some(row => row.connectionId === connectionId)).toBe(true)
    f.setStatus('Active')
    const uploaded = await service.operate({ operation: 'upload', operationId: 'management-only', connectionId, groupId: 'group-owned', entryIds: ['entry-2'], storageConnectionId: 'storage-A' })
    const registration = uploaded.snapshot.registrations.find(row => row.connectionId === connectionId)!
    expect(registration).toMatchObject({ status: 'active', executionEligible: false, restriction: 'ark_portrait_inference_connection_required' })
    await expect(service.resolveRegistration(registration.registrationId, binding, { mediaKind: 'image', role: 'reference_image' })).rejects.toMatchObject({ code: 'ark_portrait_inference_connection_required' })
  })
  it('separates encrypted management credentials and safe snapshots, never treats Active as account proof', async () => {
    const f = await fixture(); f.setStatus('Active'); f.setOwnership(false)
    const response = await f.upload(), registrationId = response.snapshot.registrations[0]!.registrationId
    expect(JSON.stringify(response)).not.toMatch(/test-management|test-inference|encryptedCredentials|managementScope/)
    expect(await readFile(join(f.directory, 'ark-portraits.json'), 'utf8')).not.toMatch(/test-management-secret|test-management-ak/)
    await expect(f.service.resolveRegistration(registrationId, binding, { mediaKind: 'image', role: 'reference_image' })).rejects.toMatchObject({ code: 'ark_portrait_account_unverified' })
    f.setOwnership(true)
    expect(await f.service.resolveRegistration(registrationId, binding, { mediaKind: 'image', role: 'reference_image' })).toMatchObject({ assetId: 'asset-owned', contentIdentity: `sha256:${'a'.repeat(64)}`, mediaFacts: { width: 1024 } })
    expect(f.options.inspectOriginal).toHaveBeenCalledWith('entry-1', 'upload')
    expect(f.options.inspectOriginal).toHaveBeenLastCalledWith('entry-1', 'reference')
    expect(f.calls.find(call => call.action === 'CreateAsset')!.body).toEqual({ GroupId: 'group-owned', URL: 'https://public.example.test/portrait.png', AssetType: 'Image', Name: 'Local portrait', ProjectName: 'default' })
  })
  it('keeps no-ID disconnect unknown across restart and deduplicates repeated creation', async () => {
    const f = await fixture(); f.setUnknown()
    const first = await f.upload()
    expect(first.snapshot.registrations[0]).toMatchObject({ status: 'submission_unknown', executionEligible: false })
    const restarted = new ArkPortraitService(f.options)
    await restarted.operate({ operation: 'upload', operationId: 'different-operation', connectionId: f.connectionId, groupId: 'group-owned', entryIds: ['entry-1'], storageConnectionId: 'storage-A' })
    expect(f.calls.filter(call => call.action === 'CreateAsset')).toHaveLength(1)
    await expect(restarted.refresh(first.snapshot.registrations[0]!.registrationId)).rejects.toMatchObject({ code: 'ark_portrait_submission_unknown' })
  })
  it('recovers known-ID processing via GetAsset and respects HTTP-success business failure', async () => {
    const f = await fixture(), result = await f.upload(), id = result.snapshot.registrations[0]!.registrationId
    expect(result.snapshot.registrations[0]!.status).toBe('processing')
    f.setStatus('Failed')
    const restarted = new ArkPortraitService(f.options); await restarted.refresh(id)
    expect((await restarted.snapshot()).registrations[0]).toMatchObject({ status: 'failed', errorCode: 'FaceMismatch', executionEligible: false })
    expect(JSON.stringify(await restarted.snapshot())).not.toContain('secret-sensitive-response')
    expect(f.calls.filter(call => call.action === 'CreateAsset')).toHaveLength(1)
  })
  it('rejects cross-account writable-group assumptions, changed content, foreign models and roles', async () => {
    const f = await fixture(); f.setListed(false)
    await expect(f.upload()).rejects.toMatchObject({ code: 'ark_portrait_group_not_writable' })
    expect(f.calls.some(call => call.action === 'CreateAsset')).toBe(false)
    f.setListed(true); f.setStatus('Active'); const result = await f.upload(), id = result.snapshot.registrations[0]!.registrationId
    f.setHash()
    await expect(f.service.resolveRegistration(id, binding, { mediaKind: 'image', role: 'reference_image' })).rejects.toMatchObject({ code: 'ark_portrait_content_changed' })
    await expect(f.service.resolveRegistration(id, { ...binding, providerConnectionId: 'foreign' }, { mediaKind: 'image', role: 'reference_image' })).rejects.toMatchObject({ code: 'ark_portrait_account_changed' })
    await expect(f.service.resolveRegistration(id, { ...binding, upstreamModel: 'unverified-model' }, { mediaKind: 'image', role: 'reference_image' })).rejects.toMatchObject({ code: 'ark_portrait_model_unsupported' })
    await expect(f.service.resolveRegistration(id, binding, { mediaKind: 'video', role: 'reference_video' })).rejects.toMatchObject({ code: 'ark_portrait_role_unsupported' })
  })
  it('uses official authorization without callback, verifies H5 through Main query, replays success and expires sessions', async () => {
    const f = await fixture()
    await f.service.operate({ operation: 'openAuthorization' }); expect(f.options.openExternal).toHaveBeenCalledOnce()
    await expect(f.service.operate({ operation: 'createSession', connectionId: f.connectionId })).rejects.toMatchObject({ code: 'ark_portrait_callback_missing' })
    await f.service.operate({ operation: 'saveConnection', id: f.connectionId, name: 'Official', projectName: 'default', inferenceConnectionId: 'inference-A', callbackUrl: 'https://callback.example.test/verified' })
    const session = (await f.service.operate({ operation: 'createSession', connectionId: f.connectionId })).session!
    expect(session.status).toBe('pending'); expect(JSON.stringify(session)).not.toContain('token')
    const checked = await f.service.operate({ operation: 'checkSession', connectionId: f.connectionId, sessionId: session.sessionId })
    expect(checked.session?.status).toBe('verified')
    await f.service.operate({ operation: 'checkSession', connectionId: f.connectionId, sessionId: session.sessionId })
    expect(f.calls.filter(call => call.action === 'GetVisualValidateResult')).toHaveLength(1)
    const second = (await f.service.operate({ operation: 'createSession', connectionId: f.connectionId })).session!; f.advance()
    expect((await f.service.operate({ operation: 'checkSession', connectionId: f.connectionId, sessionId: second.sessionId })).session?.status).toBe('expired')
    await expect(f.service.operate({ operation: 'checkSession', connectionId: f.connectionId, sessionId: 'forged-success' })).rejects.toMatchObject({ code: 'ark_portrait_session_missing' })
  })

  it('isolates missing originals and expired URLs, retries explicit failures and guards content after publishing', async () => {
    const f = await fixture(), good = await f.options.inspectOriginal('good')
    f.options.inspectOriginal.mockImplementation(async entryId => { if (entryId === 'missing') throw Error('private local path'); return { ...good, entryId } })
    const batch = await f.service.operate({ operation: 'upload', operationId: 'batch', connectionId: f.connectionId, groupId: 'group-owned', entryIds: ['missing', 'good'], storageConnectionId: 'storage-A' })
    expect(batch.snapshot.uploadFailures).toEqual([{ operationId: 'batch', entryId: 'missing', errorCode: 'ark_portrait_local_original_required' }])
    expect(batch.snapshot.registrations).toHaveLength(1)
    expect(JSON.stringify(batch)).not.toContain('private local path')
    const g = await fixture()
    for (const published of [{ url: 'https://public.example.test/a?signature=unknown' }, { url: 'https://public.example.test/a', validUntil: 'invalid' }, { url: 'https://public.example.test/a', validUntil: '2026-10-28T01:00:00Z' }]) {
      g.options.publishOriginal.mockResolvedValue(published)
      expect((await g.upload()).snapshot.uploadFailures?.[0]?.errorCode).toBe('ark_portrait_url_invalid')
    }
    expect(g.calls.some(call => call.action === 'CreateAsset')).toBe(false)
    g.options.publishOriginal.mockImplementation(async () => { g.setHash(); return { url: 'https://public.example.test/a' } })
    expect((await g.upload()).snapshot.uploadFailures?.[0]?.errorCode).toBe('ark_portrait_content_changed')
    expect(g.calls.some(call => call.action === 'CreateAsset')).toBe(false)
  })
  it('records definitive rejection as failed, permits explicit retry, and restores known-ID queries without resubmission', async () => {
    const f = await fixture(), originalTransport = f.options.transport.getMockImplementation()!
    f.options.transport.mockImplementation(async (action, body) => { if (action === 'CreateAsset') throw new ArkPortraitError('ark_portrait_InvalidParameter', true); return originalTransport(action, body) })
    expect((await f.upload()).snapshot.registrations[0]?.status).toBe('failed')
    f.options.transport.mockImplementation(originalTransport)
    expect((await f.upload()).snapshot.registrations.map(row => row.status)).toEqual(['failed', 'processing'])
    f.setStatus('Active')
    const restarted = new ArkPortraitService(f.options)
    const restored = await restarted.operate({ operation: 'list' })
    expect(restored.snapshot.registrations.map(row => row.status)).toEqual(['failed', 'active'])
    expect(f.calls.filter(call => call.action === 'CreateAsset')).toHaveLength(1)
  })
  it('never treats management listing and GetAssetGroup metadata as writable ownership proof', async () => {
    const f = await fixture()
    const { verifyWritableGroup: _proof, ...withoutProof } = f.options
    const unverified = new ArkPortraitService(withoutProof)
    const listed = await unverified.operate({ operation: 'syncGroups', connectionId: f.connectionId })
    expect(listed.snapshot.groups[0]).toMatchObject({ ownership: 'unknown', writable: false, restriction: 'ark_portrait_group_ownership_unverified' })
    await expect(unverified.operate({ operation: 'upload', operationId: 'unproved', connectionId: f.connectionId, groupId: 'group-owned', entryIds: ['entry-1'], storageConnectionId: 'storage-A' })).rejects.toMatchObject({ code: 'ark_portrait_group_ownership_unverified' })
    expect(f.calls.some(call => call.action === 'CreateAsset')).toBe(false)
    expect(f.options.publishOriginal).not.toHaveBeenCalled()
    await f.service.syncGroups(f.connectionId)
    expect((await f.service.snapshot()).groups[0]?.writable).toBe(true)
    // A saved legacy boolean is not trusted after restart without a proof provider.
    expect((await new ArkPortraitService(withoutProof).snapshot()).groups[0]?.writable).toBe(false)
  })
  it('keeps unknown facts restricted and distinguishes exact 2.0 and 2.5 durations', () => {
    expect(() => validatePortraitFacts('image', { mimeType: 'image/png', sizeBytes: 20 })).toThrow()
    const video = { mimeType: 'video/mp4', sizeBytes: 1024, width: 1280, height: 720, framesPerSecond: 30, durationSeconds: 20 }
    expect(() => validatePortraitFacts('video', video, 'doubao-seedance-2-0-260128')).toThrow('ark_portrait_media_duration')
    expect(() => validatePortraitFacts('video', video, 'doubao-seedance-2-5-260628')).not.toThrow()
  })
})
