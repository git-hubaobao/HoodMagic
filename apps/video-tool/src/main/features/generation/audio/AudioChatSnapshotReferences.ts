import { generationOwnerForExecution, type GenerationRun } from '@hoodmagic/generation-core'
import type { AudioCanonicalReferenceIdentity } from './AudioGenerationInvocation'

/** V4 standalone owners remain explicit; neither surface fabricates a Canvas graph. */
export function authoritativeChatAudioReferences(run: GenerationRun): readonly AudioCanonicalReferenceIdentity[] {
  return authoritativeStandaloneAudioReferences(run, 'chat')
}
export function authoritativeStoryboardAudioReferences(run: GenerationRun): readonly AudioCanonicalReferenceIdentity[] {
  return authoritativeStandaloneAudioReferences(run, 'storyboard')
}
function authoritativeStandaloneAudioReferences(run: GenerationRun, expectedOwner: 'chat' | 'storyboard'): readonly AudioCanonicalReferenceIdentity[] {
  const owner = generationOwnerForExecution(run.owner, run)
  if (owner.kind !== expectedOwner || run.inputSnapshot.version !== 4 || run.graphSnapshot !== undefined) throw new TypeError('A standalone audio snapshot requires its exact owner and no Canvas graph.')
  const values = run.inputSnapshot.references
  if (!Array.isArray(values) || values.length > 4) throw new TypeError('Chat audio references are invalid.')
  const seen = new Set<string>()
  return Object.freeze(values.map((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !['source', 'origin', 'mediaKind', 'contentIdentity', 'contentHash', 'order'].includes(key))) throw new TypeError('Chat audio reference contains an unknown field.')
    const reference = value as Record<string, unknown>, source = reference.source
    if (!source || typeof source !== 'object' || Array.isArray(source) || Object.keys(source).some((key) => key !== 'kind' && key !== 'contentId')) throw new TypeError('Chat audio reference must identify an owned immutable original.')
    const original = source as Record<string, unknown>, hash = reference.contentHash
    if (original.kind !== 'workbench_content' || typeof original.contentId !== 'string' || !/^[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(original.contentId) || typeof hash !== 'string' || !/^[a-f0-9]{64}$/u.test(hash) || !original.contentId.startsWith(`${hash}.`) || reference.contentIdentity !== `sha256:${hash}` || !['uploaded_asset', 'provider_generation', 'legacy_static_asset'].includes(String(reference.origin)) || reference.mediaKind !== 'audio' && reference.mediaKind !== 'image' && reference.mediaKind !== 'video' || reference.order !== index || seen.has(original.contentId)) throw new TypeError('Chat audio reference identity or ordering is invalid.')
    seen.add(original.contentId)
    return Object.freeze({ source: Object.freeze({ kind: 'workbench_content', contentId: original.contentId }), origin: reference.origin, mediaKind: reference.mediaKind, contentIdentity: reference.contentIdentity, contentHash: hash, order: index })
  }))
}
