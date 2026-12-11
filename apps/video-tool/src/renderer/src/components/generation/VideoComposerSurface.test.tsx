import { Children, isValidElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { SharedOperationDraft } from './SharedOperationDraft'
import { VideoComposerSurface } from './VideoComposerSurface'

const draft: SharedOperationDraft = {
  prompt: '标签前的文字，标签之间的文字，末尾文字',
  modelConfigId: 'model',
  duration: 5,
  resolution: '720p',
  outputFormat: 'mp4',
  direction: 'forward',
}
const choice = { label: 'Model', value: 'model', options: [], onChange: () => {} }

describe('video operation continuous prompt host', () => {
  it('uses exactly one prompt editor for edit, including a zero-frame draft', () => {
    const tree = VideoComposerSurface({
      draft,
      operation: 'edit',
      onChange: () => {},
      onChooseSource: () => {},
      capabilities: { durationMin: 1, durationMax: 10 },
      model: choice,
      mode: choice,
    })
    const editors = Children.toArray(tree.props.prompt.props.children).filter(isValidElement)
    expect(editors).toHaveLength(1)
    expect(editors[0]?.type).toHaveProperty('render')
    expect(editors[0]?.props).toMatchObject({ value: draft.prompt, bindings: [] })
  })
})
