import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { reduceCanvasOperations } from '@hoodmagic/video-core'

import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { prepareCanvasGroupColorChange, prepareCanvasGroupRename } from './useCanvasGroupNameActions'

const groupedWorkflow = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('group-name-actions', '2026-08-24T00:00:00.000Z')
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({ ...node, groupId: 'group-1' })),
    groups: [{ id: 'group-1', name: '编组 1' }],
  }
}

describe('useCanvasGroupNameActions', () => {
  it('derives one replace_groups operation without replacing member nodes', () => {
    const current = groupedWorkflow()
    const prepared = prepareCanvasGroupRename(current, 'group-1', '  产品开场镜头  ', 'zh')

    expect(prepared).toMatchObject({
      accepted: true,
      operations: [{ type: 'replace_groups', groups: [{ id: 'group-1', name: '产品开场镜头' }] }],
    })
    if (!prepared.accepted || !prepared.next) throw new Error('Expected a group-name mutation target.')
    expect(prepared.next.nodes).toEqual(current.nodes)
    expect(reduceCanvasOperations(current, prepared.operations).workflow).toEqual(prepared.next)
  })

  it('rejects invalid and missing names, while treating an unchanged name as a no-op', () => {
    const current = groupedWorkflow()

    expect(prepareCanvasGroupRename(current, 'group-1', '   ', 'zh')).toEqual({ accepted: false })
    expect(prepareCanvasGroupRename(current, 'missing', '产品镜头', 'zh')).toEqual({ accepted: false })
    expect(prepareCanvasGroupRename(current, 'group-1', '编组 1', 'zh')).toEqual({ accepted: true })
  })
})


it('persists group color through replace_groups, rename and undo/redo without replacing nodes', () => {
  const current = groupedWorkflow()
  const prepared = prepareCanvasGroupColorChange(current, 'group-1', 'purple', 'zh')
  expect(prepared.accepted).toBe(true)
  if (!prepared.accepted || !prepared.next) throw Error('Expected color mutation')
  expect(prepared.next.nodes).toBe(current.nodes)
  expect(prepared.next.edges).toBe(current.edges)
  expect(prepared.operations).toEqual([{ type: 'replace_groups', groups: [{ id: 'group-1', name: '编组 1', color: 'purple' }] }])
  expect(reduceCanvasOperations(current, prepared.operations).workflow).toEqual(prepared.next)
  const history = commitHistory(createHistory(current), prepared.next, prepared.operations)
  expect(undoHistory(history).present.groups).toEqual(current.groups)
  expect(redoHistory(undoHistory(history)).present.groups).toEqual(prepared.next.groups)
  const renamed = prepareCanvasGroupRename(prepared.next, 'group-1', 'Changed', 'en')
  expect(renamed).toMatchObject({ next: { groups: [{ id: 'group-1', name: 'Changed', color: 'purple' }] } })
  expect(prepareCanvasGroupColorChange(current, 'missing', 'blue', 'en')).toEqual({ accepted: false })
  expect(prepareCanvasGroupColorChange(current, 'group-1', 'neutral', 'en')).toEqual({ accepted: true })
})
