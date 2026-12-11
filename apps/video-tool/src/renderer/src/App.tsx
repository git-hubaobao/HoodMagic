import type { JSX } from 'react'
import { useAppActions } from './app/AppActions'
import { useAppRuntimeState } from './app/AppRuntimeState'
import { AppView } from './app/AppView'
import { VideoOperationDialogHost } from './components/generation/VideoOperationDialog'
import { DesktopWindowFrame } from './app/DesktopWindowFrame'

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
  runWorkspaceItemDeletion,
  stageImageReferenceForCapturedChat,
} from './app/AppOperations'
export {
  type CapturedChatReferenceHandoff,
  createCapturedChatReferenceHandoff,
} from './app/CapturedChatReferenceHandoff'

export default function App(): JSX.Element {
  const runtime = useAppRuntimeState()
  const actions = useAppActions(runtime)
  return (
    <DesktopWindowFrame>
      <AppView actions={actions} runtime={runtime} />
      <VideoOperationDialogHost />
    </DesktopWindowFrame>
  )
}
