import { expect, it, vi } from 'vitest'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { readFolderTools } from './ProjectFolderTools'

function link(objectKind: string, objectId: string, relation = 'owned', projectId = 'a') {
  return { projectId, value: { objectKind, objectId, relation } }
}

it('reads only the owned project tools and keeps versions without the runtime bindings', async () => {
  const links = [
    link('storyboard', 'book'), link('storyboard_book', 'book'), link('director', 'scene'),
    link('animation', 'movie'), link('photocraft', 'image'), link('edit_project', 'edit'),
    link('animation', 'external', 'reference'), link('animation', 'foreign', 'owned', 'b'),
    { projectId: 'a', value: { objectKind: 'animation', objectId: 'removed', relation: 'owned', unlinkedAt: 'then' } },
  ]
  const get = vi.fn(async (id: string) => ({ id, modelConfigId: 'private', source: 'original' }))
  const workbench = vi.fn(async () => ({ books: [{ document: { book: { bookId: 'book' } }, versions: [1, 2] }] }))
  const deps = {
    projects: { list: async () => links, store: { workbench }, get: async () => ({ value: { id: 'image', versions: [{ layers: ['layer'] }] } }) },
    core: { getDirectorRuntime: () => ({ scenes: { get, versions: async () => [1] } }) },
    animation: { get, versions: async () => [1], renders: async () => [] },
    editProjects: { inspectSaved: async () => ({ id: 'edit', clips: ['clip'] }) },
    photoEditor: { assertProject: vi.fn() },
  }
  const rows = await readFolderTools(deps as unknown as Parameters<typeof readFolderTools>[0], 'a')
  expect(rows.map(r => r.id)).toEqual(['book', 'scene', 'movie', 'image', 'edit'])
  expect(get.mock.calls.flat()).toEqual(['scene', 'movie'])
  expect(workbench).toHaveBeenCalledExactlyOnceWith({ type: 'captureStoryboardPortable', input: { bookIds: ['book'], includeHistory: true } })
  expect(rows[2]?.data).toEqual({ current: { id: 'movie', source: 'original' }, versions: [1], renders: [] })
  expect(rows[3]?.data).toMatchObject({ versions: [{ layers: ['layer'] }] })
})

it('uses old native attachments only with creation receipts and no conflicting owner', async () => {
  const graph = createCanvasPrimaryWorkflow('owner')
  const sources = ['own', 'foreign', 'nodeOnly']
  const get = vi.fn(async (id: string) => ({ id }))
  const deps = {
    projects: {
      list: async (kind: string, scope?: string) => kind === 'task'
        ? [{ projectId: 'a', value: { taskKind: 'canvas', phase: 'committed', workspaceItemId: 'board' } }]
        : scope ? [] : [link('animation', 'foreign', 'owned', 'b')],
      get: async () => undefined, canvasWorkflowOwnerId: async () => 'owner',
    },
    workflows: { getWorkflow: async () => ({ ...graph,
      nodes: sources.map(id => ({ id, type: 'animation_source', data: { documentId: id } })),
      appliedCanvasCommands: sources.slice(0, 2).map(id => ({
        commandId: 'toolbox-source-' + id, nodeIdentityAssignments: [{ permanentNodeId: id }],
      })),
    }) },
    animation: { get, versions: async () => [], renders: async () => [] },
  }
  const rows = await readFolderTools(deps as unknown as Parameters<typeof readFolderTools>[0], 'a')
  expect(rows.map(r => r.id)).toEqual(['own'])
  expect(get.mock.calls.flat()).toEqual(['own'])
})
