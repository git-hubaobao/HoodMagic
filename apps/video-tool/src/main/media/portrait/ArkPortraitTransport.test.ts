import { describe, expect, it, vi } from 'vitest'
import { createArkPortraitTransport } from './ArkPortraitTransport'

describe('official Ark management transport', () => {
  it('signs the exact official action, body and region with AK/SK and recognizes metadata business errors', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ Result: { Id: 'asset-test' } })))
    const call = createArkPortraitTransport(fetcher, () => new Date('2026-10-28T12:34:56Z'))
    expect(await call('CreateAsset', { GroupId: 'group-1', URL: 'https://example.test/a.png', AssetType: 'Image', ProjectName: 'default' }, { accessKeyId: 'synthetic-ak', secretAccessKey: 'synthetic-sk' })).toEqual({ Id: 'asset-test' })
    const [url, request] = fetcher.mock.calls[0]!
    expect(url).toBe('https://ark.cn-beijing.volcengineapi.com/?Action=CreateAsset&Version=2024-01-01')
    expect(request!.headers).toMatchObject({ 'x-date': '20261028T123456Z', Authorization: expect.stringMatching(/^HMAC-SHA256 Credential=synthetic-ak\/20261028\/cn-beijing\/ark\/request, SignedHeaders=content-type;host;x-content-sha256;x-date, Signature=[a-f0-9]{64}$/u) })
    expect(JSON.stringify(request)).not.toContain('synthetic-sk')
    fetcher.mockResolvedValue(new Response(JSON.stringify({ ResponseMetadata: { Error: { Code: 'AccessDenied', Message: 'sensitive' } } })))
    await expect(call('GetAsset', { Id: 'asset-test' }, { accessKeyId: 'synthetic-ak', secretAccessKey: 'synthetic-sk' })).rejects.toMatchObject({ code: 'ark_portrait_AccessDenied' })
  })
  it('bounds malformed and oversized responses and does not accept redirects or retry a transport failure', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(Error('sensitive network message'))
    const call = createArkPortraitTransport(fetcher)
    await expect(call('CreateAsset', {}, { accessKeyId: 'ak', secretAccessKey: 'sk' })).rejects.toMatchObject({ code: 'ark_portrait_transport_unknown' })
    expect(fetcher).toHaveBeenCalledOnce(); expect(fetcher.mock.calls[0]![1]?.redirect).toBe('error')
    fetcher.mockResolvedValue(new Response('x'.repeat(2 * 1024 * 1024 + 1)))
    await expect(call('GetAsset', {}, { accessKeyId: 'ak', secretAccessKey: 'sk' })).rejects.toMatchObject({ code: 'ark_portrait_response_invalid' })
  })
  it('uses separate fixed official STS and key-management hosts, methods, versions and signed service scopes', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ Result: {} }))), call = createArkPortraitTransport(fetcher, () => new Date('2026-10-28T12:34:56Z'))
    await call('GetCallerIdentity', {}, { accessKeyId: 'ak', secretAccessKey: 'sk' })
    expect(fetcher.mock.calls[0]?.[0]).toBe('https://sts.volcengineapi.com/?Action=GetCallerIdentity&Version=2018-01-01')
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', headers: { Authorization: expect.stringContaining('/cn-beijing/sts/request, SignedHeaders=host;x-date,') } })
    expect(fetcher.mock.calls[0]?.[1]).not.toHaveProperty('body')
    await call('ListApiKeys', { ProjectName: 'project', Filter: { AllowAll: true }, PageNumber: 1, PageSize: 100 }, { accessKeyId: 'ak', secretAccessKey: 'sk' })
    expect(fetcher.mock.calls[1]?.[0]).toBe('https://open.volcengineapi.com/?Action=ListApiKeys&Version=2024-01-01')
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({ method: 'POST', headers: { Authorization: expect.stringContaining('/cn-beijing/ark/request,') } })
    await call('GetRawApiKey', { ProjectName: 'project', Id: 2 }, { accessKeyId: 'ak', secretAccessKey: 'sk' })
    expect(fetcher.mock.calls[2]?.[0]).toBe('https://open.volcengineapi.com/?Action=GetRawApiKey&Version=2024-01-01')
    await expect(call('GetApiKey' as never, {}, { accessKeyId: 'ak', secretAccessKey: 'sk' })).rejects.toMatchObject({ code: 'ark_portrait_action_invalid' })
    await expect(call('ListApiKeys', { ProjectName: 'project', Filter: { AllowAll: true }, PageNumber: 4, PageSize: 100 }, { accessKeyId: 'ak', secretAccessKey: 'sk' })).rejects.toMatchObject({ code: 'ark_portrait_invalid_input' })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
})
