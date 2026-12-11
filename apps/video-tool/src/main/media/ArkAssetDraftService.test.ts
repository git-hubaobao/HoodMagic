import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ArkAssetDraftRequest } from '../../shared/ipc/arkAssetDrafts'
import { ARK_DRAFT_MODELS, ArkAssetDraftService, arkAssetDraftBinding } from './ArkAssetDraftService'
import { ArkAssetDraftStore } from './ArkAssetDraftStore'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Contracts'

const folders: string[] = []
afterEach(async () => { await Promise.all(folders.splice(0).map(path => rm(path, { recursive: true, force: true }))) })
const binding = (patch: Partial<MainOnlyResolvedProviderRuntimeBinding> = {}): MainOnlyResolvedProviderRuntimeBinding => ({
  credentialBindingId: 'synthetic-credential-v1', providerDefinitionId: 'volcengine',
  modelConfigId: 'model', providerProfileId: 'profile', providerConnectionId: 'connection',
  adapterId: 'volcengine.seedance', contractVersion: 1, mediaKind: 'video',
  upstreamModel: ARK_DRAFT_MODELS[0], endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
  endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
  credentials: { apiKey: 'test-synthetic-only-not-a-real-key' },
  capabilitySchemaId: 'capability.volcengine.seedance.v1', capabilityValues: {},
  ...patch,
})
const add = (patch: Partial<Extract<ArkAssetDraftRequest, { operation: 'addLocal' }>> = {}): ArkAssetDraftRequest => ({
  operation: 'addLocal', modelConfigId: 'model', label: 'Local declaration',
  assetUri: 'asset://asset-fixture-1', mediaKind: 'image', ...patch,
})
async function fixture() {
  const base = join(process.cwd(), 'tmp')
  await mkdir(base, { recursive: true })
  const directory = await mkdtemp(join(base, 'ark-draft-'))
  folders.push(directory)
  let current: MainOnlyResolvedProviderRuntimeBinding | null = binding()
  const resolve = vi.fn(async (id: string) => {
    if (!current) throw new Error('synthetic unavailable')
    return { ...current, modelConfigId: id }
  })
  const options = { dataDirectory: directory, resolveRuntimeBinding: resolve, listModels: async () => [{ id: 'model', label: 'Synthetic model' }] }
  return { directory, resolve, service: new ArkAssetDraftService(options), restart: () => new ArkAssetDraftService(options),
    set: (next: MainOnlyResolvedProviderRuntimeBinding | null) => { current = next } }
}
describe('Ark local declaration boundary', () => {
  it('reads an empty catalog without writing a file or creating provider resources', async () => {
    const f = await fixture()
    expect(await f.service.operate({ operation: 'availableModels' })).toEqual({
      models: [{ id: 'model', label: 'Synthetic model' }], drafts: [], selectedDraftId: null,
    })
    expect(await readdir(f.directory)).toEqual([])
  })
  it.each(ARK_DRAFT_MODELS)('permits only the reviewed exact 2.0 model %s for local notes', model => {
    expect(arkAssetDraftBinding(binding({ upstreamModel: model })).scope).toMatch(/^[a-f0-9]{64}$/u)
  })
  it.each([
    { upstreamModel: 'doubao-seedance-2-5-260628' }, { upstreamModel: 'seedance-2' },
    { providerDefinitionId: 'third-party-compatible' }, { adapterId: 'moyu.video' },
    { endpointConfig: { baseUrl: 'https://relay.invalid/api/v3' } },
    { endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/assets' } },
    { endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3?key=unsafe' } },
    { endpointConfig: { baseUrl: 'https://name@ark.cn-beijing.volces.com/api/v3' } },
    { mediaKind: 'audio' },
  ] as Partial<MainOnlyResolvedProviderRuntimeBinding>[])('rejects foreign or inexact binding %#', patch => {
    expect(() => arkAssetDraftBinding(binding(patch))).toThrow('ark_asset_draft_connection_unavailable')
  })
  it.each(['image', 'video', 'audio'] as const)('persists %s notes and local selection without authority or secrets', async mediaKind => {
    const f = await fixture()
    const first = await f.service.operate(add({ mediaKind }))
    const id = first.drafts[0]!.draftId
    expect(first.selectedDraftId).toBeNull()
    const selected = await f.service.operate({ operation: 'selectLocal', modelConfigId: 'model', draftId: id })
    expect(selected.drafts[0]).toEqual({
      draftId: id, label: 'Local declaration', assetUri: 'asset://asset-fixture-1', mediaKind,
      status: 'unverified', reason: 'official_verifier_unavailable', executionEligible: false,
    })
    expect((await f.restart().operate({ operation: 'list', modelConfigId: 'model' })).selectedDraftId).toBe(id)
    const saved = await readFile(join(f.directory, 'ark-asset-drafts.json'), 'utf8')
    expect(saved).not.toContain('test-synthetic-only-not-a-real-key')
    expect(saved).not.toContain('synthetic-credential-v1')
    expect(JSON.stringify(selected)).not.toContain('scope')
    expect(JSON.stringify(selected)).not.toContain('credential')
    expect(await readdir(f.directory)).toEqual(['ark-asset-drafts.json'])
  })
  it('deduplicates concurrent repeated local adds and rejects conflicting kinds', async () => {
    const f = await fixture()
    const result = await Promise.all([f.service.operate(add()), f.service.operate(add())])
    expect(result[0]!.drafts[0]!.draftId).toBe(result[1]!.drafts[0]!.draftId)
    expect(result[1]!.drafts).toHaveLength(1)
    await expect(f.service.operate(add({ mediaKind: 'video' }))).rejects.toThrow('kind_conflict')
    expect((await f.service.operate({ operation: 'list', modelConfigId: 'model' })).drafts).toHaveLength(1)
  })
  it.each([
    'https://example.invalid/image.png', 'ASSET://asset-id', 'asset://', 'asset://../x',
    'asset://asset/a', 'asset://asset?key=x', 'asset://asset#hash', 'asset://asset%2fsecret',
    'asset://asset id', 'asset://asset\nsecret',
  ])('rejects noncanonical URI %s without creating a catalog', async assetUri => {
    const f = await fixture()
    await expect(f.service.operate(add({ assetUri }))).rejects.toThrow('ark_asset_draft_invalid')
    expect(await readdir(f.directory)).toEqual([])
  })
  it.each(['verified', 'ownership', 'consent', 'executionEligible', 'scope', 'apiKey', 'receipt', 'status'])(
    'rejects renderer-injected authority field %s', async field => {
      const f = await fixture()
      await expect(f.service.operate({ ...add(), [field]: true } as ArkAssetDraftRequest)).rejects.toThrow('ark_asset_draft_invalid')
      expect(await readdir(f.directory)).toEqual([])
    })
  it.each([
    { credentials: { apiKey: 'test-synthetic-rotated-key' } },
    { credentialBindingId: 'synthetic-credential-replaced-same-key' },
    { providerConnectionId: 'other-connection' },
    { endpointConfig: { baseUrl: 'https://relay.invalid/api/v3' } },
  ] as Partial<MainOnlyResolvedProviderRuntimeBinding>[])('durably invalidates rejected selection after rotation %#', async patch => {
    const f = await fixture()
    const id = (await f.service.operate(add())).drafts[0]!.draftId
    await f.service.operate({ operation: 'selectLocal', modelConfigId: 'model', draftId: id })
    f.set(binding(patch))
    await expect(f.service.operate({ operation: 'selectLocal', modelConfigId: 'model', draftId: id })).rejects.toThrow()
    f.set(binding())
    const restored = await f.restart().operate({ operation: 'list', modelConfigId: 'model' })
    expect(restored.selectedDraftId).toBeNull()
    expect(restored.drafts[0]).toMatchObject({ status: 'stale', executionEligible: false })
  })
  it('keeps missing-account drafts removable locally and clears saved selection', async () => {
    const f = await fixture()
    const id = (await f.service.operate(add())).drafts[0]!.draftId
    await f.service.operate({ operation: 'selectLocal', modelConfigId: 'model', draftId: id })
    f.set(null)
    const stale = await f.service.operate({ operation: 'list', modelConfigId: 'model' })
    expect(stale).toMatchObject({ selectedDraftId: null, drafts: [{ status: 'stale' }] })
    expect((await f.service.operate({ operation: 'removeLocal', modelConfigId: 'model', draftId: id })).drafts).toEqual([])
    expect((await f.restart().operate({ operation: 'list', modelConfigId: 'model' })).drafts).toEqual([])
  })
  it('never selects or deletes another model note by a copied opaque ID', async () => {
    const f = await fixture()
    const id = (await f.service.operate(add())).drafts[0]!.draftId
    for (const operation of ['selectLocal', 'removeLocal'] as const)
      await expect(f.service.operate({ operation, modelConfigId: 'foreign', draftId: id })).rejects.toThrow()
    expect((await f.service.operate({ operation: 'list', modelConfigId: 'model' })).drafts).toHaveLength(1)
  })
  it('does not revive authority when a copied local catalog contains fake provider receipt flags', async () => {
    const f = await fixture()
    await f.service.operate(add())
    const path = join(f.directory, 'ark-asset-drafts.json')
    const saved = JSON.parse(await readFile(path, 'utf8'))
    saved.rows[0].verified = true
    saved.rows[0].executionEligible = true
    await writeFile(path, JSON.stringify(saved), 'utf8')
    await expect(f.restart().operate({ operation: 'list', modelConfigId: 'model' })).rejects.toThrow('storage_invalid')
  })
  it('never writes to a preexisting predictable temporary path', async () => {
    const f = await fixture()
    const temporary = join(f.directory, 'ark-asset-drafts.json.tmp')
    await writeFile(temporary, 'unrelated temporary sentinel', 'utf8')
    await f.service.operate(add())
    expect(await readFile(temporary, 'utf8')).toBe('unrelated temporary sentinel')
    expect((await readdir(f.directory)).sort()).toEqual(['ark-asset-drafts.json', 'ark-asset-drafts.json.tmp'])
  })
  it('rejects oversized UTF-8 persistence without replacing the prior readable catalog', async () => {
    const f = await fixture()
    await f.service.operate(add())
    const path = join(f.directory, 'ark-asset-drafts.json'), previous = await readFile(path, 'utf8')
    const store = new ArkAssetDraftStore(f.directory)
    await expect(store.transact(async catalog => {
      const row = catalog.rows[0]!
      catalog.rows = Array.from({ length: 2000 }, (_, i) => ({
        ...row, draftId: 'ark-draft-' + String(i).padStart(36, '0'), label: '界'.repeat(120),
        modelConfigId: 'm'.repeat(256), connectionId: 'c'.repeat(256), assetUri: 'asset://' + 'a'.repeat(240),
      }))
      return null
    })).rejects.toThrow('catalog_full')
    expect(await readFile(path, 'utf8')).toBe(previous)
    expect((await f.restart().operate({ operation: 'list', modelConfigId: 'model' })).drafts).toHaveLength(1)
    expect(await readdir(f.directory)).toEqual(['ark-asset-drafts.json'])
  })
})
