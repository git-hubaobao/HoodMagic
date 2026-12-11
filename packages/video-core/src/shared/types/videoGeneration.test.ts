import { describe, expect, expectTypeOf, it } from 'vitest'

import type { ActiveVideoTaskRoutingSnapshot, VideoAdapterId, VideoAdapterRuntimeBinding } from './videoGeneration'
import {
  RETIRED_VIDEO_PROVIDER_PROTOCOL_REASON_CODE,
  type LegacyVideoTaskRoutingSnapshot,
  type RetiredVideoProviderProtocol,
} from '../legacy/retired/videoProviderProtocol'

describe('V5 video generation type boundaries', () => {
  it('uses a versioned retained adapter binding for active video routing', () => {
    const routing: ActiveVideoTaskRoutingSnapshot = {
      providerProfileId: 'profile-1',
      providerConnectionId: 'connection-1',
      adapterId: 'volcengine.seedance',
      contractVersion: 1,
      upstreamModel: 'seedance-1.5-pro',
    }

    expectTypeOf<VideoAdapterId>().toEqualTypeOf<'volcengine.seedance' | 'hoodmagic.seedance' | 'minimax.h3' | 'bailian.wan' | 'kling.video' | 'google.video' | 'moyu.video'>()
    expectTypeOf<VideoAdapterRuntimeBinding['contractVersion']>().toEqualTypeOf<1>()
    expect(routing.adapterId).toBe('volcengine.seedance')
  })

  it('keeps retired video routes parseable only as legacy snapshots', () => {
    const protocol: RetiredVideoProviderProtocol = 'hoodmagic-openai-video'
    const snapshot: LegacyVideoTaskRoutingSnapshot = {
      providerProfileId: 'legacy-profile-1',
      providerBaseUrl: 'https://legacy-provider.example.test/v1',
      protocol,
      upstreamModel: 'legacy-video-model',
      legacyProvider: 'hoodmagic',
    }

    expect(snapshot.protocol).toBe(protocol)
    expect(RETIRED_VIDEO_PROVIDER_PROTOCOL_REASON_CODE).toBe('model_protocol_retired')
  })
})
