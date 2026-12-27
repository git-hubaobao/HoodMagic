import type { JSX } from 'react'
import { useAppActions } from './app/AppActions'
import { useAppRuntimeState } from './app/AppRuntimeState'
import { AppView } from './app/AppView'
import { VideoOperationDialogHost } from './components/generation/VideoOperationDialog'
import { DesktopWindowFrame } from './app/DesktopWindowFrame'
import { desktopDefaults } from '@hoodmagic/storage'
import { AgentSendKey } from './features/creative/agentSendKey'

export {
  type AppImageSnapshot,
  type AppImageStateCoordinator,
  type AppImageStateCoordinatorOptions,
  type AppImageStateLifecycle,
  createAppImageStateCoordinator,
  startAppImageStateLifecycle,
} from './app/AppImageState'
export {
  type AppEffectGenerationGuard,
  createAppEffectGenerationGuard,
} from './app/AppOperations'

export default function App(): JSX.Element {
  const runtime = useAppRuntimeState()
  const actions = useAppActions(runtime)
  return (
    <DesktopWindowFrame>
      <AgentSendKey.Provider value={runtime.settings?.desktopPreferences?.agentSendKey ?? desktopDefaults.agentSendKey}>
        <AppView actions={actions} runtime={runtime} />
      </AgentSendKey.Provider>
      <VideoOperationDialogHost />
    </DesktopWindowFrame>
  )
}
