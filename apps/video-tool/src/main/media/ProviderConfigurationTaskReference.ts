import { type GenerationRun, isTerminalGenerationRun } from '@hoodmagic/generation-core'

/** Main-only, side-effect-free task occupancy projection. Never sent to Renderer. */
export type ProviderConfigurationTaskReference = Readonly<{
  taskId: string
  providerProfileId?: string | undefined
  providerConnectionId?: string | undefined
  modelConfigId?: string | undefined
  responsibility: 'active_execution' | 'recoverable_remote' | 'historical_unknown' | 'none'
}>

export const generationConfigurationTaskReference = (
  run: GenerationRun,
  localExecutionActive = false,
): ProviderConfigurationTaskReference => {
  const snapshot = run.configurationSnapshot as Readonly<Record<string, unknown>>
  const text = (value: unknown) =>
    typeof value === 'string' && value.trim() === value && value.length > 0 ? value : undefined
  return {
    taskId: run.id,
    providerProfileId: text(snapshot.providerProfileId),
    providerConnectionId: text(snapshot.providerConnectionId) ?? text(run.providerBinding?.accountScope),
    modelConfigId: text(snapshot.modelConfigId),
    responsibility: localExecutionActive
      ? 'active_execution'
      : isTerminalGenerationRun(run)
        ? 'none'
        : run.status === 'submission_unknown'
          ? 'recoverable_remote'
          : 'active_execution',
  }
}
