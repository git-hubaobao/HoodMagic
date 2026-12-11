import type { GenerationInputReferenceSnapshot } from '@hoodmagic/video-core'

const exactKeys = (value: Record<string, unknown>, required: readonly string[]): boolean => {
  const keys = Object.keys(value)
  return (
    Reflect.ownKeys(value).length === keys.length &&
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => required.includes(key))
  )
}

const compactAudioReferenceMatches = (
  candidate: unknown,
  reference: GenerationInputReferenceSnapshot | undefined,
): boolean => {
  if (!reference || !candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false
  const compact = candidate as Record<string, unknown>
  if (!exactKeys(compact, ['source', 'origin', 'mediaKind', 'order'])) return false
  if (
    (compact.mediaKind !== 'audio' && compact.mediaKind !== 'image' && compact.mediaKind !== 'video') ||
    compact.mediaKind !== reference.mediaKind ||
    compact.origin !== reference.origin ||
    compact.order !== reference.order
  ) {
    return false
  }
  const source = compact.source
  if (!source || typeof source !== 'object' || Array.isArray(source)) return false
  if (reference.source.kind === 'workbench_content') return false // Storyboard rows compile only into video inputs.
  const compactSource = source as Record<string, unknown>
  if (reference.source.kind === 'asset') {
    return (
      exactKeys(compactSource, ['kind', 'assetId']) &&
      compactSource.kind === 'asset' &&
      compactSource.assetId === reference.source.assetId
    )
  }
  return (
    exactKeys(compactSource, ['kind', 'runId', 'artifactId']) &&
    compactSource.kind === 'generation_artifact' &&
    compactSource.runId === reference.source.runId &&
    compactSource.artifactId === reference.source.artifactId
  )
}

export const compactAudioReferencesMatch = (
  candidates: readonly unknown[],
  references: readonly GenerationInputReferenceSnapshot[],
): boolean =>
  candidates.length === references.length &&
  candidates.every((candidate, index) => compactAudioReferenceMatches(candidate, references[index]))
