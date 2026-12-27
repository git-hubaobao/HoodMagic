import { describe, expect, it } from 'vitest'
import { runNativeRenderAdoptionAudit } from '../../test-support/runNativeRenderAdoptionAudit'

describe('real local Director/Animation originals, native adoption and continued editing', () => {
  it('renders actual PNG and MP4 through Chromium/FFmpeg, verifies managed originals, adopts into native hosts and preserves human edits', async () => {
    const { result } = await runNativeRenderAdoptionAudit()
    expect(result.status).toBe('Passed')
    expect(result.director).toMatchObject({ imagePlaneRatio: 2, formats: ['image', 'video'], canvasAdoptions: 2, chatRejections: 2, humanSceneEditPreserved: true, humanCanvasEditPreserved: true })
    expect(result.animation).toMatchObject({ formats: ['png', 'mp4'], canvasAdoptions: 2, chatRejections: 2, storyboardAdoptions: 2, humanSourceEditPreserved: true, humanCanvasEditPreserved: true, humanStoryboardEditPreserved: true, coldSourceReopen: true })
    expect(result.leakedWindows).toBe(0); expect(result.networkCalls).toBe(0)
  }, 300000)
})
