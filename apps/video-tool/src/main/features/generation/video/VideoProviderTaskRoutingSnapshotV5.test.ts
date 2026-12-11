import type { VideoGenerationRequest, VideoProviderConfig } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  decodeVideoProviderTaskRoutingSnapshot,
  encodeVideoProviderTaskRoutingSnapshot,
} from './VideoProviderTaskRoutingSnapshot'
import type { VideoProviderGatewayBinding } from './VideoProviderGateway'
import { legacyVideoTaskRoutingSnapshotReason } from './legacy/retired/legacyVideoTaskRoutingSnapshot'

const config = Object.freeze({
  provider: 'volcengine',
  baseUrl: 'https://ark.cn-beijing.volces.com',
  apiKey: 'main-only-secret',
  defaultModel: 'doubao-seedance-2-0-260128',
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 4,
  generateAudio: true,
  enableWebSearch: true,
  models: [
    {
      id: 'doubao-seedance-2-0-260128',
      provider: 'volcengine',
      supportedResolutions: ['720p'],
      supportedRatios: ['16:9'],
      supports1080p: false,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsReturnLastFrame: true,
      durationMin: 4,
      durationMax: 12,
      allowSmartDuration: true,
    },
  ],
}) as VideoProviderConfig

const binding: VideoProviderGatewayBinding = Object.freeze({
  provider: 'volcengine',
  accountScope: 'connection-1',
  providerProfileId: 'profile-1',
  modelConfigId: 'model-1',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  contract: 'volcengine.seedance.v1',
  config,
})

const request = Object.freeze({
  provider: 'volcengine',
  modelConfigId: 'model-1',
  model: 'doubao-seedance-2-0-260128',
  prompt: 'Main-owned input',
  mode: 'text_only',
  content: [{ type: 'text', text: 'Main-owned input' }],
  resolution: '720p',
  ratio: '16:9',
  duration: 4,
  generateAudio: true,
}) as VideoGenerationRequest

describe('VideoProviderTaskRoutingSnapshot V5', () => {
  it('persists only the V5 adapter, contract and Connection identity', () => {
    const snapshot = encodeVideoProviderTaskRoutingSnapshot({ binding, request })
    const decoded = decodeVideoProviderTaskRoutingSnapshot(snapshot)

    expect(decoded).toMatchObject({
      version: 2,
      providerConnectionId: 'connection-1',
      adapterId: 'volcengine.seedance',
      contractVersion: 1,
      contract: 'volcengine.seedance.v1',
    })
    expect(JSON.stringify(snapshot)).not.toContain('main-only-secret')
    expect(JSON.stringify(snapshot)).not.toContain('ark.cn-beijing.volces.com')
  })

  it('does not decode V1 routing snapshots in the active execution boundary', () => {
    expect(() =>
      decodeVideoProviderTaskRoutingSnapshot({
        version: 1,
        provider: 'hoodmagic',
        accountScope: 'profile-1',
        contract: 'hoodmagic-openai-video-2026-07-28',
        modelConfigId: 'retired-model',
        upstreamModel: 'retired',
        capabilities: {},
      }),
    ).toThrow('video_provider_task_routing_snapshot_invalid')
    expect(
      legacyVideoTaskRoutingSnapshotReason({
        version: 1,
        contract: 'hoodmagic-openai-video-2026-07-28',
      }),
    ).toBe('model_protocol_retired')
  })

  it('preserves the MiniMax H3 V5 identity without exposing its transport', () => {
    const miniMaxConfig: VideoProviderConfig = {
      ...config,
      provider: 'minimax',
      baseUrl: 'https://api.minimax.cn',
      apiKey: 'test-api-key',
      defaultModel: 'MiniMax-H3',
      defaultResolution: '768p',
      defaultRatio: '16:9',
      models: [
        {
          id: 'MiniMax-H3',
          provider: 'minimax',
          supportedResolutions: ['768p', '2k'],
          supportedRatios: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
          supports1080p: false,
          supportsAudio: false,
          supportsWebSearch: false,
          supportsReturnLastFrame: true,
          durationMin: 4,
          durationMax: 15,
          allowSmartDuration: false,
        },
      ],
    }
    const miniMaxBinding: VideoProviderGatewayBinding = {
      ...binding,
      provider: 'minimax',
      adapterId: 'minimax.h3',
      contract: 'minimax.h3.v1',
      config: miniMaxConfig,
    }
    const miniMaxRequest: VideoGenerationRequest = {
      ...request,
      provider: 'minimax',
      model: 'MiniMax-H3',
      resolution: '768p',
    }

    const snapshot = encodeVideoProviderTaskRoutingSnapshot({ binding: miniMaxBinding, request: miniMaxRequest })

    expect(decodeVideoProviderTaskRoutingSnapshot(snapshot)).toMatchObject({
      provider: 'minimax',
      adapterId: 'minimax.h3',
      contract: 'minimax.h3.v1',
      capabilities: { supportedResolutions: ['768p', '2k'] },
    })
    expect(JSON.stringify(snapshot)).not.toContain('test-api-key')
    expect(JSON.stringify(snapshot)).not.toContain('api.minimax.cn')
  })
})
