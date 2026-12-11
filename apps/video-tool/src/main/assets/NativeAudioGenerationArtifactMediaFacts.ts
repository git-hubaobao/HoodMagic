import { createHash } from 'node:crypto'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { createControlledGenerationArtifactPathResolver } from '../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { inspectAudioInputBytes, type VideoInputMediaFacts } from './VideoInputMediaFacts'

/** Measure a native audio original, including a linked recovery run, without
 * substituting another selection or trusting provider/Renderer duration claims. */
export async function resolveNativeAudioGenerationArtifactMediaFacts(
  artifact: GenerationArtifact,
  dataDirectory: string,
): Promise<VideoInputMediaFacts | undefined> {
  if (artifact.mediaKind !== 'audio' || artifact.locator.kind !== 'controlled_local' ||
      !artifact.locator.url.startsWith('hoodmagic-media://artifact/')) return undefined
  const fail = (): never => { throw new Error('Native audio reference original is unavailable or invalid.') }
  const hash = /^sha256:([a-f0-9]{64})$/u.exec(artifact.contentIdentity)?.[1]
  const { mimeType, sizeBytes } = artifact.metadata
  if (!hash || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(artifact.id) ||
      artifact.locator.url !== `hoodmagic-media://artifact/${artifact.id}` ||
      !['audio/wav', 'audio/mpeg'].includes(String(mimeType)) ||
      !Number.isSafeInteger(sizeBytes) || (sizeBytes as number) <= 0 ||
      (sizeBytes as number) > 15 * 1024 * 1024) return fail()
  // The existing resolver checks the controlled root, exact manifest run/hash,
  // availability and original bytes. Never resolve a bare, mutable artifact ID.
  const filePath = await createControlledGenerationArtifactPathResolver(dataDirectory)(artifact)
  if (!filePath) return fail()
  const bytes = await readBoundedRegularFile(filePath, 15 * 1024 * 1024)
  if (bytes.length !== sizeBytes || createHash('sha256').update(bytes).digest('hex') !== hash) return fail()
  const facts = await inspectAudioInputBytes(bytes)
  if (facts.mimeType !== mimeType || facts.sizeBytes !== sizeBytes ||
      !Number.isFinite(facts.durationSeconds) || facts.durationSeconds! <= 0) return fail()
  return facts
}
