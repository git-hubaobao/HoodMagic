import { frameFixture } from '@hoodmagic/video-core/src/test-support/frameInputsFixture'
import { describe, expect, it } from 'vitest'
import { composerInputsForNode } from './canvasNodeComposerInputs'

describe('Canvas selected frame presentation', () => {
  it('does not display unselected C as a generation input and pins exact A/B artifacts', () => {
    const inputs = composerInputsForNode(frameFixture(), 'video', 'en')
    expect(inputs.map((input) => input.id)).toEqual(['edge-A', 'edge-B'])
    expect(inputs.map((input) => input.mode)).toEqual(['pinned', 'pinned'])
    expect(inputs.map((input) => input.identity)).toEqual(['artifact:A-V1:A-V1-image-2', 'artifact:B-V2:B-V2-image'])
  })
})
