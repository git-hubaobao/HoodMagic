import type { VideoGenerationRequest, VideoProviderConfig, VideoRatio, VideoResolution } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import type { VideoProviderGatewayBinding } from './VideoProviderGateway'
import {
  decodeVideoProviderTaskRoutingSnapshot,
  encodeVideoProviderTaskRoutingSnapshot,
  VideoProviderTaskRoutingSnapshotError,
} from './VideoProviderTaskRoutingSnapshot'

const request: VideoGenerationRequest = Object.freeze({
  provider: 'hoodmagic',
  modelConfigId: 'video-model-config-1',
  model: 'seedance-v2',
  prompt: 'A lighthouse in fog',
  mode: 'text_only',
  content: [Object.freeze({ type: 'text' as const, text: 'A lighthouse in fog' })],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
})

const config: VideoProviderConfig & Readonly<{ provider: 'hoodmagic' }> = Object.freeze({
  provider: 'hoodmagic',
  baseUrl: 'https://Provider.Example.test/v1',
  apiKey: 'credential-only-in-memory',
  defaultModel: 'seedance-v2',
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: true,
  models: [
    Object.freeze({
      id: 'seedance-v2',
      provider: 'hoodmagic',
      supportedResolutions: ['720p', '1080p'] as VideoResolution[],
      supportedRatios: ['16:9', '9:16'] as VideoRatio[],
      supports1080p: true,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsReturnLastFrame: true,
      durationMin: 4,
      durationMax: 12,
      allowSmartDuration: true,
    }),
  ],
})

const binding: VideoProviderGatewayBinding = Object.freeze({
  provider: 'hoodmagic',
  accountScope: 'provider-connection-1',
  providerProfileId: 'provider-profile-1',
  modelConfigId: 'video-model-config-1',
  adapterId: 'hoodmagic.seedance',
  contractVersion: 1,
  contract: 'hoodmagic.seedance.v1',
  config,
})

const snapshot = () => encodeVideoProviderTaskRoutingSnapshot({ binding, request })
const decodedSnapshot = () => decodeVideoProviderTaskRoutingSnapshot(snapshot())

describe('VideoProviderTaskRoutingSnapshot', () => {
  it('encodes and decodes only the immutable non-secret V5 route and model capability projection', () => {
    const encoded = snapshot()

    expect(encoded).toEqual({
      version: 2,
      provider: 'hoodmagic',
      providerProfileId: 'provider-profile-1',
      providerConnectionId: 'provider-connection-1',
      adapterId: 'hoodmagic.seedance',
      contractVersion: 1,
      contract: 'hoodmagic.seedance.v1',
      modelConfigId: 'video-model-config-1',
      upstreamModel: 'seedance-v2',
      capabilities: {
        supportedResolutions: ['720p', '1080p'],
        supportedRatios: ['16:9', '9:16'],
        durationMin: 4,
        durationMax: 12,
        supportsAudio: true,
        supportsWebSearch: true,
        supportsLastFrame: true,
        allowSmartDuration: true,
      },
    })
    expect(decodeVideoProviderTaskRoutingSnapshot(encoded)).toEqual(encoded)
    expect(Object.isFrozen(encoded)).toBe(true)
  })

  it('never serializes credentials, URLs, transports, or protocol fields', () => {
    const serialized = JSON.stringify(snapshot())

    expect(serialized).not.toContain('credential-only-in-memory')
    expect(serialized).not.toContain('A lighthouse in fog')
    expect(serialized).not.toMatch(/(?:baseurl|url|protocol|https?:|signature)/iu)
  })

  it.each([
    [
      'a URL-shaped route field',
      () => ({ ...decodedSnapshot(), baseUrl: 'https://signed.example.test/?signature=secret' }),
    ],
    ['an injected protocol field', () => ({ ...decodedSnapshot(), protocol: 'hoodmagic-video-v1' })],
    ['a V5 adapter identity drift', () => ({ ...decodedSnapshot(), adapterId: 'volcengine.seedance' })],
    [
      'an invalid capability projection',
      () => ({ ...decodedSnapshot(), capabilities: { ...decodedSnapshot().capabilities, durationMin: 0 } }),
    ],
  ])('rejects %s', (_label, mutate) => {
    expect(() => decodeVideoProviderTaskRoutingSnapshot(mutate())).toThrow(VideoProviderTaskRoutingSnapshotError)
  })

  it('fails closed when the prepared request and captured binding do not name one validated model', () => {
    expect(() =>
      encodeVideoProviderTaskRoutingSnapshot({
        binding: { ...binding, config: { ...config, defaultModel: 'other-model' } },
        request,
      }),
    ).toThrow(VideoProviderTaskRoutingSnapshotError)
  })
})
