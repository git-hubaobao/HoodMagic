import { ArkAssetDraftService } from '../media/ArkAssetDraftService'
import { registerArkAssetDraftIpc } from '../media/registerArkAssetDraftIpc'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { MainCoreRuntime } from './MainCoreRuntime'

/** Separate local catalog. There is deliberately no provider transport or management credential wiring. */
export const registerArkAssetDraftServices = (
  core: MainCoreRuntime,
  isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy,
) => registerArkAssetDraftIpc(new ArkAssetDraftService({
  dataDirectory: core.getVideoToolDataDir(),
  resolveRuntimeBinding: id => core.getMediaConfigurationV5Service().resolveRuntimeBinding(id, 'video'),
  listModels: async () => {
    const catalog = await core.getMediaConfigurationV5Service().listRuntimeCatalog()
    return catalog.mediaModelConfigs.filter(model => model.adapterId === 'volcengine.seedance' &&
      model.enabled && model.runtimeReadiness.state === 'ready').map(model => ({
        id: model.id, label: model.label + ' · ' + model.providerConnectionId,
      }))
  },
}), isTrustedRenderer)
