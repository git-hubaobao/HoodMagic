import type { ProviderConfigurationV5MediaModelConfig } from './mediaConfigurationV5Contracts'

type HistoricalSeedanceSnapshot = Readonly<{
  presetId: string
  capabilityValues: ProviderConfigurationV5MediaModelConfig['capabilityValues']
  supportsEdit: boolean
  supportsExtend: boolean
}>

// Captured from 2015609229a36a5d50e915357cb7a24ef538aa93:
// registry/volcengineVideoContract.ts + packages/video-core/src/videoModelRules.ts.
// These are historical literals, deliberately independent of the live registry.
// A future contract change must not silently widen this migration whitelist.
const revisionTwoBase = {
  supportedResolutions: ['480p', '720p', '1080p'],
  supportedRatios: ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
  durationMin: 4,
  durationMax: 30,
  allowSmartDuration: true,
  supportsAudio: true,
  supportsWebSearch: true,
  supportsLastFrame: true,
  supportsOmniReference: true,
  supportsFirstFrame: true,
  supportsFirstLastFrame: true,
  supportsWatermark: true,
  supportsSeed: false,
  supportsCameraFixed: false,
  videoCapabilityRevision: 2,
}

const snapshots: Readonly<Record<string, HistoricalSeedanceSnapshot>> = {
  'doubao-seedance-1-5-Pro-251215': {
    presetId: 'preset.volcengine.seedance-1.5-pro.251215.v1',
    capabilityValues: {
      ...revisionTwoBase, durationMax: 12, supportsOmniReference: false,
      supportsWebSearch: false, supportsSeed: true, supportsCameraFixed: true,
    },
    supportsEdit: false,
    supportsExtend: false,
  },
  'doubao-seedance-2-5-260628': {
    presetId: 'preset.volcengine.seedance-2.5.260628.v1',
    capabilityValues: revisionTwoBase,
    supportsEdit: true,
    supportsExtend: true,
  },
}

export const getHistoricalSeedanceRevisionTwo = (upstreamModel: string): HistoricalSeedanceSnapshot | undefined =>
  Object.hasOwn(snapshots, upstreamModel) ? snapshots[upstreamModel] : undefined
