import { describe, expect, it } from 'vitest'

import { resolveArtifactDownload, resolveArtifactTransport } from './transportLocator'

describe('artifact transport locators', () => {
  it('selects only transports declared by Provider capabilities', () => {
    const input = {
      assetId: 'asset-1',
      remoteUrl: 'https://cdn.example.test/video.mp4',
      controlledFilePath: 'C:\\controlled\\video.mp4',
    }
    expect(
      resolveArtifactTransport(input, {
        acceptsAsset: true,
        acceptsUrl: true,
        acceptsFile: true,
      }),
    ).toEqual({ kind: 'asset', assetId: 'asset-1' })
    expect(
      resolveArtifactTransport(input, {
        acceptsAsset: false,
        acceptsUrl: true,
        acceptsFile: true,
      }),
    ).toEqual({ kind: 'url', url: input.remoteUrl })
    expect(
      resolveArtifactTransport(input, {
        acceptsAsset: false,
        acceptsUrl: false,
        acceptsFile: true,
      }),
    ).toEqual({ kind: 'file', path: input.controlledFilePath })
  })

  it('never treats a preview-only custom URL as Provider transport', () => {
    expect(
      resolveArtifactTransport(
        {
          remoteUrl: 'hoodmagic-image://artifact/image-1',
        },
        {
          acceptsAsset: false,
          acceptsUrl: true,
          acceptsFile: false,
        },
      ),
    ).toEqual({ kind: 'unavailable', reason: 'invalid_transport' })
  })

  it('prefers an existing local download target over a remote URL', () => {
    expect(
      resolveArtifactDownload({
        controlledFilePath: 'C:\\controlled\\video.mp4',
        remoteUrl: 'https://cdn.example.test/video.mp4',
      }),
    ).toEqual({ kind: 'file', path: 'C:\\controlled\\video.mp4' })
  })
})
