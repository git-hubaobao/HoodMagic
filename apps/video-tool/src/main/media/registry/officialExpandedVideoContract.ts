import { getReviewedVideoModelCapabilities } from '@hoodmagic/video-core'
import type { ModelPreset } from './ProviderCapabilityRegistry.types'

export const miniMaxH3Values = (max = false) => getReviewedVideoModelCapabilities(max ? 'MiniMax-H3-Max' : 'MiniMax-H3')!

export const bailianWanValues = () => getReviewedVideoModelCapabilities('wan3.0-video')!

export const officialExpandedVideoPresets = (): readonly ModelPreset[] => [
  ...['MiniMax-H3', 'MiniMax-H3-Max'].map((model): ModelPreset => ({
    id: model === 'MiniMax-H3' ? 'preset.minimax.h3.v1' : 'preset.minimax.h3-max.v1',
    providerDefinitionId: 'minimax', adapterId: 'minimax.h3', contractVersion: 1,
    upstreamModel: model, mediaKind: 'video', labelKey: model === 'MiniMax-H3' ? 'model.minimax.h3' : 'model.minimax.h3Max',
    capabilitySchemaId: 'capability.minimax.h3.v1', capabilityValues: miniMaxH3Values(model.endsWith('-Max')),
    evidence: { sourceKind: 'official_documentation', sourceId: 'minimax-video-generation-v2-create-query-delete', verifiedAt: '2026-09-12', contractRevision: 'h3-v2-20260912' },
  })),
  ...['wan3.0-video', 'wan3.0-video-prime'].map((model): ModelPreset => ({
    id: `preset.bailian.${model}.v1`, providerDefinitionId: 'bailian', adapterId: 'bailian.wan', contractVersion: 1,
    upstreamModel: model, mediaKind: 'video', labelKey: model === 'wan3.0-video' ? 'model.bailian.wan30' : 'model.bailian.wan30Prime',
    capabilitySchemaId: 'capability.bailian.wan.v1', capabilityValues: bailianWanValues(),
    evidence: { sourceKind: 'official_documentation', sourceId: 'bailian-wan3-video-generation-api', verifiedAt: '2026-09-12', contractRevision: 'wan3-20260912' },
  })),
]
