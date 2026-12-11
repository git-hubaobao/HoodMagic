import { createHash } from 'node:crypto'

import {
  createGenerationArtifact,
  type ExecutorContext,
  type GenerationArtifact,
  type GenerationRun,
  type JsonObject,
} from '@hoodmagic/generation-core'

import type { DecodedTextGenerationResponse } from './TextResponseDecoder'

export type StoredTextContent = Readonly<{
  blobId: string
  controlledUrl: string
}>

export interface TextContentStore {
  putText(input: Readonly<{ runId: string; sha256: string; text: string }>): Promise<StoredTextContent>
  getText?(blobId: string): Promise<string>
}

export type TextMaterializerOptions = Readonly<{
  contentStore?: TextContentStore
  inlineCharacterLimit?: number
  mimeType?: 'text/markdown' | 'text/plain'
}>

export class TextMaterializer {
  private readonly inlineCharacterLimit: number
  private readonly mimeType: 'text/markdown' | 'text/plain'

  constructor(private readonly options: TextMaterializerOptions = {}) {
    this.inlineCharacterLimit = options.inlineCharacterLimit ?? 64_000
    this.mimeType = options.mimeType ?? 'text/plain'
  }

  async materialize(
    run: GenerationRun,
    response: DecodedTextGenerationResponse,
    context: Pick<ExecutorContext, 'clock' | 'ids'>,
  ): Promise<readonly GenerationArtifact[]> {
    if (run.mediaKind !== 'text') throw new Error(`Run ${run.id} is not a text generation run.`)
    const sha256 = createHash('sha256').update(response.text, 'utf8').digest('hex')
    const inline = response.text.length <= this.inlineCharacterLimit
    const stored = inline
      ? undefined
      : await this.options.contentStore?.putText({ runId: run.id, sha256, text: response.text })
    if (!inline && !stored) {
      throw new Error('Text output exceeds the inline limit and no content store is configured.')
    }
    const metadata: JsonObject = Object.freeze({
      ...response.metadata,
      storage: inline ? 'inline' : 'blob',
      mimeType: this.mimeType,
      sha256,
      charCount: response.text.length,
      ...(stored ? { blobId: stored.blobId } : {}),
    })
    return Object.freeze([
      createGenerationArtifact(
        {
          run,
          role: 'primary',
          outputIndex: 0,
          isPrimary: true,
          locator: inline
            ? { kind: 'inline_text', text: response.text }
            : { kind: 'controlled_local', url: stored?.controlledUrl ?? '' },
          contentIdentity: `sha256:${sha256}`,
          metadata,
        },
        context,
      ),
    ])
  }
}
