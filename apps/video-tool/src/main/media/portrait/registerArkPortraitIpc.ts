import { ipcMain } from 'electron'
import { ARK_PORTRAIT_CHANNEL, type ArkPortraitRequest } from '../../../shared/ipc/arkPortraits'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import { ArkPortraitError } from './ArkPortraitTransport'
import type { ArkPortraitService } from './ArkPortraitService'

export function registerArkPortraitIpc(service: Pick<ArkPortraitService, 'operate'>, trusted: WorkflowRuntimeSenderTrustPolicy) {
  ipcMain.handle(ARK_PORTRAIT_CHANNEL, async (event, input: unknown) => {
    if (!trusted(event as never)) return { ok: false, code: 'ark_portrait_untrusted_renderer' }
    try { return { ok: true, value: await service.operate(input as ArkPortraitRequest) } }
    catch (error) { return { ok: false, code: error instanceof ArkPortraitError ? error.code : 'ark_portrait_operation_failed' } }
  })
  return { dispose: () => ipcMain.removeHandler(ARK_PORTRAIT_CHANNEL) }
}
