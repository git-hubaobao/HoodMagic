import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { useCanvasWorkbenchPanelState } from './useCanvasWorkbenchPanelState'

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (result === undefined) throw new Error('Hook harness did not render.')
  return result
}

describe('useCanvasWorkbenchPanelState', () => {
  it('remaps Inspector, version, and asset-binding node targets after a Main identity assignment', () => {
    const panels = mountHook(() =>
      useCanvasWorkbenchPanelState({
        canvasElementRef: { current: null },
      }),
    )
    panels.openInspectorForNode('renderer-draft-image')
    panels.remapNodeIdentityAssignments([{ draftNodeId: 'renderer-draft-image', permanentNodeId: 'image-2' }])
    expect(panels.getNodeDetailsNodeId()).toBe('image-2')

    panels.openGenerationVersionsForNode('renderer-draft-image')
    panels.assetBindingTargetRef.current = {
      kind: 'video_prompt_material',
      nodeId: 'renderer-draft-image',
      serializedPromptWithPlaceholder: '[[material:pending]]',
    }
    panels.remapNodeIdentityAssignments([{ draftNodeId: 'renderer-draft-image', permanentNodeId: 'image-2' }])

    expect(panels.getGenerationVersionsNodeId()).toBe('image-2')
    expect(panels.assetBindingTargetRef.current).toEqual({
      kind: 'video_prompt_material',
      nodeId: 'image-2',
      serializedPromptWithPlaceholder: '[[material:pending]]',
    })
  })
})
