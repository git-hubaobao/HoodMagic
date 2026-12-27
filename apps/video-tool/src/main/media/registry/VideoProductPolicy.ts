import { isOfficialModelRetired } from './officialModelRetirements'

export type VideoProductIdentity = Readonly<{
  providerDefinitionId: string
  adapterId: string
  contractVersion: number
  upstreamModel: string
}>
export type VideoProductMode = 'reference' | 'edit'
export type VideoProductBinding = VideoProductIdentity & Readonly<{
  baseUrl: unknown
  endpointSchemaId?: string
  connectionKind?: 'official' | 'custom'
}>

// These are explicit reviews, not families, directory claims or capability flags.
// API references rechecked 2026-12-15. Historical adapters are intentionally broader.
const seedance = 'https://ark.volcengine.com/docs/create-video-generation-task-api.md'
const wan = 'https://help.aliyun.com/zh/model-studio/'
const reviewed = [
  ...['doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615', 'doubao-seedance-2-5-260628'].map(upstreamModel => {
    const edit = upstreamModel === 'doubao-seedance-2-5-260628'
    return {
      upstreamModel, providerDefinitionId: 'volcengine', adapterId: 'volcengine.seedance',
      evidenceRef: seedance, promptOnly: true, sourceEdit: edit, annotationEdit: edit,
      imageMax: edit ? 30 : 9, videoMax: edit ? 10 : 3, audioMax: edit ? 10 : 3,
      referenceDurationMax: edit ? 30 : 15, visualMax: undefined, mention: 'seedance',
    } as const
  }),
  ...['wan2.6-r2v', 'wan2.6-r2v-flash', 'wan2.7-r2v'].map(upstreamModel => {
    const legacy = upstreamModel === 'wan2.6-r2v' || upstreamModel === 'wan2.6-r2v-flash'
    return {
      upstreamModel, providerDefinitionId: 'bailian', adapterId: 'bailian.wan',
      evidenceRef: wan + (legacy ? 'legacy-wan-reference-to-video-api-reference.md' : 'wan-video-to-video-api-reference.md'),
      promptOnly: false, sourceEdit: false, annotationEdit: false,
      imageMax: legacy ? 5 : 6, videoMax: legacy ? 3 : 5, audioMax: legacy ? 0 : 5,
      referenceDurationMax: legacy ? 90 : 150, visualMax: 5, mention: legacy ? 'character' : 'typed',
    } as const
  }),
].map(item => Object.freeze({
  ...item, contractVersion: 1, policyVersion: 1, mixedImageVideo: true,
  referenceKinds: Object.freeze(item.audioMax ? ['image','video','audio'] as const : ['image','video'] as const),
}))
export type VideoProductPolicy = (typeof reviewed)[number]

/** Static review only. This does not authorize a connection, a modelConfigId or a submission. */
export function reviewedVideoProduct(identity: VideoProductIdentity): VideoProductPolicy | undefined {
  if (isOfficialModelRetired(identity.providerDefinitionId, identity.upstreamModel)) return undefined
  return reviewed.find(item => item.providerDefinitionId === identity.providerDefinitionId &&
    item.upstreamModel === identity.upstreamModel && item.adapterId === identity.adapterId &&
    item.contractVersion === identity.contractVersion)
}

export function isVideoProductEndpoint(provider: string, value: unknown, schema?: string): boolean {
  if (typeof value !== 'string' || value !== value.trim() || /[?#\\]/u.test(value)) return false
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
    const path = url.pathname.replace(/\/$/u, '')
    if (provider === 'volcengine') return (!schema || ['endpoint.volcengine-ark.v1','endpoint.volcengine-seedance-url.v1'].includes(schema)) &&
      url.hostname === 'ark.cn-beijing.volces.com' && ['', '/api/v3'].includes(path)
    return provider === 'bailian' && (!schema || schema === 'endpoint.bailian-wan.v1') &&
      (['dashscope.aliyuncs.com','dashscope-intl.aliyuncs.com'].includes(url.hostname) ||
        /^[a-z0-9-]+\.(cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/u.test(url.hostname)) && ['', '/api/v1'].includes(path)
  } catch { return false }
}

export function resolveVideoProductPolicy(binding: VideoProductBinding) {
  const policy = reviewedVideoProduct(binding)
  if (!policy) return { ok: false, reasonCode: 'model_support_evidence_conflict' } as const
  if (binding.connectionKind === 'custom' || !isVideoProductEndpoint(binding.providerDefinitionId, binding.baseUrl, binding.endpointSchemaId))
    return { ok: false, reasonCode: 'official_video_service_required' } as const
  return { ok: true, policy } as const
}
