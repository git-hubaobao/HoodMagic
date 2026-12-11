import { immutableJsonSnapshot } from '@hoodmagic/generation-core'
import { parseVideoOperationParameters, type OfficialAssetReference } from '@hoodmagic/video-core'

/** Historical evidence only. A stored snapshot never grants authority for a new submission. */
export function decodeOfficialPortraitSnapshot(value: unknown, connectionId: string): readonly OfficialAssetReference[] {
  const invalid = (): never => { throw new Error('official_portrait_snapshot_invalid') }
  const record = (input: unknown): Record<string, unknown> => input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : invalid()
  const exact = (input: Record<string, unknown>, keys: string[]) => Object.keys(input).every(key => keys.includes(key))
  if (!Array.isArray(value) || !value.length || value.length > 14) return invalid()
  const result = value.map(item => {
    const ref = record(item), scope = record(ref.scope), facts = record(ref.mediaFacts)
    if (!exact(ref, ['kind','registrationId','mediaKind','role','assetId','contentIdentity','scope','verifiedAt','mediaFacts']) ||
      !exact(scope,['connectionId','managementScope','projectName','region']) || scope.connectionId !== connectionId || scope.region !== 'cn-beijing' ||
      !['managementScope','projectName'].every(key => typeof scope[key] === 'string' && (scope[key] as string).length > 0 && (scope[key] as string).length <= 256) ||
      typeof ref.assetId !== 'string' || !/^asset-[A-Za-z0-9_-]+$/u.test(ref.assetId) ||
      typeof ref.contentIdentity !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(ref.contentIdentity) ||
      typeof ref.verifiedAt !== 'string' || !Number.isFinite(Date.parse(ref.verifiedAt))) return invalid()
    if (!exact(facts,['mimeType','sizeBytes','width','height','displayWidth','displayHeight','durationSeconds','frameCount','hasAudio','audioCodec','framesPerSecond','codec']) ||
      typeof facts.mimeType !== 'string' || !/^(image|video|audio)\/[a-zA-Z0-9.+-]{1,64}$/u.test(facts.mimeType) || !facts.mimeType.startsWith(`${ref.mediaKind}/`) ||
      !Number.isSafeInteger(facts.sizeBytes) || Number(facts.sizeBytes) <= 0) return invalid()
    for (const [key, field] of Object.entries(facts)) {
      if (key === 'mimeType') continue
      if (key === 'hasAudio') { if (typeof field !== 'boolean') return invalid(); continue }
      if (key === 'audioCodec' || key === 'codec') { if (typeof field !== 'string' || !/^[a-zA-Z0-9_.-]{1,64}$/u.test(field)) return invalid(); continue }
      if (typeof field !== 'number' || !Number.isFinite(field) || field < 0) return invalid()
    }
    return ref
  })
  const selections = result.map(({kind,registrationId,mediaKind,role}) => ({kind,registrationId,mediaKind,role}))
  if (!parseVideoOperationParameters({officialRegistrations:selections})) return invalid()
  return immutableJsonSnapshot({references: result}).references as unknown as readonly OfficialAssetReference[]
}
