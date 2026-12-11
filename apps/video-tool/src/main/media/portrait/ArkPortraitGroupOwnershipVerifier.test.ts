import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createArkPortraitGroupOwnershipVerifier } from './ArkPortraitGroupOwnershipVerifier'
import type { ArkManagementTransport } from './ArkPortraitTransport'
import type { PortraitConnectionRow } from './ArkPortraitStore'

const credentials = { accessKeyId: 'test-management-ak', secretAccessKey: 'test-management-sk' }
const scope = (project = 'default', keys = credentials) => createHash('sha256').update(JSON.stringify([keys, 'cn-beijing', project])).digest('hex')
const connection = { id: 'management', region: 'cn-beijing', managementScope: scope(), projectName: 'default' } as PortraitConnectionRow
const root = { AccountId: 2000000000, IdentityType: 'Account', IdentityId: '2000000000', Trn: 'trn:iam::2000000000:root' }
const group = { Id: 'group-A', ProjectName: 'default', GroupType: 'LivenessFace' }
afterEach(() => vi.useRealTimers())
function fixture() {
  const transport = vi.fn<ArkManagementTransport>(async (action, body) => action === 'GetCallerIdentity' ? root : { ...group, Id: body.Id })
  return { transport, verify: createArkPortraitGroupOwnershipVerifier(transport) }
}
describe('official own-group root permission evidence', () => {
  it('requires exact Account identity and matching management group, exposes no credentials', async () => {
    const f = fixture(), proof = await f.verify(connection, group.Id, credentials)
    expect(proof).toMatchObject({ connectionId: connection.id, managementScope: scope(), projectName: 'default', groupId: group.Id, source: 'official_permission_response' })
    expect(f.transport.mock.calls.map(row => row[0])).toEqual(['GetCallerIdentity', 'GetAssetGroup'])
    expect(f.transport.mock.calls[1]?.[1]).toEqual({ Id: group.Id, ProjectName: 'default' })
    expect(JSON.stringify(proof)).not.toMatch(/test-management|encryptedCredentials/)
  })
  it.each([
    { ...root, IdentityType: 'User', Trn: 'trn:iam::2000000000:user/synthetic' },
    { ...root, IdentityType: 'Role', Trn: 'trn:sts::2000000000:assumed-role/synthetic/session' },
    { ...root, IdentityId: 'foreign' }, { ...root, Trn: 'trn:iam::3000000000:root' },
    { ...root, AccountId: '2000000000' },
  ])('keeps unsupported or inconsistent identity unknown (%j)', async identity => {
    const f = fixture(); f.transport.mockResolvedValueOnce(identity)
    expect(await f.verify(connection, group.Id, credentials)).toBeUndefined()
    expect(f.transport).toHaveBeenCalledOnce()
  })
  it.each([{ ...group, Id: 'foreign' }, { ...group, ProjectName: 'foreign' }, { ...group, GroupType: 'Virtual' }, { Status: 'Active', writable: true }])('rejects foreign, virtual or insufficient group facts', async detail => {
    const f = fixture(); f.transport.mockResolvedValueOnce(root).mockResolvedValueOnce(detail)
    expect(await f.verify(connection, group.Id, credentials)).toBeUndefined()
  })
  it('deduplicates scope identity and group views, but fresh submission rechecks both', async () => {
    const f = fixture()
    const values = await Promise.all([f.verify(connection, group.Id, credentials), f.verify(connection, group.Id, credentials), f.verify(connection, 'group-B', credentials)])
    expect(values.every(Boolean)).toBe(true)
    expect(f.transport.mock.calls.filter(row => row[0] === 'GetCallerIdentity')).toHaveLength(1)
    expect(f.transport).toHaveBeenCalledTimes(3)
    await f.verify(connection, group.Id, credentials); expect(f.transport).toHaveBeenCalledTimes(3)
    f.transport.mockResolvedValueOnce({ ...root, IdentityType: 'User' })
    expect(await f.verify(connection, group.Id, credentials, { fresh: true })).toBeUndefined()
    expect(f.transport).toHaveBeenCalledTimes(4)
  })
  it('isolates credentials/project scopes and refuses an unverified stored scope before network', async () => {
    const f = fixture(), rotated = { ...credentials, secretAccessKey: 'test-rotated' }
    expect(await f.verify(connection, group.Id, rotated)).toBeUndefined(); expect(f.transport).not.toHaveBeenCalled()
    await f.verify(connection, group.Id, credentials)
    await f.verify({ ...connection, managementScope: scope('default', rotated) }, group.Id, rotated)
    expect(f.transport.mock.calls.filter(row => row[0] === 'GetCallerIdentity')).toHaveLength(2)
  })
  it('bounds hanging probes to fifteen seconds and four concurrent requests, without retry', async () => {
    vi.useFakeTimers()
    const transport = vi.fn<ArkManagementTransport>(() => new Promise(() => {})), verify = createArkPortraitGroupOwnershipVerifier(transport)
    const work = Array.from({ length: 5 }, (_, i) => verify(connection, `group-${i}`, credentials))
    expect(await work[4]).toBeUndefined()
    await vi.advanceTimersByTimeAsync(15000)
    expect(await Promise.all(work)).toEqual(Array(5).fill(undefined)); expect(transport).toHaveBeenCalledOnce()
    transport.mockResolvedValue(root)
    await verify(connection, 'group-new', credentials, { fresh: true })
    expect(transport).toHaveBeenCalledTimes(3)
  })
  it('keeps permission failures unknown and never writes as a permission probe', async () => {
    const f = fixture(); f.transport.mockRejectedValueOnce(Error('secret diagnostic'))
    expect(await f.verify(connection, group.Id, credentials)).toBeUndefined()
    expect(f.transport.mock.calls.map(row => row[0])).toEqual(['GetCallerIdentity'])
  })
  it('honors a remaining list budget while fresh submissions receive an independent full budget', async () => {
    vi.useFakeTimers()
    const transport = vi.fn<ArkManagementTransport>(() => new Promise(() => {})), verify = createArkPortraitGroupOwnershipVerifier(transport)
    const listing = verify(connection, group.Id, credentials, { fresh: false, timeoutMs: 200 })
    await vi.advanceTimersByTimeAsync(200); expect(await listing).toBeUndefined()
    expect(transport.mock.calls[0]?.[3]?.aborted).toBe(true)
    transport.mockImplementation(async (action) => action === 'GetCallerIdentity' ? root : group)
    expect(await verify(connection, group.Id, credentials, { fresh: true })).toMatchObject({ groupId: group.Id })
    expect(transport).toHaveBeenCalledTimes(3)
  })
})
