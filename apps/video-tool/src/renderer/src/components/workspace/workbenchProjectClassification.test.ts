import type { WorkspaceItem } from '@hoodmagic/storage'
import { describe, expect, it } from 'vitest'
import type { CreativeProject, CreativeSnapshot, CreativeTask } from '../../../../shared/creative/contracts'
import { groupWorkbenchProjectItems, preferredProjectBoard, storyboardCanvasTargets, workbenchClassificationProjects, workbenchProjectMembership } from './workbenchProjectClassification'

const project = (id: string, title: string, lifecycle: 'active' | 'archived' | 'trashed' = 'active', sortOrder = 0): CreativeProject => ({ id, kind: 'project', revision: 1, createdAt: 'now', updatedAt: 'now', value: { title, lifecycle, creationMode: 'canvas', brief: '', sortOrder } })
const task = (id: string, workspaceItemId: string, projectId?: string, phase: 'committed' | 'prepared' = 'committed'): CreativeTask => ({ id, kind: 'task', revision: 7, ...(projectId ? { projectId } : {}), createdAt: 'now', updatedAt: 'now', value: { workspaceItemId, taskKind: workspaceItemId === 'chat-task' ? 'chat' : 'canvas', sortOrder: 0, operationId: id, phase } })
const snapshot = (tasks: readonly CreativeTask[] = [], projects: readonly CreativeProject[] = []): CreativeSnapshot => ({ projects, tasks, sessions: [], documents: [], work: [], links: [], events: [], lastSequence: 0 })
const items = [
  { id: 'canvas-task', workflowOwnerId: 'different-graph-owner', kind: 'canvas', title: 'Canvas', folderId: 'legacy-folder', sortOrder: 0, createdAt: 'now', updatedAt: 'now' },
  { id: 'chat-task', kind: 'chat', title: 'Chat', taskIds: [], sortOrder: 1, createdAt: 'now', updatedAt: 'now' },
  { id: 'standalone', kind: 'canvas', title: 'Independent', workflowOwnerId: 'standalone', sortOrder: 2, createdAt: 'now', updatedAt: 'now' },
] satisfies WorkspaceItem[]

describe('workbench project tree projection', () => {
  it('opens the selected folder’s active or first board and isolates storyboard targets by owner', () => {
    const state = snapshot([
      task('a','canvas-task','A'), task('b','standalone','B'), task('c','third','A'),
    ], [project('A','Same title'),project('B','Same title')])
    expect(preferredProjectBoard(state,'A','standalone')).toBe('canvas-task')
    expect(preferredProjectBoard(state,'A','third')).toBe('third')
    expect(preferredProjectBoard(state,'B','canvas-task')).toBe('standalone')
    expect(preferredProjectBoard(state,'unknown','canvas-task')).toBeUndefined()
    const owned = { ...state.tasks[0]!, kind:'link' as const, value:{objectKind:'storyboard',objectId:'book',relation:'owned',access:'write'} }
    const reference = { ...owned, projectId:'B',value:{...owned.value,relation:'reference',access:'read'} }
    expect(storyboardCanvasTargets(items,{...state,links:[owned,reference]},'book')).toEqual([items[0]])
    expect(storyboardCanvasTargets(items,{...state,links:[reference]},'book')).toEqual([])
    expect(storyboardCanvasTargets(items,{...state,links:[owned,{...owned,projectId:'B'}]},'book')).toEqual([])
  })
  it('groups by committed visible task ID, preserving project order and excluding duplicate local rows', () => {
    const state = snapshot([
      task('link-a', 'canvas-task', 'project-a'), task('link-b', 'chat-task', 'project-b'),
      task('not-native', 'different-graph-owner', 'project-b'),
    ], [project('project-b', 'Same title', 'active', 1), project('project-a', 'Same title', 'active', 2), project('empty', 'Empty', 'active', 3)])
    const before = structuredClone({ items, state })
    const grouped = groupWorkbenchProjectItems(items, state)
    expect(grouped.projects.map(group => [group.project.id, group.items.map(item => item.id)])).toEqual([
      ['project-b', ['chat-task']], ['project-a', ['canvas-task']], ['empty', []],
    ])
    expect(grouped.independent.map(item => item.id)).toEqual(['standalone'])
    expect(grouped.unresolved).toEqual([])
    expect(workbenchProjectMembership(state, 'canvas-task')).toMatchObject({ id: 'link-a', revision: 7, projectId: 'project-a' })
    expect({ items, state }).toEqual(before)
  })
  it('keeps unavailable and ambiguous tasks visible without classifying them as independent', () => {
    const state = snapshot([
      task('a', 'canvas-task', 'archived'), task('b', 'chat-task', 'missing'), task('c', 'chat-task', 'archived'),
      task('d', 'standalone', 'missing', 'prepared'),
    ], [project('archived', 'Archived', 'archived'), project('trash', 'Trash', 'trashed')])
    expect(workbenchClassificationProjects(state)).toEqual([])
    for (const stateToRead of [state, undefined]) {
      const grouped = groupWorkbenchProjectItems(items, stateToRead)
      expect(grouped.independent).toEqual([])
      expect(grouped.unresolved).toEqual(items)
    }
    expect(workbenchProjectMembership(state, 'chat-task')).toBeUndefined()
    expect(workbenchProjectMembership(state, 'standalone')).toBeUndefined()
  })
})
