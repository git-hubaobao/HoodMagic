import type { GenerationPromptSnapshot } from './canvasGraphCompilerTypes'

const FNV_1A_64_OFFSET = 0xcbf29ce484222325n
const FNV_1A_64_PRIME = 0x100000001b3n
const FNV_1A_64_MASK = 0xffffffffffffffffn

export const createDocumentTextSnapshotIdentity = (documentText: string): string => {
  let hash = FNV_1A_64_OFFSET
  for (let index = 0; index < documentText.length; index += 1) {
    hash ^= BigInt(documentText.charCodeAt(index))
    hash = (hash * FNV_1A_64_PRIME) & FNV_1A_64_MASK
  }
  return `text-snapshot:fnv1a64:${documentText.length}:${hash.toString(16).padStart(16, '0')}`
}

/** Preserve the exact source independently of the final submitted prompt. */
export const composeTextContextPrompt = (
  source: GenerationPromptSnapshot,
  instructions: string,
): GenerationPromptSnapshot => ({
  ...source,
  contentIdentity: `text-context:${source.contentIdentity}:${createDocumentTextSnapshotIdentity(instructions)}`,
  text: ['Reference text:', source.text, '', 'Instructions:', instructions].join('\n'),
  textContext: { sourceContentIdentity: source.contentIdentity, sourceText: source.text, instructions },
})
