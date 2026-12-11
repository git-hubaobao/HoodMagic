import { ipcMain } from 'electron'
import { ARK_ASSET_DRAFT_CHANNEL } from '../../shared/ipc/arkAssetDrafts'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { ArkAssetDraftService } from './ArkAssetDraftService'
import { parseArkAssetDraftRequest } from './ArkAssetDraftRequest'

export const registerArkAssetDraftIpc = (
  service: Pick<ArkAssetDraftService, 'operate'>,
  isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy,
) => {
  ipcMain.handle(ARK_ASSET_DRAFT_CHANNEL, async (event, input: unknown) => {
    if (!isTrustedRenderer(event as never)) throw new Error('ark_asset_draft_untrusted_renderer')
    try { return await service.operate(parseArkAssetDraftRequest(input)) }
    catch { throw new Error('ark_asset_draft_operation_failed') }
  })
  return { dispose: () => ipcMain.removeHandler(ARK_ASSET_DRAFT_CHANNEL) }
}
