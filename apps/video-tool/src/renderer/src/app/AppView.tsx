import { useDesktopCommands } from './useDesktopCommands'
import { useProjectFileSave } from './useProjectFileSave'
import type { JSX } from 'react'
import { useWorkbenchTaskPanel } from '../components/workspace/useWorkbenchTaskPanel'
import type { AppActions } from './AppActions'
import { AppOverlays } from './AppOverlays'
import type { AppRuntimeState } from './AppRuntimeState'
import { AppSidebar } from './AppSidebar'
import { AppWorkspace } from './AppWorkspace'
import { UserPreferenceContext } from './UserPreferenceContext'
import './app-layout.css'

export function AppView({
  runtime,
  actions,
}: Readonly<{ runtime: AppRuntimeState; actions: AppActions }>): JSX.Element {
  useProjectFileSave(runtime)
  const taskPanel = useWorkbenchTaskPanel(runtime.view, runtime.settings?.desktopPreferences?.rememberPanels)
  useDesktopCommands(runtime, actions)
  if (!runtime.bridgeReady || !runtime.api) {
    return (
      <main className="bridge-missing">
        <div>
          <h1>{runtime.appCopy.common.brand}</h1>
          <p>{runtime.t.preloadMissing}</p>
        </div>
      </main>
    )
  }
  return (
    <UserPreferenceContext.Provider value={actions}>
      <div className="app-shell app-layout">
        <AppSidebar actions={actions} runtime={runtime} taskPanel={taskPanel} />
        <AppWorkspace actions={actions} runtime={runtime} taskPanel={taskPanel} />
        <AppOverlays actions={actions} runtime={runtime} />
      </div>
    </UserPreferenceContext.Provider>
  )
}
