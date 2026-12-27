import { describe, expect, it } from 'vitest'
import { runDirectorRenderAudit } from '../../../test-support/runDirectorRenderAudit'

describe('real Electron WebGL2 and shipped FFmpeg director rendering', () => {
  it('renders a two-camera three-segment scene to 120 verified frames, reproduces a cold still and disposes isolated jobs', async () => {
    const { result } = await runDirectorRenderAudit()
    expect(result).toMatchObject({ keyframeResult: { cancelled: false, count: 4 }, frames: 120, cameras: 2, keySegments: 3, maxPendingFrames: 1, leakedWindows: 0, leakedListeners: 0,
      verified: { width: 1280, height: 720, fps: 24, frameCount: 120, durationSeconds: 5 },
      isolation: { applicationApi: 'undefined', legacyApi: 'undefined', node: 'undefined', process: 'undefined', renderer: 'object', canvasCount: 1 },
    })
    expect(result.deskVerified).toMatchObject({width:1280,height:720,fps:24,frameCount:144,durationSeconds:6})
    expect(new Set(Object.values(result.deskHashes)).size).toBe(5)
    expect(new Set(Object.values(result.trajectoryHashes)).size).toBe(3)
    expect(result.archiveFiles).toHaveLength(5)
    expect(result.stillHash).toBe(result.frameHashes['60'])
    expect(new Set(Object.values(result.frameHashes)).size).toBe(3)
  }, 240_000)
})
