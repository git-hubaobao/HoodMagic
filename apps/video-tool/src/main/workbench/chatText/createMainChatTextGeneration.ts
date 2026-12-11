import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { ChatTextGenerationDependencies } from './ChatTextGenerationService'

export function createMainChatTextGeneration(core: MainCoreRuntime, workflows: MainWorkflowRuntime): ChatTextGenerationDependencies {
  return {
    host: workflows.getGenerationRuntimeHost(), textRuntime: workflows.getTextGenerationRuntime(),
    listWorkspaceIds: async () => (await core.readVideoToolData()).workspaceItems.filter(item => item.kind === 'chat').map(item => item.id),
    listModels: async () => {
      const catalog = await core.getMediaConfigurationV5Service().listRuntimeCatalog(), models = []
      for (const model of catalog.mediaModelConfigs) {
        if (model.mediaKind !== 'text' || model.runtimeReadiness.state !== 'ready') continue
        try { await core.getMediaConfigurationV5Service().resolveRuntimeBinding(model.id, 'text'); models.push({ id: model.id, name: model.upstreamModel }) } catch { /* Disabled or stale bindings are not runnable choices. */ }
      }
      return models
    },
  }
}
