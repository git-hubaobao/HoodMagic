import type { WorkspaceItem } from '@hoodmagic/storage'
import type { CreativeProject, CreativeSnapshot, CreativeTask } from '../../../../shared/creative/contracts'

export function workbenchProjectMembership(snapshot: CreativeSnapshot | undefined, workspaceItemId: string | undefined): CreativeTask | undefined {
  const matches = snapshot?.tasks.filter(task => task.value.phase === 'committed' && task.value.workspaceItemId === workspaceItemId) ?? []
  return matches.length === 1 ? matches[0] : undefined
}

/** The same active project order as the Creative Assistant tree. */
export function workbenchClassificationProjects(snapshot: CreativeSnapshot | undefined): readonly CreativeProject[] {
  return (snapshot?.projects ?? []).filter(project => project.value.lifecycle === 'active')
}

export function preferredProjectBoard(snapshot: CreativeSnapshot, projectId: string, activeId?: string) {
  if (!workbenchClassificationProjects(snapshot).some(project => project.id === projectId)) return
  const counts = new Map<string,number>()
  for (const {value:{workspaceItemId:id}} of snapshot.tasks) counts.set(id,(counts.get(id) ?? 0) + 1)
  const boards = snapshot.tasks.filter(task => task.projectId === projectId && task.value.taskKind === 'canvas' &&
    task.value.phase === 'committed' && counts.get(task.value.workspaceItemId) === 1)
  return (boards.find(task => task.value.workspaceItemId === activeId) ?? boards[0])?.value.workspaceItemId
}

export function storyboardCanvasTargets(items: readonly WorkspaceItem[], snapshot: CreativeSnapshot | undefined, bookId?: string) {
  if (!snapshot) return []
  const links = snapshot.links.filter(link => !link.value.unlinkedAt && link.value.objectId === bookId &&
    (link.value.objectKind === 'storyboard' || link.value.objectKind === 'storyboard_book'))
  const grouped = groupWorkbenchProjectItems(items, snapshot)
  if (!links.length) return grouped.independent.filter(item => item.kind === 'canvas')
  const owners = new Set(links.filter(link => link.value.relation === 'owned' && link.value.access === 'write').map(link => link.projectId))
  if (owners.size !== 1) return []
  return grouped.projects.find(group => owners.has(group.project.id))?.items.filter(item => item.kind === 'canvas') ?? []
}

/** Join the native list by visible task ID, never by title, folder or workflow owner. */
export function groupWorkbenchProjectItems(items: readonly WorkspaceItem[], snapshot: CreativeSnapshot | undefined) {
  const projects = workbenchClassificationProjects(snapshot).map(project => ({ project, items: [] as WorkspaceItem[] }))
  const byProject = new Map(projects.map(group => [group.project.id, group.items]))
  const memberships = new Map<string, CreativeTask | null>()
  const independent: WorkspaceItem[] = [], unresolved: WorkspaceItem[] = []
  for (const task of snapshot?.tasks ?? []) {
    const id = task.value.workspaceItemId
    memberships.set(id, memberships.has(id) || task.value.phase !== 'committed' ? null : task)
  }
  for (const item of [...items].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const membership = memberships.get(item.id)
    if (!snapshot || (membership !== undefined && (!membership || membership.value.taskKind !== item.kind))) unresolved.push(item)
    else if (!membership?.projectId) independent.push(item)
    else (byProject.get(membership.projectId) ?? unresolved).push(item)
  }
  return { projects, independent, unresolved, memberships }
}
