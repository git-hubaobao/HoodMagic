import { createHash, randomUUID } from 'node:crypto'
import type { ArkAssetDraftDto, ArkAssetDraftRequest, ArkAssetDraftSnapshot } from '../../shared/ipc/arkAssetDrafts'
import { ArkAssetDraftStore, type ArkAssetDraftCatalog } from './ArkAssetDraftStore'
import { arkDraftText, parseArkAssetDraftRequest } from './ArkAssetDraftRequest'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Contracts'

export const ARK_DRAFT_MODELS = [
  'doubao-seedance-2-0-260128',
  'doubao-seedance-2-0-fast-260128',
  'doubao-seedance-2-0-mini-260615',
] as const

/** Cache isolation only, not evidence that the inference key owns an asset. */
export const arkAssetDraftBinding = (binding: MainOnlyResolvedProviderRuntimeBinding) => {
  if (binding.providerDefinitionId !== 'volcengine' || binding.adapterId !== 'volcengine.seedance' ||
      binding.mediaKind !== 'video' || binding.contractVersion !== 1 ||
      !ARK_DRAFT_MODELS.some(model => model === binding.upstreamModel) ||
      !['endpoint.volcengine-ark.v1', 'endpoint.volcengine-seedance-url.v1'].includes(binding.endpointSchemaId))
    throw new Error('ark_asset_draft_connection_unavailable')
  const raw = binding.transport?.endpoint ?? binding.endpointConfig.baseUrl ??
    (binding.endpointSchemaId === 'endpoint.volcengine-ark.v1' && binding.endpointConfig.region === 'cn-beijing'
      ? 'https://ark.cn-beijing.volces.com/api/v3' : '')
  let root: URL
  try { root = new URL(String(raw)) } catch { throw new Error('ark_asset_draft_connection_unavailable') }
  if (root.protocol !== 'https:' || root.hostname !== 'ark.cn-beijing.volces.com' || root.port ||
      root.username || root.password || root.search || root.hash ||
      !['/', '/api/v3', '/api/v3/'].includes(root.pathname))
    throw new Error('ark_asset_draft_connection_unavailable')
  const credentials = Object.entries(binding.credentials).sort(([a], [b]) => a.localeCompare(b))
  if (!binding.credentials.apiKey || credentials.some(([, value]) => !value.trim() || /[\r\n]/u.test(value)))
    throw new Error('ark_asset_draft_connection_unavailable')
  const connectionId = arkDraftText(binding.providerConnectionId)
  const scope = createHash('sha256').update(JSON.stringify([
    'ark-local-draft.v1', connectionId, binding.providerProfileId,
    'https://ark.cn-beijing.volces.com/api/v3', binding.credentialBindingId ?? null,
    credentials, Object.entries(binding.transport?.headers ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  ])).digest('hex')
  return { connectionId, scope }
}

/** No network client or verifier is accepted here. Local declarations are never executable. */
export class ArkAssetDraftService {
  private readonly store: ArkAssetDraftStore
  constructor(private readonly options: {
    dataDirectory: string
    resolveRuntimeBinding(id: string): Promise<MainOnlyResolvedProviderRuntimeBinding>
    listModels(): Promise<readonly Readonly<{ id: string; label: string }>[]>
  }) { this.store = new ArkAssetDraftStore(options.dataDirectory) }

  private async models() {
    const output: { id: string; label: string }[] = []
    for (const model of await this.options.listModels()) {
      try {
        arkAssetDraftBinding(await this.options.resolveRuntimeBinding(model.id))
        output.push({ id: arkDraftText(model.id), label: arkDraftText(model.label, 512) })
      } catch { /* Unconfigured, foreign, retired or relay models are not offered. */ }
    }
    return output
  }
  private project(catalog: ArkAssetDraftCatalog, modelConfigId: string, models: ArkAssetDraftSnapshot['models']): ArkAssetDraftSnapshot {
    const drafts: ArkAssetDraftDto[] = catalog.rows.filter(row => row.modelConfigId === modelConfigId).map(row => ({
      draftId: row.draftId, label: row.label, assetUri: row.assetUri, mediaKind: row.mediaKind,
      status: row.stale ? 'stale' : 'unverified',
      reason: row.stale ? 'account_changed' : 'official_verifier_unavailable',
      executionEligible: false,
    }))
    const selected = catalog.selected[modelConfigId]
    return { models, drafts, selectedDraftId: selected && drafts.some(row => row.draftId === selected && row.status !== 'stale') ? selected : null }
  }
  async operate(input: ArkAssetDraftRequest): Promise<ArkAssetDraftSnapshot> {
    const request = parseArkAssetDraftRequest(input)
    const result = await this.store.transact(async catalog => {
      const models = await this.models()
      // Keep unavailable model records removable without fabricating a usable account.
      for (const row of catalog.rows) {
        if (!models.some(model => model.id === row.modelConfigId))
          models.push({ id: row.modelConfigId, label: 'Saved local drafts · ' + row.modelConfigId })
      }
      if (request.operation === 'availableModels') return { models, drafts: [], selectedDraftId: null }
      let binding: ReturnType<typeof arkAssetDraftBinding> | undefined
      try { binding = arkAssetDraftBinding(await this.options.resolveRuntimeBinding(request.modelConfigId)) } catch { /* Invalidate below. */ }
      for (const row of catalog.rows.filter(row => row.modelConfigId === request.modelConfigId)) {
        if (!binding || row.connectionId !== binding.connectionId || row.scope !== binding.scope) row.stale = true
        if (row.stale && catalog.selected[request.modelConfigId] === row.draftId) delete catalog.selected[request.modelConfigId]
      }
      try {
      if (request.operation === 'list') return this.project(catalog, request.modelConfigId, models)
      if (request.operation === 'removeLocal') {
        const row = catalog.rows.find(row => row.draftId === request.draftId && row.modelConfigId === request.modelConfigId)
        if (!row) throw new Error('ark_asset_draft_not_found')
        catalog.rows = catalog.rows.filter(item => item.draftId !== row.draftId)
        if (catalog.selected[request.modelConfigId] === row.draftId) delete catalog.selected[request.modelConfigId]
        return this.project(catalog, request.modelConfigId, models)
      }
      if (request.operation === 'selectLocal' && request.draftId === null) {
        delete catalog.selected[request.modelConfigId]
        return this.project(catalog, request.modelConfigId, models)
      }
      if (!binding) throw new Error('ark_asset_draft_connection_unavailable')
      if (request.operation === 'addLocal') {
        const existing = catalog.rows.find(row => row.modelConfigId === request.modelConfigId && row.scope === binding.scope &&
          row.assetUri === request.assetUri && !row.stale)
        if (existing && existing.mediaKind !== request.mediaKind) throw new Error('ark_asset_draft_kind_conflict')
        if (!existing) {
          if (catalog.rows.length >= 2000) throw new Error('ark_asset_draft_catalog_full')
          catalog.rows.push({
            draftId: 'ark-draft-' + randomUUID(), modelConfigId: request.modelConfigId,
            connectionId: binding.connectionId, scope: binding.scope, label: request.label,
            assetUri: request.assetUri, mediaKind: request.mediaKind, stale: false,
          })
        }
      } else {
        const row = catalog.rows.find(row => row.draftId === request.draftId && row.modelConfigId === request.modelConfigId)
        if (!row || row.stale || row.scope !== binding.scope || row.connectionId !== binding.connectionId)
          throw new Error('ark_asset_draft_stale')
        // This selection is a Settings note, not a generation reference.
        catalog.selected[request.modelConfigId] = row.draftId
      }
      return this.project(catalog, request.modelConfigId, models)
      } catch (error) {
        // Save any observed scope invalidation even when the requested selection is rejected.
        return error instanceof Error ? error : new Error('ark_asset_draft_operation_failed')
      }
    })
    if (result instanceof Error) throw result
    return result
  }
}
