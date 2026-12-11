import type { VideoPrimarySourceIdentity } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { sameVideoPrimarySourceIdentity, videoPrimarySourceIdentityKey } from './videoPrimarySourceIdentity'

describe('video source presentation identity', () => {
  it.each([
    [{ kind: 'asset', assetId: 'asset-1' }, { assetId: 'asset-1', kind: 'asset' }],
    [{ kind: 'video_task', taskId: 'task-1' }, { taskId: 'task-1', kind: 'video_task' }],
    [{ kind: 'generation_artifact', runId: 'run-1', artifactId: 'artifact-1' },
      { artifactId: 'artifact-1', kind: 'generation_artifact', runId: 'run-1' }],
  ] as [VideoPrimarySourceIdentity, VideoPrimarySourceIdentity][])('ignores key order but not source fields', (first, second) => {
    expect(sameVideoPrimarySourceIdentity(first, second)).toBe(true)
  })

  it('keeps the exact run, artifact and source kind and fails closed on malformed shapes', () => {
    const original = { kind: 'generation_artifact', runId: 'run-1', artifactId: 'artifact-1' } as const
    expect(sameVideoPrimarySourceIdentity(original, { ...original, artifactId: 'artifact-2' })).toBe(false)
    expect(sameVideoPrimarySourceIdentity(original, { ...original, runId: 'run-2' })).toBe(false)
    expect(sameVideoPrimarySourceIdentity(original, { kind: 'asset', assetId: 'artifact-1' })).toBe(false)
    expect(sameVideoPrimarySourceIdentity(undefined, undefined)).toBe(false)
    expect(videoPrimarySourceIdentityKey({ ...original, runId: '' })).toBeUndefined()
    expect(videoPrimarySourceIdentityKey({ ...original, url: 'not-an-identity' } as VideoPrimarySourceIdentity)).toBeUndefined()
  })
})
