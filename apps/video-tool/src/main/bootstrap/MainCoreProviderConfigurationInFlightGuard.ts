import type { GenerationStore } from '../features/generation/GenerationStore'
import {
  MediaConfigurationV5ServiceError,
  type ProviderConfigurationMutationGuard,
  type ProviderConfigurationMutationReference,
  type ProviderConfigurationTaskInspection,
} from '../media/mediaConfigurationV5Contracts'
import type { ProviderConfigurationTaskReference } from '../media/ProviderConfigurationTaskReference'

type Dependencies = Readonly<{
  getGenerationStore(): Pick<GenerationStore, 'listProviderConfigurationTaskReferences'>
  listImageTaskReferences(): Promise<readonly ProviderConfigurationTaskReference[]>
  listVideoTaskReferences(): Promise<readonly ProviderConfigurationTaskReference[]>
  getRecoveryStatus?(): 'not_started' | 'completed' | 'failed'
  getActiveGenerationRunIds?(): readonly string[]
  withMutationAdmission?<T>(operation: () => Promise<T>): Promise<T>
}>

const matches = (
  reference: ProviderConfigurationMutationReference,
  task: ProviderConfigurationTaskReference,
): boolean =>
  (task.providerProfileId !== undefined && (reference.providerProfileIds ?? []).includes(task.providerProfileId)) ||
  (task.providerConnectionId !== undefined &&
    (reference.providerConnectionIds ?? []).includes(task.providerConnectionId)) ||
  (task.modelConfigId !== undefined && (reference.modelConfigIds ?? []).includes(task.modelConfigId))

const empty = (state: ProviderConfigurationTaskInspection['state']): ProviderConfigurationTaskInspection => ({
  state,
  activeTaskCount: 0,
  recoverableTaskCount: 0,
  historicalUnknownTaskIds: [],
})

/** Main-only inspection: independent of visibility, media hydration and remote calls. */
export const createMainCoreProviderConfigurationInFlightGuard = (
  dependencies: Dependencies,
): ProviderConfigurationMutationGuard => {
  const inspectMutation = async (
    reference: ProviderConfigurationMutationReference,
  ): Promise<ProviderConfigurationTaskInspection> => {
    if (
      !(
        reference.providerProfileIds?.length ||
        reference.providerConnectionIds?.length ||
        reference.modelConfigIds?.length
      )
    )
      return empty('allowed')
    const recovery = dependencies.getRecoveryStatus?.() ?? 'completed'
    if (recovery === 'not_started') return empty('recovering')
    if (recovery === 'failed') return empty('inspection_failed')
    try {
      const store = dependencies.getGenerationStore()
      if (!store.listProviderConfigurationTaskReferences) return empty('inspection_failed')
      // Inspect every source before claiming an active task: source failures are not busy.
      const [generation, images, videos] = await Promise.all([
        store.listProviderConfigurationTaskReferences(dependencies.getActiveGenerationRunIds?.() ?? []),
        dependencies.listImageTaskReferences(),
        dependencies.listVideoTaskReferences(),
      ])
      const references = [...generation, ...images, ...videos].filter((task) => matches(reference, task))
      const activeTaskCount = references.filter((task) => task.responsibility === 'active_execution').length
      const recoverableTaskCount = references.filter((task) => task.responsibility === 'recoverable_remote').length
      const historicalUnknownTaskIds = references
        .filter((task) => task.responsibility === 'historical_unknown')
        .map((task) => task.taskId)
        .sort()
      return {
        state: activeTaskCount
          ? 'active_execution'
          : recoverableTaskCount
            ? 'recoverable_remote'
            : historicalUnknownTaskIds.length
              ? 'historical_unknown'
              : 'allowed',
        activeTaskCount,
        recoverableTaskCount,
        historicalUnknownTaskIds,
      }
    } catch (error) {
      return empty(
        error instanceof Error && error.message === 'provider_configuration_recovering'
          ? 'recovering'
          : 'inspection_failed',
      )
    }
  }
  return {
    inspectMutation,
    ...(dependencies.withMutationAdmission ? { withMutationAdmission: dependencies.withMutationAdmission } : {}),
    assertMutationAllowed: async (reference) => {
      const result = await inspectMutation(reference)
      switch (result.state) {
        case 'active_execution':
          throw new MediaConfigurationV5ServiceError('provider_configuration_in_flight')
        case 'recoverable_remote':
          throw new MediaConfigurationV5ServiceError('provider_configuration_recoverable_remote')
        case 'recovering':
          throw new MediaConfigurationV5ServiceError('provider_configuration_recovering')
        case 'inspection_failed':
          throw new MediaConfigurationV5ServiceError('provider_configuration_inspection_failed')
      }
    },
  }
}
