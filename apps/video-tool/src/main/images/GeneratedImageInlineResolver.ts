import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { validateImageBinary } from './validateImageBinary'

/** Only an authoritative, owned artifact reader may be injected. Never fetch its locator as a URL. */
export const createGeneratedImageInlineResolver = (
  readArtifact: (artifact: GenerationArtifact) => Promise<Uint8Array>,
) => async (artifact: GenerationArtifact, expectedContentIdentity: string, signal?: AbortSignal): Promise<string | undefined> => {
  if (signal?.aborted) throw new Error('Image input resolution was cancelled.')
  if (artifact.mediaKind !== 'image' || artifact.availability !== 'available' ||
    artifact.locator.kind !== 'controlled_local' || artifact.contentIdentity !== expectedContentIdentity ||
    !/^sha256:[a-f0-9]{64}$/u.test(expectedContentIdentity)) return undefined
  const bytes = await readArtifact(artifact)
  if (signal?.aborted) throw new Error('Image input resolution was cancelled.')
  if (`sha256:${createHash('sha256').update(bytes).digest('hex')}` !== expectedContentIdentity) throw new Error('Image input content identity changed.')
  const image = await validateImageBinary(bytes, {
    ...(typeof artifact.metadata.mimeType === 'string' ? { expectedMimeType: artifact.metadata.mimeType } : {}),
  })
  if (signal?.aborted) throw new Error('Image input resolution was cancelled.')
  return `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}`
}
