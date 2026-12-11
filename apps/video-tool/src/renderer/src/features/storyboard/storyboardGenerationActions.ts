import type { StoryboardGenerationView } from '../../../../shared/workbench/storyboardContracts'

const activeStates = new Set(['preparing', 'queued', 'running'])

export function storyboardGenerationActions(view: StoryboardGenerationView | undefined) {
  if (!view) return { localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false }
  return view.execution ?? {
    localActive: activeStates.has(view.state),
    canCancel: Boolean(view.runId) && activeStates.has(view.state),
    canRecoverLocal: view.recoveryAvailable === true,
    canQueryProvider: false,
  }
}
