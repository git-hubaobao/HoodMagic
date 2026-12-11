import { ARK_ASSET_DRAFT_CHANNEL, type ArkAssetDraftApi } from '../shared/ipc/arkAssetDrafts'

/** A single local-note channel; no arbitrary invoke or provider credentials cross the bridge. */
export const createArkAssetDraftApi = (ipc: { invoke(channel: string, request: unknown): Promise<unknown> }): ArkAssetDraftApi => ({
  arkAssetDraftOperation: request => ipc.invoke(ARK_ASSET_DRAFT_CHANNEL, request) as ReturnType<ArkAssetDraftApi['arkAssetDraftOperation']>,
})
