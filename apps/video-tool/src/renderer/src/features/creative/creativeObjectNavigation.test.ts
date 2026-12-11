import { describe, expect, it } from 'vitest'
import { GenerationSourceFocusStore } from '../usage/GenerationSourceFocus'
import { CreativeChatTextRevealStore, requestCreativeNativeTargetReveal } from './CreativeNativeTargetReveal'
import { creativeLinkTarget, creativeObjectLocateRequest } from './creativeObjectNavigation'

describe('creative result native identity', () => {
  it('keeps colliding node IDs in distinct workflows through the request and native reveal', () => {
    const stores = { text: new CreativeChatTextRevealStore(), generation: new GenerationSourceFocusStore() }
    for (const suffix of ['A', 'B']) {
      const target = { kind: 'canvas_node', id: 'node-1', parentId: `workflow-${suffix}`, revision: 4 }
      const request = creativeObjectLocateRequest(target.kind, target.id, 'project', target)
      expect(request).toEqual({ type: 'locateObject', projectId: 'project', objectKind: 'canvas_node', objectId: 'node-1', parentId: `workflow-${suffix}`, revision: 4 })
      // Main supplies the authorized real owner; Renderer must retain that
      // response through the existing reveal store after selecting its task.
      const route = { id: `task-${suffix}`, targetId: request.objectId, source: { available: true as const, owner: { kind: 'canvas' as const, workspaceItemId: `task-${suffix}`, workflowId: request.parentId!, nodeId: request.objectId } } }
      requestCreativeNativeTargetReveal(route, 'canvas', stores)
      expect(stores.generation.matches(`task-${suffix}`, 'canvas', `workflow-${suffix}`)).toBe(true)
      expect(stores.generation.matches(`task-${suffix === 'A' ? 'B' : 'A'}`, 'canvas', `workflow-${suffix}`)).toBe(false)
      expect(stores.generation.snapshot()?.owner).toEqual(route.source.owner)
    }
  })

  it('uses a persisted native revision rather than the link record revision', () => {
    const target = creativeLinkTarget({ kind: 'link', id: 'link', projectId: 'project', revision: 99, createdAt: '', updatedAt: '', value: { objectKind: 'canvas_node', objectId: 'node-1', parentId: 'workflow-B', revision: 0 } })
    expect(target).toEqual({ kind: 'canvas_node', id: 'node-1', parentId: 'workflow-B', revision: 0 })
    expect(creativeObjectLocateRequest(target.kind, target.id, 'project', target)).toMatchObject({ parentId: 'workflow-B', revision: 0 })
    expect(creativeObjectLocateRequest('animation', 'old-object', 'project')).toEqual({ type: 'locateObject', projectId: 'project', objectKind: 'animation', objectId: 'old-object' })
  })
})
