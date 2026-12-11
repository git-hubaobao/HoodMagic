import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceItem } from '@hoodmagic/storage'

import { CanvasTargetPicker, eligibleCanvasTargets } from './CanvasTargetPicker'

const items: WorkspaceItem[] = [
  { id: 'chat-1', kind: 'chat', title: 'Chat', createdAt: 'x', updatedAt: 'x', sortOrder: 0, taskIds: [] },
  {
    id: 'canvas-b',
    kind: 'canvas',
    title: 'Canvas B',
    createdAt: 'x',
    updatedAt: 'x',
    sortOrder: 1,
    workflowOwnerId: 'canvas-b',
  },
  {
    id: 'canvas-a',
    kind: 'canvas',
    title: 'Canvas A',
    createdAt: 'x',
    updatedAt: 'x',
    sortOrder: 2,
    workflowOwnerId: 'canvas-a',
  },
]

describe('CanvasTargetPicker', () => {
  it('filters Canvas targets in session order and never preselects one', () => {
    expect(eligibleCanvasTargets(items)).toEqual([items[1], items[2]])
    const markup = renderToStaticMarkup(
      <CanvasTargetPicker
        language="en"
        open
        workspaceItems={items}
        busy={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn(async () => undefined)}
      />,
    )
    expect(markup).toContain('Choose a Canvas')
    expect(markup).toContain('Canvas B')
    expect(markup).toContain('Canvas A')
    expect(markup).not.toContain('checked=""')
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Confirm<\/button>/u)
  })
})
