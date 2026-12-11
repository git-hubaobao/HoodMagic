import type { VideoPrimarySourceIdentity } from '@hoodmagic/video-core'

/** Presentation identity only. Main still verifies ownership and original bytes. */
export function videoPrimarySourceIdentityKey(source: VideoPrimarySourceIdentity | undefined): string | undefined {
  if (!source) return undefined
  const fields = source.kind === 'asset' ? ['kind', 'assetId']
    : source.kind === 'video_task' ? ['kind', 'taskId']
      : source.kind === 'generation_artifact' ? ['kind', 'runId', 'artifactId'] : []
  const values = source as unknown as Record<string, unknown>
  if (!fields.length || Object.keys(source).length !== fields.length ||
    fields.some(field => typeof values[field] !== 'string' || !(values[field] as string).trim())) return undefined
  return JSON.stringify(fields.map(field => values[field]))
}

export function sameVideoPrimarySourceIdentity(
  first: VideoPrimarySourceIdentity | undefined,
  second: VideoPrimarySourceIdentity | undefined,
): boolean {
  const key = videoPrimarySourceIdentityKey(first)
  return key !== undefined && key === videoPrimarySourceIdentityKey(second)
}
