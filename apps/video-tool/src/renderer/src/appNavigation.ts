import type { VideoTask } from '@hoodmagic/video-core'
import type { VideoToolSettings, WorkspaceItem } from '@hoodmagic/storage'



import { viewForWorkspaceItem } from './workspace/workspaceModel'

export const APP_NAVIGATION = [
  { key: 'assistant', labelKey: 'assistant' },
  { key: 'workspace', labelKey: 'board' },
  { key: 'toolbox', labelKey: 'toolbox' },
  { key: 'assets', labelKey: 'assets' },
  { key: 'templates', labelKey: 'templates' },
  { key: 'tasks', labelKey: 'tasks' },
] as const

/** Older usage links resolve to the same task workspace. */
export type ViewKey = (typeof APP_NAVIGATION)[number]['key'] | 'usage' | 'storyboard' | 'director' | 'photocraft' | 'animation' | 'videoEditing'

export const DEFAULT_VIEW: ViewKey = 'assistant'

export type RenderedView = 'tasks' | 'toolbox' | 'assistant' | 'photocraft' | 'animation' | 'canvas' | 'assets' | 'templates' | 'director' | 'storyboard' | 'videoEditing' | 'empty'

export const resolveRenderedView = (view: ViewKey, activeItem: WorkspaceItem | undefined): RenderedView => {
  if (view === 'tasks' || view === 'usage') return 'tasks'
  if (view === 'toolbox' || view === 'assistant' || view === 'photocraft' || view === 'animation' || view === 'assets' || view === 'templates' || view === 'director' || view === 'storyboard' || view === 'videoEditing') return view
  return activeItem ? viewForWorkspaceItem(activeItem.kind) : 'empty'
}

export const isActiveProviderConfigured = (
  settings: Pick<VideoToolSettings, 'activeProvider' | 'providers'> | undefined,
): boolean => {
  const activeProviderId = settings?.activeProvider
  if (!activeProviderId) return false
  const activeProvider = settings.providers?.[activeProviderId]
  return Boolean(activeProvider?.apiKey.trim() && activeProvider.baseUrl.trim())
}

const isQuickGenerateTask = (task: VideoTask): boolean => task.hidden !== true && task.origin?.kind !== 'workflow'

export const applyVisibleVideoTaskEvent = (
  tasks: readonly VideoTask[],
  event: { type: 'created' | 'updated' | 'deleted'; task: VideoTask },
): VideoTask[] => {
  if (event.type === 'deleted' || event.task.hidden) {
    return tasks.filter((task) => task.id !== event.task.id)
  }

  return tasks.some((task) => task.id === event.task.id)
    ? tasks.map((task) => (task.id === event.task.id ? event.task : task))
    : [event.task, ...tasks]
}

export const filterQuickGenerateTasks = (tasks: readonly VideoTask[], conversationId?: string): VideoTask[] =>
  tasks.filter(
    (task) => isQuickGenerateTask(task) && (conversationId === undefined || task.conversationId === conversationId),
  )

export const countQuickGenerateTasksByConversation = (tasks: readonly VideoTask[]): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const task of filterQuickGenerateTasks(tasks)) {
    if (task.conversationId) {
      counts.set(task.conversationId, (counts.get(task.conversationId) ?? 0) + 1)
    }
  }
  return counts
}

export const getQuickGenerateConversationTaskCount = (
  counts: ReadonlyMap<string, number>,
  conversationId: string,
): number => counts.get(conversationId) ?? 0
