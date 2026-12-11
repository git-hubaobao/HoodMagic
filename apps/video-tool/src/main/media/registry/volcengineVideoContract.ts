import { getReviewedVideoModelCapabilities } from '@hoodmagic/video-core'
import type { ModelPreset } from './ProviderCapabilityRegistry.types'

/** Local official create-task PDF 1785473505, pp. 4-17. Defaults remain runtime 720p/5s/adaptive. */
export const VOLCENGINE_VIDEO_CAPABILITY_REVISION = 3
export const standardSeedanceValues = () => ({ ...getReviewedVideoModelCapabilities('doubao-seedance-2-0-260128')!, videoCapabilityRevision: VOLCENGINE_VIDEO_CAPABILITY_REVISION })

export const additionalOfficialSeedancePresets = (): readonly ModelPreset[] => [
  ...[
    ['2.0-fast', 'doubao-seedance-2-0-fast-260128', '260128', 'seedance20Fast'],
    ['2.0-mini', 'doubao-seedance-2-0-mini-260615', '260615', 'seedance20Mini'],
    ['2.5', 'doubao-seedance-2-5-260628', '260628', 'seedance25'],
  ].map(([version, upstreamModel, date, label]): ModelPreset => ({
    id: `preset.volcengine.seedance-${version}.${date}.v1`,
    providerDefinitionId: 'volcengine', adapterId: 'volcengine.seedance', contractVersion: 1,
    upstreamModel: upstreamModel!, mediaKind: 'video', labelKey: `model.volcengine.${label}`,
    capabilitySchemaId: 'capability.volcengine.seedance.v1',
    capabilityValues: { ...getReviewedVideoModelCapabilities(upstreamModel!)!, videoCapabilityRevision: VOLCENGINE_VIDEO_CAPABILITY_REVISION },
    evidence: { sourceKind: 'official_documentation',
      sourceId: version === '2.5' ? 'seedance-2.5-tutorial-1789111197-pages-4-11' : 'seedance-2.0-series-1789111186-pages-6-7',
      verifiedAt: '2026-09-12', contractRevision: 'official-video-20260912' },
  })),
  {
    id: 'preset.volcengine.seedance-1.5-pro.251215.v1',
    providerDefinitionId: 'volcengine',
    adapterId: 'volcengine.seedance',
    contractVersion: 1,
    // Case is intentional: the official JSON example on PDF page 5 spells Pro with a capital P.
    upstreamModel: 'doubao-seedance-1-5-Pro-251215',
    mediaKind: 'video',
    labelKey: 'model.volcengine.seedance15Pro',
    capabilitySchemaId: 'capability.volcengine.seedance.v1',
    capabilityValues: {
      ...standardSeedanceValues(),
      supportedResolutions: ['480p', '720p', '1080p'],
      durationMax: 12,
      supportsOmniReference: false,
      supportsEdit: false,
      supportsExtend: false,
      supportsWebSearch: false,
      supportsSeed: true,
      supportsCameraFixed: true,
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'volcengine-create-video-task-1785473505-pdf-pages-5-17',
      verifiedAt: '2026-09-11',
      contractRevision: 'seedance-1-5-Pro-251215-official-example',
    },
  },
]
