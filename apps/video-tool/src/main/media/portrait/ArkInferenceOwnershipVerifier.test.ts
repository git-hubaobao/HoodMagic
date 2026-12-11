import { afterEach, describe, expect, it, vi } from 'vitest'
import { createArkInferenceOwnershipVerifier } from './ArkInferenceOwnershipVerifier'
import type { ArkManagementTransport } from './ArkPortraitTransport'
import type { PortraitConnectionRow } from './ArkPortraitStore'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../mediaConfigurationV5Contracts'

const connection = { id: 'management', managementScope: 'scope-A', projectName: 'exact-project', inferenceConnectionId: 'inference-A' } as PortraitConnectionRow
const binding = { providerDefinitionId: 'volcengine', providerConnectionId: 'inference-A', credentials: { apiKey: 'exact-inference-secret' } } as unknown as MainOnlyResolvedProviderRuntimeBinding
const credentials = { accessKeyId: 'management-ak', secretAccessKey: 'management-sk' }
const identity = { AccountId: 2000000000, Trn: 'trn:iam::2000000000:user/fixture', IdentityType: 'User', IdentityId: '20001' }
afterEach(() => vi.useRealTimers())
function fixture() {
  const transport = vi.fn<ArkManagementTransport>(async (action, body) => {
    if (action === 'GetCallerIdentity') return identity
    if (action === 'ListApiKeys') return { Items: [{ Id: 1, Name: 'Unrelated' }, { Id: 2, Name: 'Matched' }] }
    if (action === 'GetRawApiKey') return { ApiKey: body.Id === 2 ? binding.credentials.apiKey : 'unrelated-secret' }
    throw Error('unexpected write action')
  })
  return { transport, verify: createArkInferenceOwnershipVerifier(transport) }
}
describe('official read-only inference account evidence', () => {
  it('matches the configured exact key rather than the first list item, scopes the proof, and leaks no key', async () => {
    const f = fixture(), proof = await f.verify(connection, binding, credentials, { fresh: true })
    expect(proof).toMatchObject({ managementAccountId: '2000000000', managementScope: 'scope-A', projectName: 'exact-project', inferenceConnectionId: 'inference-A', source: 'official_account_response' })
    expect(f.transport.mock.calls.map(call => call[0])).toEqual(['GetCallerIdentity', 'ListApiKeys', 'GetRawApiKey', 'GetRawApiKey'])
    expect(f.transport.mock.calls[1]?.[1]).toEqual({ ProjectName: 'exact-project', Filter: { AllowAll: true }, PageNumber: 1, PageSize: 100 })
    expect(JSON.stringify(proof)).not.toMatch(/exact-inference-secret|unrelated-secret|management-ak|management-sk/)
    expect(await f.verify(connection, { ...binding, credentials: { apiKey: 'exact-inference-secret ' } }, credentials, { fresh: true })).toBeUndefined()
  })
  it('deduplicates snapshot probes, uses only a short memory cache, and forces submission revalidation', async () => {
    const f = fixture()
    const results = await Promise.all([f.verify(connection, binding, credentials, { fresh: false }), f.verify(connection, binding, credentials, { fresh: false })])
    expect(results[0]).toEqual(results[1]); expect(f.transport).toHaveBeenCalledTimes(4)
    await f.verify(connection, binding, credentials, { fresh: false }); expect(f.transport).toHaveBeenCalledTimes(4)
    await f.verify(connection, binding, credentials, { fresh: true }); expect(f.transport).toHaveBeenCalledTimes(8)
    await f.verify({ ...connection, managementScope: 'rotated' }, binding, credentials, { fresh: false }); expect(f.transport).toHaveBeenCalledTimes(12)
  })
  it('leaves permission failures, unsupported identities and missing keys unknown with no retry', async () => {
    const f = fixture(); f.transport.mockRejectedValueOnce(Error('private key response must never escape'))
    await expect(f.verify(connection, binding, credentials, { fresh: true })).resolves.toBeUndefined()
    expect(f.transport).toHaveBeenCalledOnce()
    f.transport.mockResolvedValueOnce({ ...identity, Trn: 'trn:iam::foreign:user/fixture' })
    expect(await f.verify(connection, binding, credentials, { fresh: true })).toBeUndefined()
    expect(f.transport).toHaveBeenCalledTimes(2)
    expect(await f.verify({ ...connection, inferenceConnectionId: undefined } as unknown as PortraitConnectionRow, binding, credentials)).toBeUndefined()
    expect(await f.verify(connection, { ...binding, providerDefinitionId: 'third-party-compatible' }, credentials)).toBeUndefined()
  })
  it('caps traversal at 200 raw keys and rejects duplicate pages instead of claiming a foreign account', async () => {
    const transport = vi.fn<ArkManagementTransport>(async (action, body) => action === 'GetCallerIdentity' ? identity : action === 'GetRawApiKey' ? { ApiKey: 'not-a-match' } : { Items: Array.from({ length: 100 }, (_, index) => ({ Id: (Number(body.PageNumber) - 1) * 100 + index + 1 })) })
    expect(await createArkInferenceOwnershipVerifier(transport)(connection, binding, credentials)).toBeUndefined()
    expect(transport.mock.calls.filter(call => call[0] === 'GetRawApiKey')).toHaveLength(200)
    expect(transport.mock.calls.filter(call => call[0] === 'ListApiKeys')).toHaveLength(3)
    const duplicate = vi.fn<ArkManagementTransport>(async action => action === 'GetCallerIdentity' ? identity : action === 'GetRawApiKey' ? { ApiKey: 'not-a-match' } : { Items: [{ Id: 1 }, { Id: 1 }] })
    expect(await createArkInferenceOwnershipVerifier(duplicate)(connection, binding, credentials)).toBeUndefined()
    expect(duplicate.mock.calls.filter(call => call[0] === 'GetRawApiKey')).toHaveLength(1)
  })
  it('bounds the whole probe to fifteen seconds even if the transport never resolves', async () => {
    vi.useFakeTimers()
    const transport = vi.fn<ArkManagementTransport>(() => new Promise(() => {})), pending = createArkInferenceOwnershipVerifier(transport)(connection, binding, credentials)
    await vi.advanceTimersByTimeAsync(15000)
    expect(await pending).toBeUndefined(); expect(transport).toHaveBeenCalledOnce()
    expect(transport.mock.calls[0]?.[3]?.aborted).toBe(true)
  })
})
