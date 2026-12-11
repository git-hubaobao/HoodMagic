import { beforeEach, describe, expect, it } from 'vitest'
import { fixtureApi, fixtureArtifacts, fixtureControl } from './uiOptimizationFixtures'

describe('UI media-window bridge fixture identities', () => {
  beforeEach(() => {
    fixtureControl.mediaWindowIntents.length = 0
    fixtureControl.originalActions.length = 0
  })

  it('records the selected artifact and mode instead of manufacturing a main-window MediaViewer', async () => {
    const artifact = fixtureArtifacts[1]
    if (!artifact) throw new Error('Missing second-artifact fixture')
    const request = {
      workspaceItemId: 'ui-chat',
      source: { kind: 'image_artifact' as const, artifactId: artifact.id },
      initialMode: 'edit' as const,
    }
    expect(await fixtureApi.openChatMediaWindow(request)).toEqual({ sessionId: 'fixture-media-ui-image-1' })
    expect(fixtureControl.mediaWindowIntents).toEqual([request])
    expect(fixtureControl.originalActions).toEqual(['window:edit:ui-image-1'])
    expect(artifact.fileUrl).toBe('hoodmagic-image://artifact/ui-image-1')
  })

  it('rejects another project and an unregistered artifact rather than opening a replacement result', async () => {
    for (const request of [
      {
        workspaceItemId: 'another-chat',
        source: { kind: 'image_artifact' as const, artifactId: 'ui-image-0' },
        initialMode: 'preview' as const,
      },
      {
        workspaceItemId: 'ui-chat',
        source: { kind: 'image_artifact' as const, artifactId: 'missing-image' },
        initialMode: 'preview' as const,
      },
    ]) {
      await expect(fixtureApi.openChatMediaWindow(request)).rejects.toThrow('incorrect source ownership')
    }
    expect(fixtureControl.mediaWindowIntents).toEqual([])
    expect(fixtureControl.originalActions).toEqual([])
  })
})
