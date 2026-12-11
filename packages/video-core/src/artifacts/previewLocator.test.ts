import { describe, expect, it } from 'vitest'

import { resolveArtifactPreview } from './previewLocator'

describe('resolveArtifactPreview', () => {
  it.each([
    `hoodmagic-image://workbench/${'a'.repeat(64)}.png`,
    `hoodmagic-media://workbench/${'b'.repeat(64)}.mp4`,
    `hoodmagic-media://workbench/${'c'.repeat(64)}.wav`,
  ])('keeps a managed original locator unchanged: %s', (localUrl) => {
    expect(resolveArtifactPreview({ localUrl })).toEqual({ kind: 'url', url: localUrl, source: 'local' })
  })

  it.each([
    `hoodmagic-image://workbench/${'a'.repeat(64)}.html`,
    `hoodmagic-image://workbench/${'a'.repeat(64)}.mp4`,
    `hoodmagic-media://workbench/${'a'.repeat(64)}.png`,
    `hoodmagic-media://workbench/${'A'.repeat(64)}.mp4`,
    `hoodmagic-media://workbench/${'a'.repeat(64)}.mp4?path=outside`,
    `hoodmagic-media://workbench/${'a'.repeat(64)}.wav#fragment`,
    `hoodmagic-media://workbench:123/${'a'.repeat(64)}.wav`,
    `hoodmagic-media://workbench/${'a'.repeat(64)}.mp4/extra`,
    'hoodmagic-media://workbench/arbitrary-path.mp4',
  ])('does not widen managed preview access to arbitrary content: %s', (localUrl) => {
    expect(resolveArtifactPreview({ localUrl })).toEqual({ kind: 'unavailable', reason: 'unsupported_scheme' })
  })

  it('uses controlled local and cache locators before remote output and snapshots', () => {
    const complete = {
      localUrl: 'hoodmagic-media://artifact/run-1',
      cacheUrl: 'hoodmagic-media://cache/run-1',
      remoteUrl: 'https://cdn.example.test/run-1.mp4?signature=keep',
      snapshotUrl: 'hoodmagic-image://artifact/snapshot-1',
    } as const
    expect(resolveArtifactPreview(complete)).toEqual({
      kind: 'url',
      url: complete.localUrl,
      source: 'local',
    })
    const { localUrl: _localUrl, ...withoutLocal } = complete
    expect(resolveArtifactPreview(withoutLocal)).toEqual({
      kind: 'url',
      url: complete.cacheUrl,
      source: 'cache',
    })
    const { cacheUrl: _cacheUrl, ...remoteAndSnapshot } = withoutLocal
    expect(resolveArtifactPreview(remoteAndSnapshot)).toEqual({
      kind: 'url',
      url: complete.remoteUrl,
      source: 'remote',
    })
  })

  it('accepts the V2 content-addressed image locator without widening media hosts', () => {
    const contentHash = 'a'.repeat(64)
    const imageLocator = `hoodmagic-image://generation-content/${contentHash}`

    expect(resolveArtifactPreview({ localUrl: imageLocator })).toEqual({
      kind: 'url',
      url: imageLocator,
      source: 'local',
    })
    expect(
      resolveArtifactPreview({
        localUrl: `hoodmagic-media://generation-content/${contentHash}`,
      }),
    ).toEqual({
      kind: 'unavailable',
      reason: 'unsupported_scheme',
    })
  })

  it('uses an immutable snapshot when the live artifact is not available', () => {
    expect(
      resolveArtifactPreview({
        snapshotUrl: 'hoodmagic-image://artifact/image-output-1',
      }),
    ).toEqual({
      kind: 'url',
      url: 'hoodmagic-image://artifact/image-output-1',
      source: 'snapshot',
    })
  })

  it('does not use an expired remote URL when a controlled local copy exists', () => {
    expect(
      resolveArtifactPreview({
        localUrl: 'hoodmagic-media://artifact/video-1',
        remoteUrl: 'https://cdn.example.test/expired.mp4',
        remoteAvailable: false,
      }),
    ).toMatchObject({ kind: 'url', source: 'local' })
  })

  it('preserves signed remote queries while normalizing host and default port', () => {
    expect(
      resolveArtifactPreview({
        remoteUrl: 'HTTPS://CDN.EXAMPLE.TEST:443/a%20b.mp4?X-Signature=A%2FB',
      }),
    ).toEqual({
      kind: 'url',
      url: 'https://cdn.example.test/a%20b.mp4?X-Signature=A%2FB',
      source: 'remote',
    })
  })

  it.each([
    'file:///C:/private/result.mp4',
    'javascript:alert(1)',
    'hoodmagic-media://artifact/%2e%2e/secret.mp4',
    'https://user:password@example.test/result.mp4',
    'hoodmagic-media://unregistered/result.mp4',
    'hoodmagic-image://generation-content/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    `hoodmagic-image://generation-content/${'a'.repeat(64)}/extra`,
    `hoodmagic-image://generation-content/${'a'.repeat(64)}?token=secret`,
    `hoodmagic-image://user:password@generation-content/${'a'.repeat(64)}`,
  ])('rejects an untrusted locator: %s', (localUrl) => {
    expect(resolveArtifactPreview({ localUrl })).toEqual({
      kind: 'unavailable',
      reason: 'unsupported_scheme',
    })
  })

  it('returns an explicit unavailable reason instead of falling back to input media', () => {
    expect(resolveArtifactPreview({ remoteAvailable: false })).toEqual({
      kind: 'unavailable',
      reason: 'output_not_available',
    })
  })
})
