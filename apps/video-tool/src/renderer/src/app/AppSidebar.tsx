import { ListChecks, BriefcaseBusiness, Clapperboard, ImagePlus, PanelLeftOpen, Scissors, Settings, Sparkles } from 'lucide-react'
import { DirectorCameraIcon } from '../components/DirectorCameraIcon'
import type { WorkbenchTaskPanelController } from '../components/workspace/useWorkbenchTaskPanel'
import type { AppActions } from './AppActions'
import type { AppRuntimeState } from './AppRuntimeState'
import {
  APP_NAVIGATION,
  BookOpenText,
  ChartNoAxesCombined,
  type ComponentType,
  type JSX,
  Library,
  ListVideo,
  PanelsTopLeft,
  type ViewKey,
} from './AppViewPrimitives'

const navIcons: Record<ViewKey, ComponentType<{ size?: number }>> = {
  assistant: Sparkles,
  toolbox: BriefcaseBusiness,
  animation: Clapperboard,
  photocraft: ImagePlus,
  workspace: PanelsTopLeft,
  assets: Library,
  templates: BookOpenText,
  director: DirectorCameraIcon,
  storyboard: ListVideo,
  videoEditing: Scissors,
  tasks: ListChecks,
  usage: ChartNoAxesCombined,
}

export function AppSidebar({
  runtime,
  actions,
  taskPanel,
}: Readonly<{ runtime: AppRuntimeState; actions: AppActions; taskPanel: WorkbenchTaskPanelController }>): JSX.Element {
  const { appCopy, t, settingsDialogTriggerRef, view, providerConfigured } = runtime
  const { selectNavigationView, openSettings } = actions
  const editor = (key: ViewKey) => ['storyboard', 'director', 'videoEditing', 'animation', 'photocraft'].includes(key)
  return (
    <aside className="sidebar app-navigation-rail" aria-label={t.navigation}>
      <div className="brand">
        <div aria-label={appCopy.common.brand} className="brand-mark" role="img" />
      </div>
      <nav className="nav-list">
        {APP_NAVIGATION.map((item) => {
          const Icon = navIcons[item.key]
          const workbench = item.key === 'workspace'
          const current = view === item.key || (item.key === 'toolbox' && editor(view))
          const label = appCopy.navigation[item.labelKey]
          const reopenPanel = workbench && view === 'workspace' && !taskPanel.visible
          return (
            <button
              aria-label={label}
              aria-description={reopenPanel ? t.expandTaskPanel : undefined}
              title={reopenPanel ? `${label} · ${t.expandTaskPanel}` : label}
              aria-pressed={current}
              {...(current ? { 'aria-current': 'page' as const } : {})}
              {...(workbench ? { 'aria-controls': taskPanel.id, 'aria-expanded': taskPanel.visible } : {})}
              className="nav-button"
              data-task-panel-reopen={reopenPanel || undefined}
              key={item.key}
              ref={workbench ? taskPanel.toggleRef : undefined}
              onClick={() => {
                if (reopenPanel) taskPanel.toggle()
                else selectNavigationView(item.key)
              }}
              type="button"
            >
              {reopenPanel ? <PanelLeftOpen aria-hidden="true" size={20} /> : <Icon aria-hidden="true" size={20} />}
              <span className="sr-only">{label}</span>
            </button>
          )
        })}
      </nav>
      <div className="app-navigation-footer">
        <button
          aria-label={t.settings}
          title={`${t.settings} · ${providerConfigured ? t.apiReady : t.apiMissing}`}
          className="nav-button app-settings-button"
          onClick={() => openSettings()}
          ref={settingsDialogTriggerRef}
          type="button"
        >
          <Settings aria-hidden="true" size={20} />
          <span className="sr-only">{t.settings}</span>
          <span className={`api-status-dot ${providerConfigured ? 'ready' : 'missing'}`} aria-hidden="true" />
        </button>
      </div>
    </aside>
  )
}
